// An always-on repository host. It stores revisions their publishers signed and
// serves them to Git and to browsers. It has no accounts and no signing keys.
// See docs/git-host.md.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { createGunzip } from "node:zlib";
import { descriptor } from "../src/git/identity.ts";
import { seedFile } from "../src/git/sync.ts";
import { isRepo } from "../src/project.ts";
import { gitEnv, openStore, Refused } from "./host-store.js";

const MiB = 1024 * 1024;
const MAX_CLONES = 16;
const CLONE_MS = 600000;
const MAX_ROOMS = 16;
const usage =
  "Usage: yarn host --store <directory> [--allow <publisher key>]... [--open]\n" +
  "  [--listen 127.0.0.1] [--port 8420] [--quota <MiB>] [--capacity <MiB>] [--peers [--tracker <ws-url>]]";

function options() {
  try {
    const { values } = parseArgs({
      options: {
        store: { type: "string" },
        allow: { type: "string", multiple: true, default: [] },
        open: { type: "boolean", default: false },
        listen: { type: "string", default: "127.0.0.1" },
        port: { type: "string", default: "8420" },
        quota: { type: "string", default: "1024" },
        capacity: { type: "string", default: "10240" },
        peers: { type: "boolean", default: false },
        tracker: { type: "string" },
      },
    });
    const numbers = [values.port, values.quota, values.capacity];
    if (!values.store || !numbers.every((n) => /^\d{1,9}$/.test(n))) throw new Error(usage);
    if (!values.allow.every((k) => /^[0-9a-f]{64}$/.test(k)))
      throw new Error("--allow takes a 64-character publisher key. Run git-remote-gitcommons key.");
    return values;
  } catch (e) {
    console.error(e.message === usage ? usage : e.message + "\n" + usage);
    process.exit(1);
  }
}
const args = options();
const store = await openStore({
  directory: resolve(args.store),
  allow: args.allow,
  open: args.open,
  quota: Number(args.quota) * MiB,
  capacity: Number(args.capacity) * MiB,
});

// Everything here is public and no request carries a cookie, so any
// installation of the app may read from and publish to this host.
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "Content-Range, Content-Length",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "X-Content-Type-Options": "nosniff",
};
const IMMUTABLE = "public, max-age=31536000, immutable";
function send(res, status, text, extra) {
  res.writeHead(status, {
    ...headers,
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    ...extra,
  });
  res.end(text + "\n");
}

async function sendBundle(req, res, id, digest) {
  const seed = await store.read(id);
  if (seed?.origin.digest !== digest) return send(res, 404, "This revision is not on this host.");
  const { size } = seed.origin;
  let start = 0;
  let end = size;
  if (req.headers.range) {
    const range = /^bytes=(\d{1,15})-(\d{1,15})?$/.exec(req.headers.range);
    if (range) [start, end] = [Number(range[1]), Math.min(size, Number(range[2] ?? size) + 1)];
    if (!range || start >= end)
      return send(res, 416, "Invalid range.", { "Content-Range": "bytes */" + size });
  }
  res.writeHead(req.headers.range ? 206 : 200, {
    ...headers,
    "Content-Type": "application/octet-stream",
    "Content-Disposition": "attachment",
    "Content-Length": end - start,
    "Accept-Ranges": "bytes",
    "Cache-Control": IMMUTABLE,
    ...(req.headers.range && { "Content-Range": "bytes " + start + "-" + (end - 1) + "/" + size }),
  });
  await pipeline(Readable.fromWeb(seed.bundle.slice(start, end).stream()), res);
}

// Git's stateless HTTP service, for reading only.
let clones = 0;
async function serveGit(req, res, id, advertise) {
  const seed = await store.read(id);
  if (!seed) return send(res, 404, "This host has no such repository.");
  if (clones >= MAX_CLONES) throw new Refused(503, "The host is busy. Try again shortly.");
  clones++;
  const copy = store.borrow(id, seed.origin.digest);
  const version = /^version=[012]$/.test(req.headers["git-protocol"] ?? "")
    ? req.headers["git-protocol"]
    : "";
  const child = spawn(
    "git",
    [
      // An open clone may still ask for the previous tip after a push.
      ...["-c", "uploadpack.allowReachableSHA1InWant=true", "-c", "uploadpack.allowFilter=true"],
      ...["upload-pack", "--strict", "--stateless-rpc"],
      ...(advertise ? ["--advertise-refs"] : []),
      copy.path,
    ],
    { env: { ...gitEnv, GIT_PROTOCOL: version }, stdio: ["pipe", "pipe", "ignore"] },
  );
  const timer = setTimeout(() => child.kill(), CLONE_MS);
  const closed = new Promise((done) => {
    child.on("error", done);
    child.on("close", done);
  });
  res.on("close", () => child.kill());
  try {
    res.writeHead(200, {
      ...headers,
      "Content-Type":
        "application/x-git-upload-pack-" + (advertise ? "advertisement" : "result"),
      "Cache-Control": "no-cache",
    });
    if (advertise) {
      child.stdin.end();
      if (version !== "version=2") res.write("001e# service=git-upload-pack\n0000");
    } else {
      let length = 0;
      const gzip = req.headers["content-encoding"] === "gzip" ? [createGunzip()] : [];
      const limit = async function* (parts) {
        for await (const part of parts) {
          if ((length += part.length) > 4 * MiB) throw new Error("Request too large.");
          yield part;
        }
      };
      void pipeline(req, ...gzip, limit, child.stdin).catch(() => child.kill());
    }
    await pipeline(child.stdout, res);
    await closed;
  } finally {
    clearTimeout(timer);
    child.kill();
    copy.release();
    clones--;
  }
}

async function save(id, base, input) {
  const result = await store.receive(id, base, input);
  const { origin, changed, wireBytes } = result;
  if (changed) {
    console.log(
      id.repo + " · revision " + origin.seq + " · " + origin.head + " · " + wireBytes + " bytes",
    );
    void join(id).catch((e) => console.error("Peers unavailable:", e.message));
  }
  return result;
}
async function upload(req, res, id, base) {
  const input = req[Symbol.asyncIterator]();
  try {
    const { origin, changed } = await save(id, base, input);
    send(res, 200, (changed ? "Saved" : "Already has") + " revision " + origin.seq + ".");
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    console.log(id.repo + " · refused · " + e.message);
    send(res, e.status, e.message, { Connection: "close" });
    // Closing a socket with unread data can discard the answer above.
    const timer = setTimeout(() => req.destroy(), 10000);
    while (!(await input.next().catch(() => ({ done: true }))).done);
    clearTimeout(timer);
  }
}

const HELP =
  "GitCommons repository host. Clone with git clone <this address>/<publisher key>/<owner>/<repo>.git";
const PUSH_HELP =
  "Pushes are signed on your own device.\n" +
  "Install git-remote-gitcommons, then push to gitcommons::<this address without .git>.";
async function handle(req, res) {
  const url = new URL(req.url, "http://host.invalid");
  if (req.method === "OPTIONS")
    return send(res, 204, "", {
      "Access-Control-Allow-Methods": "GET, PUT",
      "Access-Control-Allow-Headers": "Range, Content-Type",
      "Access-Control-Max-Age": "86400",
    });
  if (url.pathname === "/" && req.method === "GET") return send(res, 200, HELP);
  const match = /^\/([0-9a-f]{64})\/([^/]+)\/([^/]+?)(\.git)?(?:\/(.+))?$/.exec(url.pathname);
  const repo = match && match[2] + "/" + match[3];
  if (!match || !isRepo(repo) || repo !== repo.toLowerCase() || repo.endsWith(".git"))
    return send(res, 404, "Name a publisher key and a repository. " + HELP);
  const id = { publicKey: match[1], repo };
  const route = req.method + " " + (match[4] ?? "") + "/" + (match[5] ?? "");
  const service = url.searchParams.get("service");
  if (route === "GET .git/info/refs" && service === "git-upload-pack")
    return serveGit(req, res, id, true);
  if (route === "POST .git/git-upload-pack") return serveGit(req, res, id, false);
  if (route === "GET .git/info/refs") return send(res, 403, PUSH_HELP);
  if (route === "PUT /") return upload(req, res, id, url.searchParams.get("base") ?? undefined);
  if (route === "GET /branch") {
    const seed = await store.read(id);
    return seed
      ? send(res, 200, descriptor(seed.origin))
      : send(res, 404, "This host has no such repository.");
  }
  const list = /^GET \/refs\/([0-9a-f]{64})$/.exec(route);
  if (list) {
    const refs = await store.refs(id, list[1]);
    if (!refs) return send(res, 404, "This revision is not on this host.");
    res.writeHead(200, {
      ...headers,
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": IMMUTABLE,
    });
    return res.end(refs);
  }
  const bundle = /^GET \/bundles\/([0-9a-f]{64})$/.exec(route);
  if (bundle) return sendBundle(req, res, id, bundle[1]);
  return send(res, 404, HELP);
}
const server = createServer({ requestTimeout: CLONE_MS }, (req, res) => {
  handle(req, res).catch((e) => {
    if (e instanceof Refused && !res.headersSent) return send(res, e.status, e.message);
    // A client that goes away mid-transfer is routine.
    if (e.code !== "ERR_STREAM_PREMATURE_CLOSE" && e.code !== "ECONNRESET") console.error(e);
    if (res.headersSent) res.destroy();
    else send(res, 500, "The host could not complete this request.");
  });
});

// Join the rooms that existing peer invites already use. The host serves each
// repository there and follows signed updates like any other seeder.
const rooms = new Map();
const stop = new AbortController();
async function join(id) {
  if (!args.peers) return;
  const name = id.publicKey + "/" + id.repo;
  const seed = await store.read(id);
  if (rooms.has(name)) return void rooms.set(name, seed);
  if (rooms.size >= MAX_ROOMS)
    return console.log(id.repo + " · HTTPS only, " + MAX_ROOMS + " repositories already use peers");
  rooms.set(name, seed);
  const room = new AbortController();
  try {
    await import("./node-rtc.js");
    const { openSwarm } = await import("../src/git/transfer.ts");
    await openSwarm({
      anchor: seed.origin,
      local: () => rooms.get(name),
      serve: true,
      follow: true,
      tracker: args.tracker,
      signal: AbortSignal.any([stop.signal, room.signal]),
      progress: () => {},
      received: async (bundle, origin) => {
        await save(id, undefined, seedFile({ origin, bundle }).stream()[Symbol.asyncIterator]());
        rooms.set(name, await store.read(id));
      },
    });
  } catch (e) {
    // The next revision tries again.
    room.abort();
    rooms.delete(name);
    throw e;
  }
}

server.on("error", (e) => {
  console.error(e.message);
  process.exit(1);
});
server.listen(Number(args.port), args.listen, () => {
  const { address, port, family } = server.address();
  console.log("Host: http://" + (family === "IPv6" ? "[" + address + "]" : address) + ":" + port);
  if (!args.open && !args.allow.length) console.log("Read-only. Use --allow or --open to accept pushes.");
  for (const id of store.list())
    void join(id).catch((e) => console.error("Peers unavailable:", e.message));
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stop.abort();
    process.exit(0);
  });
