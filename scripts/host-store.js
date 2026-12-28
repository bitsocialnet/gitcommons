// Signed repositories on disk, one directory per publisher key and name.
//
//   <store>/<publisher key>/<owner>/<repo>/repository.gcseed   signed line + bundle
//   <store>/<publisher key>/<owner>/<repo>/git/<bundle sha256> bare copy for git clone
//
// The seeder file is the record. The bare copy is built before that file is
// replaced, so every published revision can be cloned. Run one process per store.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, openAsBlob } from "node:fs";
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Worker } from "node:worker_threads";
import { compatible, descriptor, parseDescriptor, verify } from "../src/git/identity.ts";
import { deltaPlan } from "../src/git/sync.ts";
import { isRepo } from "../src/project.ts";

const MiB = 1024 * 1024;
const VERIFY_MS = 180000;
const MAX_UPLOADS = 4;

export class Refused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
// Report a failed check with the status that explains it to the client.
async function answer(status, task) {
  try {
    return await task();
  } catch (e) {
    throw e instanceof Refused ? e : new Refused(status, e.message);
  }
}

export const gitEnv = {
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_NO_REPLACE_OBJECTS: "1",
};
async function git(args, input) {
  const child = spawn("git", args, { env: gitEnv, stdio: ["pipe", "pipe", "pipe"] });
  let reason = "";
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (data) => (output += data));
  child.stderr.on("data", (data) => (reason = (reason + data).slice(-500)));
  const closed = new Promise((resolve) => {
    child.on("error", (e) => resolve(e.message));
    child.on("close", resolve);
  });
  if (input) await pipeline(input, child.stdin).catch(() => {});
  else child.stdin.end();
  if ((await closed) !== 0) throw new Error("Git could not store this repository. " + reason.trim());
  return output;
}

// These files were verified before they were renamed into place.
export async function openSeed(path) {
  const file = await openAsBlob(path);
  const start = new Uint8Array(await file.slice(0, 8193).arrayBuffer());
  const cut = start.indexOf(10);
  return {
    origin: parseDescriptor(new TextDecoder().decode(start.subarray(0, cut))),
    bundle: file.slice(cut + 1),
    offset: cut + 1,
  };
}

function verifyUpload(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./host-worker.js", import.meta.url), { workerData: data });
    const timer = setTimeout(() => {
      reject(new Refused(422, "This history takes too long to verify."));
      void worker.terminate();
    }, VERIFY_MS);
    worker.once("message", ({ error, ...checked }) => {
      if (error) reject(new Refused(422, error));
      else resolve(checked);
    });
    worker.once("error", (e) => reject(new Refused(422, e.message)));
    worker.once("exit", () => {
      clearTimeout(timer);
      reject(new Refused(422, "Verification stopped."));
    });
  });
}

export async function openStore({ directory, allow = [], open: anyone = false, quota, capacity }) {
  const incoming = join(directory, ".incoming");
  await rm(incoming, { recursive: true, force: true });
  await mkdir(incoming, { recursive: true, mode: 0o700 });
  const key = ({ publicKey, repo }) => publicKey + "/" + repo;
  const folder = (id) => join(directory, id.publicKey, ...id.repo.split("/"));
  const seedPath = (id) => join(folder(id), "repository.gcseed");
  const gitPath = (id, digest) => join(folder(id), "git", digest);
  // How many Git processes are reading each bare copy.
  const readers = new Map();
  function borrow(id, digest) {
    const path = gitPath(id, digest);
    readers.set(path, (readers.get(path) ?? 0) + 1);
    return {
      path,
      release() {
        const left = readers.get(path) - 1;
        if (left) readers.set(path, left);
        else readers.delete(path);
      },
    };
  }

  async function read(id) {
    try {
      return await openSeed(seedPath(id));
    } catch (e) {
      if (e.code === "ENOENT") return undefined;
      throw e;
    }
  }

  // The signed list of branches and tags is what Git itself prints.
  async function refs(id, digest) {
    const seed = await read(id);
    if (seed?.origin.refs?.digest !== digest) return undefined;
    const copy = borrow(id, seed.origin.digest);
    try {
      return await git(["-C", copy.path, "show-ref", "--dereference"]);
    } finally {
      copy.release();
    }
  }

  const sizes = new Map();
  const names = async (path) =>
    (await readdir(path, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const publicKey of await names(directory)) {
    if (!/^[0-9a-f]{64}$/.test(publicKey)) continue;
    for (const owner of await names(join(directory, publicKey)))
      for (const name of await names(join(directory, publicKey, owner))) {
        const id = { publicKey, repo: owner + "/" + name };
        const seed = isRepo(id.repo) && (await read(id));
        if (seed) sizes.set(key(id), seed.origin.size);
      }
  }
  // Count at least 1 MiB each, so quotas also bound the number of repositories.
  function used(prefix = "", except) {
    let total = 0;
    for (const [name, size] of sizes)
      if (name.startsWith(prefix) && name !== except) total += Math.max(size, MiB);
    return total;
  }
  function checkRoom(id, size) {
    const next = Math.max(size, MiB);
    if (used(id.publicKey + "/", key(id)) + next > quota)
      throw new Refused(413, "This publisher has used its quota of " + quota / MiB + " MiB.");
    if (used("", key(id)) + next > capacity) throw new Refused(507, "This host is full.");
  }

  // One upload per repository at a time, and one verification at a time overall.
  const queues = new Map();
  function serial(name, task) {
    const result = (queues.get(name) ?? Promise.resolve()).then(task);
    const settled = result.then(
      () => {},
      () => {},
    );
    queues.set(name, settled);
    void settled.then(() => {
      if (queues.get(name) === settled) queues.delete(name);
    });
    return result;
  }

  async function install(id, base, origin, input, rest) {
    const saved = await read(id);
    const old = saved?.origin;
    if (old) {
      await answer(409, () => compatible(old, origin));
      if (old.seq === origin.seq) return { origin, changed: false };
    }
    if (base !== undefined && base !== old?.digest)
      throw new Refused(409, "The host has a different revision. Try again.");
    checkRoom(id, origin.size);
    const incremental = base !== undefined;
    const reuse = incremental ? await answer(422, () => deltaPlan(saved, origin)) : { reuse: 0 };
    const expected = origin.size - reuse.reuse;

    const work = join(incoming, randomUUID());
    await mkdir(work, { mode: 0o700 });
    try {
      const wire = join(work, "wire");
      await pipeline(async function* () {
        let length = 0;
        for (let part = rest; part; part = (await input.next()).value) {
          length += part.length;
          if (length > expected) throw new Refused(400, "The upload is longer than the signed size.");
          yield part;
        }
        if (length !== expected) throw new Refused(400, "The upload is incomplete.");
      }, createWriteStream(wire, { mode: 0o600 }));

      return await serial("verify", async () => {
        checkRoom(id, origin.size);
        const seed = join(work, "repository.gcseed");
        const bare = join(work, "git");
        const { pack, refs } = await verifyUpload({
          line: descriptor(origin),
          wire,
          saved: old && seedPath(id),
          incremental,
          output: seed,
        });
        await answer(422, async () => {
          await git(["init", "--quiet", "--bare", "--template=", "--initial-branch=" + origin.branch, bare]);
          await git(["-C", bare, "index-pack", "--stdin"], createReadStream(seed, { start: pack }));
          await writeFile(join(bare, "packed-refs"), refs);
        });
        const copies = join(folder(id), "git");
        await mkdir(copies, { recursive: true, mode: 0o700 });
        // Copies move in and out in one step, so one that exists is complete. The
        // saved revision uses it when a publisher signs the same content again.
        if (!existsSync(gitPath(id, origin.digest))) await rename(bare, gitPath(id, origin.digest));
        await rename(seed, seedPath(id));
        sizes.set(key(id), origin.size);
        // A clone that has read the previous tip may still be fetching it. Any other
        // copy that Git is reading waits for the next push.
        for (const digest of await readdir(copies))
          if (digest !== origin.digest && digest !== old?.digest && !readers.has(gitPath(id, digest)))
            await rename(gitPath(id, digest), join(work, digest));
        return { origin, changed: true, wireBytes: expected };
      });
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  let uploads = 0;
  // input iterates over a seeder file: the signed line, then the bundle. With
  // base, the bundle leaves out the records of the revision with that digest.
  async function receive(id, base, input) {
    let start = Buffer.alloc(0);
    let cut;
    while ((cut = start.indexOf(10)) < 0) {
      const { value } = await input.next();
      if (!value || start.length > 8192) throw new Refused(400, "Expected a signed GitCommons branch.");
      start = Buffer.concat([start, value]);
    }
    const origin = await answer(400, () => parseDescriptor(start.toString("utf8", 0, cut)));
    if (origin.publicKey !== id.publicKey || origin.repo !== id.repo)
      throw new Refused(403, "This revision belongs to another publisher or repository.");
    await answer(403, () => verify(origin));
    if (!anyone && !allow.includes(id.publicKey))
      throw new Refused(403, "This host does not accept pushes from publisher " + id.publicKey + ".");
    // Only a signed revision from an accepted publisher can occupy a slot.
    if (uploads >= MAX_UPLOADS) throw new Refused(503, "The host is busy. Try again shortly.");
    uploads++;
    try {
      const rest = start.subarray(cut + 1);
      return await serial(key(id), () => install(id, base, origin, input, rest));
    } finally {
      uploads--;
    }
  }
  return {
    read,
    refs,
    receive,
    borrow,
    list: () =>
      [...sizes.keys()].map((name) => ({ publicKey: name.slice(0, 64), repo: name.slice(65) })),
  };
}
