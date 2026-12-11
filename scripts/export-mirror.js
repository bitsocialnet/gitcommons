import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import snapshot from "../snapshot.json" with { type: "json" };

function git(repository, ...args) {
  return execFileSync("git", ["--no-replace-objects", "-C", repository, ...args], {
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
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

export function exportSnapshot(repository, project, directory) {
  const sha = project.head;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("Pin the snapshot to a full commit SHA.");
  if (git(repository, "rev-parse", "--is-shallow-repository").toString().trim() !== "false")
    throw new Error("The snapshot requires complete history.");
  for (const folder of ["trees", "commits", "blobs", "history"])
    mkdirSync(path.join(directory, folder), { recursive: true });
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
    const changes = (parentIds.length ? parentIds : [null]).map((parent) =>
      fields(
        git(
          repository,
          "diff-tree",
          "--root",
          "--no-commit-id",
          "--no-renames",
          "--name-only",
          "-r",
          "-z",
          ...(parent ? [parent] : []),
          id,
          "--",
        ),
      ),
    );
    tree(root);
    json("commits/" + id, { tree: root });
    commits.push({ sha: id, parents: parentIds, changes, author, date, subject });
  }
  json("history/" + sha, commits);
  const { author, date, subject } = commits[0];
  json("project", { ...project, head: { sha, author, date, subject } });
  return commits.length;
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
