import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const exec = promisify(execFile);
const prefix = "/api/mirror/";
const pageSize = 30;
const previewLimit = 1024 * 1024;
const commitFormat = "%H%x00%an%x00%aI%x00%s";
const loopbacks = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseCommits(bytes) {
  const fields = bytes.toString().split("\0");
  const commits = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [sha, author, date, subject] = fields.slice(i, i + 4);
    commits.push({ sha, author, date, subject });
  }
  return commits;
}

function parseTree(bytes) {
  return bytes
    .toString()
    .split("\0")
    .filter(Boolean)
    .map((row) => {
      const tab = row.indexOf("\t");
      const [mode, type, oid, size] = row.slice(0, tab).trim().split(/\s+/);
      return {
        name: row.slice(tab + 1),
        mode,
        type,
        oid,
        size: size === "-" ? null : Number(size),
      };
    });
}

async function openMirror(root) {
  let report;
  try {
    report = JSON.parse(await readFile(path.join(root, ".radicle/result.json"), "utf8"));
  } catch {
    throw new HttpError(
      503,
      "The local Radicle mirror is unavailable. Run the mirror verifier in this checkout.",
    );
  }
  if (!/^rad:z[1-9A-HJ-NP-Za-km-z]+$/.test(report.rid))
    throw new HttpError(503, "Invalid local mirror ID.");
  const dir = path.join(root, ".radicle/reader/storage", report.rid.slice(4));
  // All paths below are Git object paths. The caller cannot select a filesystem repository.
  const args = ["--no-replace-objects", "--no-lazy-fetch", "--literal-pathspecs", "--git-dir", dir];
  const env = {
    PATH: process.env.PATH,
    LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_OPTIONAL_LOCKS: "0",
  };
  const git = async (...command) =>
    (
      await exec("git", [...args, ...command], {
        env,
        encoding: "buffer",
        timeout: 15000,
        maxBuffer: 16 * 1024 * 1024,
      })
    ).stdout;
  return { git, args, env, rid: report.rid };
}

async function resolveCommit(git, value) {
  if (!value || value === "HEAD")
    return (await git("rev-parse", "--verify", "HEAD^{commit}")).toString().trim();
  if (!/^[0-9a-f]{40}$/.test(value)) throw new HttpError(400, "Invalid commit SHA.");
  try {
    if ((await git("cat-file", "-t", value)).toString().trim() !== "commit") throw new Error();
    await git("merge-base", "--is-ancestor", value, "HEAD");
  } catch {
    throw new HttpError(404, "This commit is outside the mirrored branch history.");
  }
  return value;
}

async function serve(mirror, operation, query, res) {
  const { git, rid } = mirror;
  if (operation === "project") {
    const [identity, latest] = await Promise.all([
      git("cat-file", "blob", "refs/rad/id:embeds/radicle.json"),
      git("log", "-1", "-z", "--format=" + commitFormat, "HEAD", "--"),
    ]);
    const { name, defaultBranch, description } =
      JSON.parse(identity).payload["xyz.radicle.project"];
    return { name, defaultBranch, description, rid, head: parseCommits(latest)[0] };
  }
  if (!["files", "history", "download"].includes(operation))
    throw new HttpError(404, "Unknown mirror endpoint.");
  const file = query.get("path") || "";
  if (file.includes("\0") || (file && file.split("/").some((p) => !p || p === "." || p === ".."))) {
    throw new HttpError(400, "Invalid repository path.");
  }
  const sha = await resolveCommit(git, query.get("rev"));
  if (operation === "history") {
    const page = Number(query.get("page") || 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000)
      throw new HttpError(400, "Invalid history page.");
    const bytes = await git(
      "log",
      "-z",
      "--format=" + commitFormat,
      "--topo-order",
      "--skip=" + (page - 1) * pageSize,
      "-n",
      String(pageSize + 1),
      sha,
      "--",
      ...(file ? [file] : []),
    );
    const commits = parseCommits(bytes);
    return { sha, commits: commits.slice(0, pageSize), hasMore: commits.length > pageSize };
  }
  const entry = file
    ? parseTree(await git("ls-tree", "-zl", sha, "--", file))[0]
    : { type: "tree", oid: sha + "^{tree}" };
  if (!entry) throw new HttpError(404, "This path does not exist at this commit.");
  if (operation === "download") {
    if (entry.type !== "blob") throw new HttpError(400, "Select a file to download.");
    const child = spawn("git", [...mirror.args, "cat-file", "blob", entry.oid], {
      env: mirror.env,
      stdio: ["ignore", "pipe", "ignore"],
    });
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", entry.size);
    res.setHeader(
      "Content-Disposition",
      "attachment; filename*=UTF-8''" +
        encodeURIComponent(path.posix.basename(file)).replace(
          /['()*]/g,
          (c) => "%" + c.charCodeAt(0).toString(16),
        ),
    );
    const finished = new Promise((ok, fail) => {
      child.once("error", fail);
      child.once("close", (code) => (code === 0 ? ok() : fail(new Error("Git read failed"))));
    });
    try {
      await Promise.all([pipeline(child.stdout, res), finished]);
    } finally {
      child.kill();
    }
    return;
  }
  if (entry.type === "tree")
    return { sha, type: "tree", entries: parseTree(await git("ls-tree", "-zl", entry.oid)) };
  const item = { sha, type: entry.type, oid: entry.oid, mode: entry.mode, size: entry.size };
  if (entry.type !== "blob" || entry.size > previewLimit) return item;
  const bytes = await git("cat-file", "blob", entry.oid);
  if (!bytes.includes(0)) {
    try {
      item.text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      /* binary file */
    }
  }
  return item;
}

export function mirrorMiddleware(root) {
  return async (req, res, next) => {
    if (!req.url?.startsWith(prefix)) return next();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    try {
      const origin = new URL("http://" + req.headers.host);
      if (
        !loopbacks.has(req.socket.remoteAddress) ||
        !localHosts.has(origin.hostname) ||
        (req.headers.origin && new URL(req.headers.origin).host !== origin.host) ||
        req.headers["sec-fetch-site"] === "cross-site"
      ) {
        throw new HttpError(403, "The private mirror is available on localhost.");
      }
      if (req.method !== "GET") throw new HttpError(405, "The mirror is read-only.");
      const url = new URL(req.url, origin);
      const data = await serve(
        await openMirror(root),
        url.pathname.slice(prefix.length),
        url.searchParams,
        res,
      );
      if (data !== undefined) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(data));
      }
    } catch (error) {
      if (res.headersSent || res.destroyed) {
        res.destroy();
        return;
      }
      res.statusCode = error.status || 503;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: error.status ? error.message : "Could not read the local Radicle object store.",
        }),
      );
    }
  };
}
