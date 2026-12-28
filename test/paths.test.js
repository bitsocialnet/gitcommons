import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exportSnapshot } from "../scripts/export-mirror.js";
import { inspectBundle } from "../src/git/graph.ts";
import { highlight, languageOf } from "../src/highlight.ts";
import { changedFiles, matchPaths, pathsAt } from "../src/paths.ts";

test("file names come from history alone, through merges, deletions and renames", () => {
  const dir = mkdtempSync(join(tmpdir(), "gitcommons-paths-"));
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-C",
        dir,
        "-c",
        "user.name=A",
        "-c",
        "user.email=a@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { encoding: "utf8" },
    );
  const write = (path, text) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  try {
    git("init", "-q", "-b", "main", "--template=");
    write("README.md", "one");
    write("src/deep/a.ts", "a");
    write("src/b.ts", "b");
    write("old/only.txt", "x");
    commit("first");
    git("checkout", "-q", "-b", "side");
    git("rm", "-q", "src/b.ts");
    write("side/new.ts", "side");
    commit("remove b, add side");
    git("checkout", "-q", "main");
    write("src/b.ts", "changed on main");
    git("mv", "old/only.txt", "moved.txt");
    commit("change b, move a file");
    try {
      git("merge", "-q", "side");
    } catch {
      // Keep main's copy of the file the side branch deleted.
      git("add", "src/b.ts");
      git("commit", "-q", "-m", "merge side");
    }
    // A file replaced by a directory of the same name.
    git("rm", "-q", "moved.txt");
    write("moved.txt/inner.md", "now a directory");
    commit("file to directory");
    git("rm", "-q", "-r", "moved.txt");
    write("moved.txt", "a file again");
    commit("directory to file");
    git("bundle", "create", "-q", join(dir, "all.bundle"), "HEAD", "refs/heads/main");
    const { history } = inspectBundle(readFileSync(join(dir, "all.bundle")));
    for (const sha of git("rev-list", "HEAD").trim().split("\n"))
      assert.deepEqual(
        pathsAt(history, sha),
        git("ls-tree", "-r", "--name-only", sha).trim().split("\n").sort(),
        sha,
      );
    // Both sides of a file and directory swap are listed, and ordinary directories are not.
    for (const commit of history.slice(0, 2))
      assert.deepEqual(changedFiles(commit), ["moved.txt", "moved.txt/inner.md"], commit.subject);
    assert.deepEqual(changedFiles(history.at(-1)), [
      "README.md",
      "old/only.txt",
      "src/b.ts",
      "src/deep/a.ts",
    ]);
    // The published history says the same as the one read in the browser.
    const head = git("rev-parse", "HEAD").trim();
    const published = join(dir, ".git", "published");
    exportSnapshot(dir, { head, defaultBranch: "main" }, published);
    const facts = (commits) =>
      commits.map(({ sha, changes, deleted, replaced = [] }) => [
        sha,
        changes.map((paths) => [...paths].sort()),
        [...deleted].sort(),
        replaced,
      ]);
    const bySha = (a, b) => a[0].localeCompare(b[0]);
    assert.deepEqual(
      facts(JSON.parse(readFileSync(join(published, "history", head + ".json"), "utf8"))).sort(
        bySha,
      ),
      facts(history).sort(bySha),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("finding a file ranks its name above its folders", () => {
  const paths = ["src/main/readme.ts", "docs/main.md", "main.ts", "src/domain/x.ts"];
  assert.deepEqual(matchPaths(paths, "main"), [
    "main.ts",
    "docs/main.md",
    "src/domain/x.ts",
    "src/main/readme.ts",
  ]);
  assert.deepEqual(matchPaths(paths, "src READ"), ["src/main/readme.ts"]);
  assert.deepEqual(matchPaths(paths, "nothing"), []);
  assert.equal(matchPaths(paths, "", 2).length, 2);
});

test("highlighting escapes markup and keeps the text exactly", () => {
  const source = 'const a = "<img src=x onerror=alert(1)>"; // <b>\n';
  const html = highlight(source, "src/a.ts");
  assert.ok(html.includes("hljs-") && !html.includes("<img") && !html.includes("<b>"));
  const text = html
    .replace(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");
  assert.equal(text, source);
  assert.equal(highlight("plain", "LICENSE"), undefined);
  assert.equal(languageOf("Dockerfile"), "dockerfile");
  assert.equal(languageOf("a/b.unknown"), undefined);
});
