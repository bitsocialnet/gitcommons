import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { mirrorMiddleware } from "../scripts/mirror-api.js";
import { mirrorHref, mirrorRepo, parseRoute } from "../src/project.js";

test("mirror permalinks round-trip nested Git filenames", () => {
  const sha = "a".repeat(40);
  const file = "docs/guide/design [1] #?.md";
  for (const tab of ["files", "history"]) {
    assert.deepEqual(parseRoute(mirrorHref(tab, sha, file)), {
      repo: mirrorRepo,
      tab,
      rev: sha,
      path: file,
    });
  }
  assert.equal(parseRoute("#/bitsocialnet/gitcommons").tab, "files");
  assert.equal(parseRoute("#/bitsocialnet/seedit/files"), null);
});

test("the receiving Git store serves history and revision-pinned file bytes", async (t) => {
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
  await writeFile(path.join(src, file), "first version\n");
  git("add", ".");
  git("commit", "-qm", "Create the guide");
  const old = git("rev-parse", "HEAD");
  await writeFile(path.join(src, file), "second version\n");
  await writeFile(path.join(src, "binary"), Buffer.from([0, 254, 20]));
  git("add", ".");
  git("commit", "-qm", "Revise the guide");
  const head = git("rev-parse", "HEAD");
  git("clone", "-q", "--bare", "--no-local", ".", bare);
  const read = mirrorMiddleware(root);
  const server = createServer((req, res) =>
    read(req, res, () => {
      res.statusCode = 404;
      res.end();
    }),
  );
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = (op, query = {}) =>
    fetch(
      "http://127.0.0.1:" +
        server.address().port +
        "/api/mirror/" +
        op +
        "?" +
        new URLSearchParams(query),
    );
  const json = async (op, query) => {
    const response = await api(op, query);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  };

  const history = await json("history", { path: file });
  assert.deepEqual(
    history.commits.map((c) => [c.sha, c.subject]),
    [
      [head, "Revise the guide"],
      [old, "Create the guide"],
    ],
  );
  assert.deepEqual(
    (await json("files", { rev: old, path: "docs/guide" })).entries.map((e) => e.name),
    [path.basename(file)],
  );
  assert.equal((await json("files", { rev: old, path: file })).text, "first version\n");
  assert.equal((await json("files", { path: file })).text, "second version\n");
  assert.equal((await json("files", { path: "binary" })).text, undefined);
  assert.deepEqual(
    Buffer.from(await (await api("download", { path: "binary" })).arrayBuffer()),
    Buffer.from([0, 254, 20]),
  );
  assert.equal((await api("files", { rev: old, path: "binary" })).status, 404);
  assert.equal((await api("files", { rev: "f".repeat(40) })).status, 404);
});
