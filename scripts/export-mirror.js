import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseManifest } from "../src/project.ts";
import snapshot from "../snapshot.json" with { type: "json" };

// Git hooks may export repository-local variables that override even an explicit -C.
const repositoryVariables = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).trim().split("\n"),
);
repositoryVariables.add("GIT_NAMESPACE");
const objectFolders = ["trees", "commits", "blobs", "history"];

export function git(repository, ...args) {
  return runGit(repository, args);
}
function runGit(repository, args, input) {
  return execFileSync("git", ["--no-replace-objects", "-C", repository, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    input,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !repositoryVariables.has(key)),
      ),
      LC_ALL: "C",
      GIT_TERMINAL_PROMPT: "0",
      GIT_NO_LAZY_FETCH: "1",
      // Permit transport only for the explicit public snapshot fetch, including on older Git.
      GIT_ALLOW_PROTOCOL: args[0] === "fetch" ? "https" : "",
    },
  });
}
function fields(bytes) {
  const text = bytes.toString("utf8");
  return text ? text.replace(/\0$/, "").split("\0") : [];
}

// Give Git only the selected public branch. Never create or modify refs in the source.
export function bundle(repository, branch, sha, directory, { depth } = {}) {
  const bare = path.join(directory, "..", "bundle.git");
  const ref = "refs/heads/" + branch;
  git(repository, "check-ref-format", ref);
  const objects = git(repository, "rev-parse", "--path-format=absolute", "--git-path", "objects")
    .toString()
    .replace(/\n$/, "");
  if (/[\r\n]/.test(objects)) throw new Error("Invalid Git object path.");
  mkdirSync(bare);
  git(bare, "init", "--bare", "--template=");
  writeFileSync(path.join(bare, "objects/info/alternates"), objects + "\n");
  git(bare, "symbolic-ref", "HEAD", ref);
  git(bare, "-c", "core.hooksPath=/dev/null", "update-ref", ref, sha);
  const filename = path.resolve(directory, sha + ".bundle");
  const config = depth ? ["-c", "pack.depth=" + depth] : [];
  git(bare, ...config, "bundle", "create", filename, "HEAD", ref);
  git(bare, "bundle", "verify", filename);
  return filename;
}

function writeSnapshot(repository, project, directory) {
  const sha = project.head;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Pin the snapshot to a full commit SHA.");
  if (git(repository, "rev-parse", "--is-shallow-repository").toString().trim() !== "false")
    throw new Error("The snapshot requires complete history.");
  for (const folder of objectFolders) mkdirSync(path.join(directory, folder), { recursive: true });
  function json(file, data) {
    writeFileSync(path.join(directory, file + ".json"), JSON.stringify(data));
  }

  // Batch by byte size. Launching a separate Git process per tree and blob took
  // tens of thousands of processes for each of Seedit and 5chan.
  const ids = git(repository, "rev-list", "--objects", "--no-object-names", sha, "--");
  const objects = runGit(repository, ["cat-file", "--batch-check"], ids)
    .toString()
    .trim()
    .split("\n");
  const sizes = new Map();
  for (const row of objects) {
    const [oid, type, size] = row.split(" ");
    if (!["tree", "blob", "commit"].includes(type) || !Number.isSafeInteger(Number(size)))
      throw new Error("Incomplete Git object " + oid);
    if (type !== "commit") sizes.set(oid, Number(size));
  }

  function flush(batch) {
    const data = runGit(repository, ["cat-file", "--batch"], batch.join("\n") + "\n");
    let offset = 0;
    for (const oid of batch) {
      const end = data.indexOf(10, offset);
      const [id, type, size] = data.toString("ascii", offset, end).split(" ");
      if (id !== oid || Number(size) !== sizes.get(oid)) throw new Error("Invalid object " + oid);
      const bytes = data.subarray(end + 1, end + 1 + Number(size));
      offset = end + 2 + Number(size);
      if (type === "blob") {
        writeFileSync(path.join(directory, "blobs", oid + ".bin"), bytes);
      } else {
        // Raw Git trees store mode, space, name, NUL and the binary object ID.
        const entries = [];
        for (let i = 0; i < bytes.length; ) {
          const space = bytes.indexOf(32, i);
          const nul = bytes.indexOf(0, space + 1);
          if (space < i || nul <= space || nul + 21 > bytes.length)
            throw new Error("Invalid Git tree " + oid);
          const mode = bytes.toString("ascii", i, space).padStart(6, "0");
          const name = bytes.toString("utf8", space + 1, nul);
          const object = bytes.toString("hex", nul + 1, nul + 21);
          const kind = mode === "040000" ? "tree" : mode === "160000" ? "commit" : "blob";
          entries.push({
            name,
            mode,
            type: kind,
            oid: object,
            size: kind === "blob" ? sizes.get(object) : null,
          });
          i = nul + 21;
        }
        json("trees/" + oid, entries);
      }
    }
  }
  let batch = [],
    total = 0;
  for (const [oid, size] of sizes) {
    if (batch.length && (total + size > 16 * 1024 * 1024 || batch.length >= 4096)) {
      flush(batch);
      batch = [];
      total = 0;
    }
    batch.push(oid);
    total += size;
  }
  if (batch.length) flush(batch);

  const log = fields(
    git(
      repository,
      "log",
      "--no-show-signature",
      "--topo-order",
      "-z",
      "--format=%H%x00%T%x00%P%x00%an%x00%aI%x00%s",
      sha,
      "--",
    ),
  );
  const diffFlags = ["diff-tree", "--root", "--no-renames", "--name-status", "-r", "-t", "-z"];
  const single = [];
  for (let i = 0; i < log.length; i += 6) {
    if (!log[i + 2].includes(" ")) single.push(log[i]);
  }
  // With -z each record starts with an object ID, followed by pairs of status and path.
  const diff = fields(runGit(repository, [...diffFlags, "--stdin"], single.join("\n") + "\n"));
  const byCommit = new Map();
  for (let i = 0; i < diff.length; ) {
    const id = diff[i++];
    const entries = [];
    while (i < diff.length && diff[i].length === 1) entries.push(diff[i++], diff[i++]);
    byCommit.set(id, entries);
  }
  const commits = [];
  for (let i = 0; i < log.length; i += 6) {
    const [id, root, parents, author, date, subject] = log.slice(i, i + 6);
    const parentIds = parents ? parents.split(" ") : [];
    // Each parent comparison lets path history use Git's TREESAME merge simplification.
    const deletedPaths = new Set();
    const retainedPaths = new Set();
    const replaced = new Set();
    const changes = (parentIds.length ? parentIds : [null]).map((parent) => {
      const records =
        parentIds.length > 1
          ? fields(git(repository, ...diffFlags, "--no-commit-id", parent, id, "--"))
          : byCommit.get(id) || [];
      const changed = new Set();
      for (let i = 0; i < records.length; i += 2) {
        const name = records[i + 1];
        // A file replaced by a directory, or the reverse, is a deletion and an addition of one path.
        if (changed.has(name)) replaced.add(name);
        changed.add(name);
        if (records[i] === "D") deletedPaths.add(name);
        else retainedPaths.add(name);
      }
      return [...changed];
    });
    const deleted = [...deletedPaths].filter((name) => !retainedPaths.has(name));
    json("commits/" + id, { tree: root });
    commits.push({
      sha: id,
      parents: parentIds,
      changes,
      deleted,
      ...(replaced.size && { replaced: [...replaced] }),
      author,
      date,
      subject,
    });
  }
  json("history/" + sha, commits);
  const { author, date, subject } = commits[0];
  const defaultBranch = project.defaultBranch || "master";
  bundle(repository, defaultBranch, sha, directory);
  const root = JSON.parse(readFileSync(path.join(directory, "trees", log[1] + ".json")));
  const file = (name) => root.find((e) => e.type === "blob" && e.name === name);
  const manifest = file("gitcommons.json");
  const config =
    manifest &&
    parseManifest(
      JSON.parse(readFileSync(path.join(directory, "blobs", manifest.oid + ".bin"), "utf8")),
    );
  const images = {};
  for (const entry of fields(git(repository, "ls-tree", "-rz", sha))) {
    const [meta, ...parts] = entry.split("\t");
    const filename = parts.join("\t");
    if (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(filename) && meta.includes(" blob "))
      images[filename] = meta.split(" ")[2];
  }
  json("project", {
    ...project,
    defaultBranch,
    config,
    images,
    head: { sha, author, date, subject },
  });
  return commits.length;
}

function checkSnapshotDestination(directory) {
  // A direct exporter invocation may point at a user directory. Only replace generated files.
  const entries = readdirSync(directory, { withFileTypes: true });
  if (
    entries.length &&
    (![objectFolders.length + 1, objectFolders.length + 2].includes(entries.length) ||
      !entries.some((entry) => entry.isFile() && entry.name === "project.json"))
  ) {
    throw new Error(
      "Refusing to replace a directory that is not a complete snapshot: " + directory,
    );
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name === "project.json") continue;
    if (
      entry.isFile() &&
      /^[a-f0-9]{40}\.bundle$/.test(entry.name) &&
      entry.name ===
        JSON.parse(readFileSync(path.join(directory, "project.json"))).head.sha + ".bundle"
    )
      continue;
    if (entry.isDirectory() && objectFolders.includes(entry.name)) {
      const pattern = entry.name === "blobs" ? /^[a-f0-9]{40}\.bin$/ : /^[a-f0-9]{40}\.json$/;
      if (
        readdirSync(path.join(directory, entry.name), { withFileTypes: true }).every(
          (file) => file.isFile() && pattern.test(file.name),
        )
      )
        continue;
    }
    throw new Error("Snapshot destination contains unrelated files: " + directory);
  }
}

export function exportSnapshot(repository, project, directory) {
  const parent = path.dirname(path.resolve(directory));
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(path.join(parent, ".gitcommons-export-"));
  const next = path.join(staging, "next");
  const previous = path.join(staging, "previous");
  try {
    const count = writeSnapshot(repository, project, next);
    if (existsSync(directory)) {
      checkSnapshotDestination(directory);
      renameSync(directory, previous);
    }
    try {
      renameSync(next, directory);
    } catch (error) {
      if (existsSync(previous) && !existsSync(directory)) renameSync(previous, directory);
      throw error;
    }
    rmSync(previous, { recursive: true, force: true });
    return count;
  } finally {
    // Keep the backup if a filesystem error prevented restoring it.
    if (!existsSync(previous)) rmSync(staging, { recursive: true, force: true });
  }
}

export function publicSnapshot(env) {
  // Never promote a local branch or a deployment preview to the published mirror.
  if (
    env.VERCEL_ENV === "production" &&
    env.VERCEL_GIT_REPO_OWNER === "bitsocialnet" &&
    env.VERCEL_GIT_REPO_SLUG === "gitcommons" &&
    env.VERCEL_GIT_COMMIT_REF === snapshot.defaultBranch &&
    /^[0-9a-f]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA)
  ) {
    return { ...snapshot, head: env.VERCEL_GIT_COMMIT_SHA };
  }
  return snapshot;
}

export function build(directory, snapshot = publicSnapshot(process.env)) {
  const reportFile = ".radicle/result.json";
  let repository = process.cwd();
  let temp;
  try {
    if (existsSync(reportFile)) {
      const { rid, receivedRefs } = JSON.parse(readFileSync(reportFile, "utf8"));
      if (
        /^rad:z[1-9A-HJ-NP-Za-km-z]+$/.test(rid) &&
        receivedRefs?.["refs/heads/" + snapshot.defaultBranch] === snapshot.head
      )
        repository = path.resolve(".radicle/reader/storage", rid.slice(4));
    }
    let complete = false;
    try {
      git(repository, "cat-file", "-e", snapshot.head + "^{commit}");
      complete =
        git(repository, "rev-parse", "--is-shallow-repository").toString().trim() === "false";
    } catch {
      /* A source archive may not include a Git database. */
    }
    if (!complete) {
      temp = mkdtempSync(path.join(tmpdir(), "gitcommons-public-"));
      git(temp, "init", "--bare");
      git(
        temp,
        "fetch",
        "--no-tags",
        "https://github.com/bitsocialnet/gitcommons.git",
        snapshot.head,
      );
      repository = temp;
    }
    const count = exportSnapshot(repository, snapshot, directory);
    console.log("Exported " + count + " public commits at " + snapshot.head);
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("Specify the snapshot output directory.");
  build(process.argv[2]);
}
