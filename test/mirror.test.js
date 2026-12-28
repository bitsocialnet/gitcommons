import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { exportSnapshot, publicSnapshot } from "../scripts/export-mirror.js";
import { selectHistory, loadMirrorReadme, mirrorBase } from "../src/snapshot.ts";
import { editHref, mirrorHref, defaultRepo, parseRoute } from "../src/project.ts";

test("mirror permalinks round-trip nested Git filenames", () => {
  const sha = "a".repeat(40);
  const file = "docs/guide/design [1] #?.md";
  for (const tab of ["files", "history"]) {
    assert.deepEqual(parseRoute(mirrorHref(defaultRepo, tab, sha, file)), {
      repo: defaultRepo,
      tab,
      rev: sha,
      path: file,
    });
  }
  assert.equal(parseRoute("#/bitsocialnet/gitcommons").tab, "files");
  assert.equal(parseRoute("#/bitsocialnet/seedit/files"), null);
  const edit = { repo: defaultRepo, tab: "files", rev: "HEAD", path: "docs/a b#1.md", edit: true };
  assert.deepEqual(parseRoute(editHref(defaultRepo, edit.path)), edit);
  for (const path of ["", "/", "/..%2Fsecret", "/docs/../x"])
    assert.equal(parseRoute("#/" + defaultRepo + "/edit" + path), null);
});

test("the static snapshot contains only the pinned history, trees and file bytes", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "gitcommons-reader-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const rid = "rad:z123456";
  const storage = path.join(root, ".radicle/reader/storage");
  const src = path.join(root, "source");
  const bare = path.join(storage, rid.slice(4));
  const file = "docs/guide/design [1] #?.md";
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Reader",
        "-c",
        "user.email=reader@example.com",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      {
        cwd: src,
        encoding: "utf8",
        env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      },
    ).trim();

  await mkdir(path.join(src, "docs/guide"), { recursive: true });
  await mkdir(storage, { recursive: true });
  await writeFile(path.join(root, ".radicle/result.json"), JSON.stringify({ rid }));
  git("init", "-q", "-b", "main");
  await writeFile(path.join(src, "gitcommons.json"), JSON.stringify({ community: "Discuss.bso" }));
  await writeFile(path.join(src, file), "first version\n");
  git("add", ".");
  git("commit", "-qm", "Create the guide");
  const old = git("rev-parse", "HEAD");
  git("mv", "docs", "archive");
  git("commit", "-qm", "Delete the original guide path");
  const deletion = git("rev-parse", "HEAD");
  git("mv", "archive", "docs");
  await writeFile(path.join(src, file), "second version\n");
  await writeFile(path.join(src, "binary"), Buffer.from([0, 254, 20]));
  git("add", ".");
  git("commit", "-qm", "Revise the guide");
  const head = git("rev-parse", "HEAD");
  git("switch", "-q", "-c", "unpublished");
  await writeFile(path.join(src, "private.txt"), "only on a private ref");
  git("add", ".");
  git("commit", "-qm", "Private work");
  const privateCommit = git("rev-parse", "HEAD");
  git("tag", "unpublished-tag");
  git("clone", "-q", "--bare", "--no-local", ".", bare);
  const directory = path.join(root, "public");
  exportSnapshot(bare, { head, defaultBranch: "main" }, directory);
  const json = async (file) => JSON.parse(await readFile(path.join(directory, file + ".json")));
  assert.equal((await json("project")).head.sha, head);
  assert.deepEqual((await json("project")).config, { community: "discuss.bso" });
  const bundle = path.join(directory, head + ".bundle");
  const clone = path.join(root, "fresh");
  assert.deepEqual(
    git("bundle", "list-heads", bundle).split("\n").sort(),
    [head + " HEAD", head + " refs/heads/main"].sort(),
  );
  git("clone", "-q", bundle, clone);
  assert.equal(git("-C", clone, "rev-parse", "HEAD"), head);
  assert.equal(git("-C", clone, "branch", "--show-current"), "main");
  assert.equal(git("-C", clone, "rev-list", "--count", "HEAD"), "3");
  git("-C", clone, "fsck", "--full");
  assert.throws(() => git("-C", clone, "cat-file", "-e", privateCommit));
  assert.equal(git("rev-parse", "HEAD"), privateCommit);
  const history = await json("history/" + head);
  assert.deepEqual(
    selectHistory(history, head, file).commits.map((c) => c.sha),
    [head, deletion, old],
  );
  assert.deepEqual(selectHistory(history, old, "binary").commits, []);
  assert.deepEqual(
    selectHistory(history, head, "docs").commits.map((c) => c.sha),
    [head, deletion, old],
  );
  assert.deepEqual(
    history.find((c) => c.sha === deletion).deleted.sort(),
    ["docs", "docs/guide", file].sort(),
  );
  assert.ok(!history.find((c) => c.sha === head).deleted.includes(file));
  for (const [rev, expected] of [
    [old, "first version\n"],
    [head, "second version\n"],
  ]) {
    let tree = (await json("commits/" + rev)).tree;
    for (const part of file.split("/"))
      tree = (await json("trees/" + tree)).find((e) => e.name === part).oid;
    assert.equal(await readFile(path.join(directory, "blobs", tree + ".bin"), "utf8"), expected);
  }
  const binary = (await json("trees/" + (await json("commits/" + head)).tree)).find(
    (e) => e.name === "binary",
  );
  assert.deepEqual(
    await readFile(path.join(directory, "blobs", binary.oid + ".bin")),
    Buffer.from([0, 254, 20]),
  );
  const inherited = process.env.GIT_DIR;
  try {
    process.env.GIT_DIR = path.join(root, "unrelated.git");
    exportSnapshot(bare, { head: old }, directory);
  } finally {
    if (inherited === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = inherited;
  }
  assert.equal((await json("project")).head.sha, old);
  await assert.rejects(readFile(bundle), { code: "ENOENT" });
  assert.throws(() => exportSnapshot(bare, { head: "f".repeat(40) }, directory));
  assert.equal((await json("project")).head.sha, old);
  await assert.rejects(readFile(path.join(directory, "blobs", binary.oid + ".bin")), {
    code: "ENOENT",
  });
  await assert.rejects(readFile(path.join(directory, "commits", head + ".json")), {
    code: "ENOENT",
  });
});

test("only the production GitCommons master deployment advances the fallback pin", () => {
  const sha = "e".repeat(40);
  const fallback = publicSnapshot({}).head;
  const production = {
    VERCEL_ENV: "production",
    VERCEL_GIT_REPO_OWNER: "bitsocialnet",
    VERCEL_GIT_REPO_SLUG: "gitcommons",
    VERCEL_GIT_COMMIT_REF: "master",
    VERCEL_GIT_COMMIT_SHA: sha,
  };
  assert.equal(publicSnapshot(production).head, sha);
  for (const change of [
    { VERCEL_ENV: "preview" },
    { VERCEL_GIT_REPO_OWNER: "other" },
    { VERCEL_GIT_REPO_SLUG: "other" },
    { VERCEL_GIT_COMMIT_REF: "feature" },
    { VERCEL_GIT_COMMIT_SHA: "HEAD" },
  ])
    assert.equal(publicSnapshot({ ...production, ...change }).head, fallback);
});

test("a mirrored README needs only the selected repository's local Git objects", async (t) => {
  const repo = "other/project";
  const base = mirrorBase(repo);
  const entries = new Map([
    [base + "commits/abc.json", JSON.stringify({ tree: "root" })],
    [base + "trees/root.json", JSON.stringify([{ name: "README.md", type: "blob", oid: "doc" }])],
    [base + "blobs/doc.bin", "# Local"],
  ]);
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.ok(entries.has(url));
    return new Response(entries.get(url));
  });
  assert.deepEqual(
    await loadMirrorReadme(JSON.stringify([repo, "abc"]), new AbortController().signal),
    { markdown: "# Local" },
  );
  assert.notEqual(base, mirrorBase(defaultRepo));
});

test("Radicle object permalinks accept a single full identifier", () => {
  for (const tab of ["issues", "patches"]) {
    const base = mirrorHref(defaultRepo, tab);
    const id = "a".repeat(40);
    assert.deepEqual(parseRoute(base + "/" + id), { repo: defaultRepo, tab, id });
    assert.equal(parseRoute(base + "/invalid"), null);
    assert.equal(parseRoute(base + "/" + id + "/extra"), null);
  }
});
