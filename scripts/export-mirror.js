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
import snapshot from "../snapshot.json" with { type: "json" };

// Git hooks may export repository-local variables that override even an explicit -C.
const repositoryVariables = new Set(
  execFileSync("git", ["rev-parse", "--local-env-vars"], { encoding: "utf8" }).trim().split("\n"),
);
repositoryVariables.add("GIT_NAMESPACE");
const objectFolders = ["trees", "commits", "blobs", "history"];

function git(repository, ...args) {
  return execFileSync("git", ["--no-replace-objects", "-C", repository, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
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

function writeSnapshot(repository, project, directory) {
  const sha = project.head;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Pin the snapshot to a full commit SHA.");
  if (git(repository, "rev-parse", "--is-shallow-repository").toString().trim() !== "false")
    throw new Error("The snapshot requires complete history.");
  for (const folder of objectFolders) mkdirSync(path.join(directory, folder), { recursive: true });
  function json(file, data) {
    writeFileSync(path.join(directory, file + ".json"), JSON.stringify(data));
  }

  const seen = new Set();
  function tree(oid) {
    if (seen.has(oid)) return;
    seen.add(oid);
    const entries = fields(git(repository, "ls-tree", "-zl", oid)).map((row) => {
      const tab = row.indexOf("\t");
      const [mode, type, object, size] = row.slice(0, tab).trim().split(/\s+/);
      if (type === "tree") tree(object);
      if (type === "blob" && !seen.has(object)) {
        writeFileSync(
          path.join(directory, "blobs", object + ".bin"),
          git(repository, "cat-file", "blob", object),
        );
        seen.add(object);
      }
      return {
        name: row.slice(tab + 1),
        mode,
        type,
        oid: object,
        size: size === "-" ? null : Number(size),
      };
    });
    json("trees/" + oid, entries);
  }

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
  const commits = [];
  for (let i = 0; i < log.length; i += 6) {
    const [id, root, parents, author, date, subject] = log.slice(i, i + 6);
    const parentIds = parents ? parents.split(" ") : [];
    // Each parent comparison lets path history use Git's TREESAME merge simplification.
    const deletedPaths = new Set();
    const retainedPaths = new Set();
    const changes = (parentIds.length ? parentIds : [null]).map((parent) => {
      const records = fields(
        git(
          repository,
          "diff-tree",
          "--root",
          "--no-commit-id",
          "--no-renames",
          "--name-status",
          "-r",
          "-t",
          "-z",
          ...(parent ? [parent] : []),
          id,
          "--",
        ),
      );
      const changed = new Set();
      for (let i = 0; i < records.length; i += 2) {
        const name = records[i + 1];
        changed.add(name);
        if (records[i] === "D") deletedPaths.add(name);
        else retainedPaths.add(name);
      }
      return [...changed];
    });
    // Replacing a directory with a file can produce both a deletion and an addition at its path.
    const deleted = [...deletedPaths].filter((name) => !retainedPaths.has(name));
    tree(root);
    json("commits/" + id, { tree: root });
    commits.push({ sha: id, parents: parentIds, changes, deleted, author, date, subject });
  }
  json("history/" + sha, commits);
  const { author, date, subject } = commits[0];
  json("project", { ...project, head: { sha, author, date, subject } });
  return commits.length;
}

function checkSnapshotDestination(directory) {
  // A direct exporter invocation may point at a user directory. Only replace generated files.
  const entries = readdirSync(directory, { withFileTypes: true });
  if (
    entries.length &&
    (entries.length !== objectFolders.length + 1 ||
      !entries.some((entry) => entry.isFile() && entry.name === "project.json"))
  ) {
    throw new Error(
      "Refusing to replace a directory that is not a complete snapshot: " + directory,
    );
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name === "project.json") continue;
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

function build(directory) {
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
