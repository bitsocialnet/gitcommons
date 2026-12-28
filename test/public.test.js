import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { writeProject } from "../scripts/projects.js";
import { signBranch, verify } from "../src/git/identity.ts";
import { checkedBundle } from "../src/git/sync.ts";
import { bundlePath, publicJson, publicBlob, readBundle, readProject } from "../src/git/public.ts";
import {
  catalog,
  hasProject,
  parseRoute,
  publicProject,
  replicas,
  savedSnapshots,
} from "../src/project.ts";

const repo = "bitsocialnet/5chan";

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), "gc-public-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const source = join(base, "source");
  const output = join(base, "projects");
  await mkdir(source);
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-C",
        source,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.net",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { encoding: "utf8" },
    ).trim();
  git("init", "-q", "--template=", "-b", "master");
  const versions = [];
  for (let i = 0; i < 5; i++) {
    const text =
      Array.from({ length: 200 }, (_, j) => "An example row " + j).join("\n") + "\n" + i + "\n";
    await writeFile(join(source, "readme.md"), text);
    git("add", "readme.md");
    git("commit", "-qm", "Version " + i);
    versions.push({ head: git("rev-parse", "HEAD"), text });
  }
  const head = versions.at(-1).head;
  git("switch", "-qc", "private");
  await writeFile(join(source, "private"), "unpublished");
  git("add", "private");
  git("commit", "-qm", "Private");
  const origin = await writeProject(repo, source, head, output);
  return { origin, versions, base, source, output, git };
}

test("the public export pins one branch, supports sparse history and never includes the active private branch", async (t) => {
  const { origin, versions, base, git, source, output } = await fixture(t);
  assert.equal(origin.repo, repo);
  assert.equal(origin.head, versions.at(-1).head);
  await verify(origin);
  const signal = new AbortController().signal;
  const requests = [];
  const metadata = [];
  let corrupt = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith(".bundle")) assert.equal(options.cache, "no-store");
    const data = await readFile(join(base, url));
    const range = options.headers?.Range;
    if (url.endsWith(".json")) metadata.push(url.split("/").at(-1));
    if (!range) return new Response(data);
    requests.push(range);
    const [, from, to] = range.match(/^bytes=(\d+)-(\d+)$/);
    const body = data.subarray(Number(from), Number(to) + 1);
    if (corrupt) body[0] ^= 1;
    return new Response(body, {
      status: 206,
      headers: { "Content-Range": "bytes " + from + "-" + to + "/" + data.length },
    });
  });
  const project = await readProject(origin);
  assert.deepEqual(
    project.snapshot.entries.map((e) => e.name),
    ["readme.md"],
  );
  assert.equal(project.snapshot.count, 5);
  assert.equal(requests.length, 0);
  const fileAtHead = await publicBlob(origin, project.snapshot.entries[0].oid, signal);
  assert.equal(await fileAtHead.text(), versions.at(-1).text);
  assert.deepEqual(metadata, ["project.json", "tip.json"]);
  const index = JSON.parse(await readFile(join(output, origin.digest, "index.json")));
  for (const [i, row] of index.records.entries()) {
    assert.notEqual(row[1], "commit");
    const ref = row[6];
    if (ref !== null) assert.ok(Number.isInteger(ref) && ref >= 0 && ref < i);
  }
  assert.equal((await publicJson(origin, "history/" + origin.head, signal)).length, 5);
  for (const { head, text } of versions) {
    const { tree } = await publicJson(origin, "commits/" + head, signal);
    const [entry] = await publicJson(origin, "trees/" + tree, signal);
    const count = requests.length;
    assert.deepEqual(await publicJson(origin, "trees/" + tree, signal), [entry]);
    assert.equal(requests.length, count);
    assert.equal(await (await publicBlob(origin, entry.oid, signal)).text(), text);
  }
  assert.ok(requests.length > 0);
  assert.equal(metadata.filter((name) => name === "index.json").length, 1);
  await assert.rejects(
    publicJson(origin, "commits/" + git("rev-parse", "HEAD"), signal),
    /outside/,
  );
  const file = await readBundle(origin, signal, () => {});
  assert.equal((await checkedBundle(file, origin)).graph.history.length, 5);
  corrupt = true;
  await assert.rejects(publicBlob(origin, project.snapshot.entries[0].oid, signal));
  assert.equal(git("branch", "--show-current"), "private");
  assert.equal(git("status", "--porcelain"), "");
  await assert.rejects(writeProject(repo, source, versions[0].head, output, origin), /discard/);
  assert.deepEqual(
    await readFile(join(base, bundlePath(origin))),
    Buffer.from(await file.arrayBuffer()),
  );
});

test("overlapping Git reads share ranges within a view and independently cancel across views", async (t) => {
  const { origin, base, versions } = await fixture(t);
  const requests = [];
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let paused = false;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const data = await readFile(join(base, url));
    const range = options.headers?.Range;
    if (!range) return new Response(data);
    const { signal } = options;
    requests.push({ range, signal });
    if (paused) {
      started.resolve();
      await release.promise;
    }
    signal.throwIfAborted();
    const [, from, to] = range.match(/^bytes=(\d+)-(\d+)$/);
    return new Response(data.subarray(Number(from), Number(to) + 1), {
      status: 206,
      headers: { "Content-Range": "bytes " + from + "-" + to + "/" + data.length },
    });
  });
  const project = await readProject(origin);
  const read = (signal) => publicBlob(origin, project.snapshot.entries[0].oid, signal);
  const view = new AbortController();
  const [a, b] = await Promise.all([read(view.signal), read(view.signal)]);
  assert.equal(await a.text(), versions.at(-1).text);
  assert.equal(await b.text(), versions.at(-1).text);
  const count = requests.length;
  assert.ok(count > 0);
  assert.equal(new Set(requests.map((r) => r.range)).size, count);

  const other = new AbortController();
  paused = true;
  const closing = read(view.signal);
  const opening = read(other.signal);
  await started.promise;
  view.abort();
  release.resolve();
  await assert.rejects(closing, { name: "AbortError" });
  assert.equal(await (await opening).text(), versions.at(-1).text);
  assert.equal(requests.filter((item) => item.signal === other.signal).length, count);
});

test("a refresh verifies the existing bundle and preserves its peer group for the same public tip", async (t) => {
  const { origin, base, source, output } = await fixture(t);
  const next = join(base, "next");
  assert.deepEqual(await writeProject(repo, source, origin.head, next, origin, output), origin);
  await writeFile(join(output, origin.digest, "branch.bundle"), "damaged");
  await assert.rejects(writeProject(repo, source, origin.head, next, origin, output), /checksum/);
  const original = await readFile(join(next, origin.digest, "branch.bundle"));
  assert.equal((await checkedBundle(new Blob([original]), origin)).graph.head, origin.head);
});

test("a public refresh accepts a descendant and keeps both branch exports independently usable", async (t) => {
  const { origin, base, source, output, git } = await fixture(t);
  const privateHead = git("rev-parse", "HEAD");
  git("switch", "-q", "master");
  await writeFile(join(source, "readme.md"), "Updated documentation\n");
  git("commit", "-qam", "Update docs");
  const head = git("rev-parse", "HEAD");
  const next = join(base, "next");
  const updated = await writeProject(repo, source, head, next, origin, output);
  assert.equal(updated.head, head);
  assert.notEqual(updated.digest, origin.digest);
  for (const [root, snapshot] of [[output, origin], [next, updated]]) {
    const bytes = await readFile(join(root, snapshot.digest, "branch.bundle"));
    const { graph } = await checkedBundle(new Blob([bytes]), snapshot);
    assert.equal(graph.head, snapshot.head);
    assert.ok(graph.roots.has(origin.head));
    assert.equal(graph.roots.has(head), snapshot === updated);
    assert.equal(graph.roots.has(privateHead), false);
  }
});

test("a new build can use cached Git metadata for the same pack but never stale peer credentials", async (t) => {
  const { origin, output } = await fixture(t);
  const { repo, head, branch, digest, size } = origin;
  const next = (await signBranch({ repo, head, branch, digest, size })).origin;
  const cached = JSON.parse(await readFile(join(output, digest, "project.json")));
  assert.equal(cached.snapshot.origin, undefined);
  cached.snapshot.origin = origin;
  t.mock.method(globalThis, "fetch", async () => Response.json(cached));
  const project = await readProject(next);
  assert.deepEqual(project.snapshot.origin, next);
  assert.deepEqual((await readProject(origin)).snapshot.origin, origin);
  await assert.rejects(readProject({ ...next, signature: origin.signature }), /signature/);
  const other = (await signBranch({ repo, head: "b".repeat(40), branch, digest, size })).origin;
  await assert.rejects(readProject(other), /revision/);
});

test("the public route works before import without overriding a user's publisher", (t) => {
  const base = "#/" + repo;
  catalog[repo] = { repo, head: "latest" };
  t.after(() => {
    delete catalog[repo];
    savedSnapshots.delete(repo);
    replicas.delete(repo);
  });
  assert.equal(hasProject(repo), true);
  assert.equal(parseRoute(base).tab, "files");
  assert.equal(parseRoute(base + "/patches/share/abc").share, "abc");
  assert.equal(parseRoute(base + "/patches/translate/it").language, "it");
  for (const code of ["..", "en.json", "en/it", "a%2fb"])
    assert.equal(parseRoute(base + "/patches/translate/" + code), null);
  assert.deepEqual(parseRoute(base + "/commit/" + "1".repeat(40)), {
    repo,
    tab: "history",
    id: "1".repeat(40),
  });
  for (const id of ["HEAD", "f".repeat(40) + "/file", "abcd", "../other"])
    assert.equal(parseRoute(base + "/commit/" + id), null);
  assert.equal(publicProject(repo).head, "latest");
  savedSnapshots.set(repo, { snapshot: { origin: { repo, head: "offline" } } });
  assert.equal(publicProject(repo).head, "offline");
  replicas.set(repo, { replica: { publisher: true } });
  assert.equal(parseRoute(base + "/patches/translate/it"), null);
  assert.equal(publicProject(repo), undefined);
  assert.equal(hasProject(repo), true);
});
