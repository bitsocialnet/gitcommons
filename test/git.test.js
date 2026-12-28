import { randomBytes } from "node:crypto";
import { signBranch, compatible, verify, digest } from "../src/git/identity.ts";
import {
  checkAdvance,
  checkedBundle,
  deltaPlan,
  missingBytes,
  preservesRecords,
} from "../src/git/sync.ts";
import { repackUpdate } from "../src/git/create.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { inspectBundle, parseTree } from "../src/git/graph.ts";
import { readObject } from "../src/git/pack.ts";
import { commitEdit, createRepository } from "../src/git/create.ts";
import { change } from "../src/patch.ts";
import { invitePath, parseInvite } from "../src/git/transfer.ts";

function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), "gitcommons-objects-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args],
      {
        cwd,
        encoding: "utf8",
        env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
      },
    ).trim();
  return { git, cwd };
}
test("a browser root commit is a standalone native Git repository", async (t) => {
  const { git, cwd } = setup(t);
  const data = new Uint8Array(
    await (await createRepository("# Hello 🌲\n", "Alice")).arrayBuffer(),
  );
  const index = inspectBundle(data);
  assert.equal(index.history.length, 1);
  writeFileSync(join(cwd, "created.bundle"), data);
  git("clone", "-q", "created.bundle", "copy");
  assert.equal(git("-C", "copy", "rev-parse", "HEAD"), index.head);
  assert.equal(git("-C", "copy", "show", "HEAD:README.md"), "# Hello 🌲");
  assert.equal(git("-C", "copy", "fsck", "--full"), "");
  const corrupt = data.slice();
  corrupt[corrupt.length - 25] ^= 1;
  assert.throws(() => inspectBundle(corrupt), /checksum/);
  assert.throws(() => inspectBundle(data.slice(0, -2)), /checksum/);
  assert.throws(() => inspectBundle(Buffer.from("# v2 git bundle\n-abc missing\n\n")), /complete/);
});
test("a native delta-packed history round trips with a nested browser edit and unchanged binary data", async (t) => {
  const { git, cwd } = setup(t);
  git("init", "-q", "-b", "main");
  mkdirSync(join(cwd, "docs"));
  const file = "docs/a file.md",
    binary = Buffer.from([0, 1, 255]);
  writeFileSync(join(cwd, "image.png"), binary);
  let before;
  for (let i = 0; i < 12; i++) {
    before = "Test content\n".repeat(3000) + i + "\n";
    writeFileSync(join(cwd, file), before);
    git("add", ".");
    git("commit", "-qm", "Change " + i);
  }
  git("bundle", "create", "native.bundle", "HEAD", "refs/heads/main");
  const data = readFileSync(join(cwd, "native.bundle"));
  const r = inspectBundle(data);
  assert.equal(r.history.length, 12);
  assert.ok([...r.index.values()].some((entry) => entry.base));
  assert.deepEqual(Buffer.from(readObject(data, r.index, r.images["image.png"])), binary);
  const root = parseTree(readObject(data, r.index, r.roots.get(r.head)), r.index);
  assert.deepEqual(
    root.map((e) => e.name),
    ["docs", "image.png"],
  );
  const edit = change(
    { repo: "a/b", sha: r.head, path: file, oid: git("rev-parse", "HEAD:" + file) },
    before,
    "Changed\n",
    "Update",
  );
  const copy = {
    ...r,
    bundle: new Blob([data]),
    project: { head: { sha: r.head }, defaultBranch: "main" },
  };
  const out = await commitEdit(copy, edit, "Bob");
  const bytes = new Uint8Array(await out.arrayBuffer());
  assert.ok(await preservesRecords(copy.bundle, bytes));
  const next = inspectBundle(bytes);
  assert.deepEqual(next.history[0].parents, [r.head]);
  assert.equal(next.history.length, 13);
  writeFileSync(join(cwd, "browser.bundle"), bytes);
  git("clone", "-q", "browser.bundle", "copy");
  assert.equal(git("-C", "copy", "fsck", "--full"), "");
  assert.equal(git("-C", "copy", "show", "HEAD:" + file), "Changed");
  assert.equal(git("-C", "copy", "diff", "--name-only", "HEAD^", "HEAD"), file);
  assert.deepEqual(readFileSync(join(cwd, "copy/image.png")), binary);
  await assert.rejects(commitEdit(copy, { ...edit, sha: next.head }, "Eve"), /branch changed/);
});
test("an invite binds a name, full commit, byte count, checksum and room secret", () => {
  const expected = {
    repo: "a/example",
    head: "2".repeat(40),
    digest: "a".repeat(64),
    size: 1066,
    key: "c".repeat(48),
    offer: "abcdefgh",
    branch: "main",
    seq: 1,
    publicKey: "b".repeat(64),
    signature: "c".repeat(128),
  };
  const link = invitePath(expected);
  assert.deepEqual(parseInvite("https://another.local/" + link), expected);
  for (const invalid of [
    { repo: "../example" },
    { key: "short" },
    { size: 139000000 },
    { size: -1 },
    { head: "main" },
    { digest: "123" },
    { offer: "?bad" },
  ])
    assert.throws(() => parseInvite(invitePath({ ...expected, ...invalid })));
  assert.throws(() => parseInvite(link + "/more"));
});
test("publisher continuity rejects replaced identities, forged tips, rollbacks and divergent history", async () => {
  const data = {
    repo: "a/example",
    branch: "p2p/🌲",
    head: "2".repeat(40),
    digest: "a".repeat(64),
    size: 1066,
  };
  const { origin, privateKey } = await signBranch(data);
  assert.equal(privateKey.extractable, false);
  assert.deepEqual(await verify(parseInvite(invitePath(origin))), origin);
  for (const change of [
    { repo: "a/b" },
    { branch: "main" },
    { head: "3".repeat(40) },
    { seq: 3 },
    { digest: "b".repeat(64) },
    { size: 200 },
    { key: "d".repeat(48) },
  ])
    await assert.rejects(verify({ ...origin, ...change }), /signature/);
  const impostor = await signBranch(data);
  assert.throws(() => compatible(origin, impostor.origin), /identity/);
  await assert.rejects(signBranch(data, origin), /publisher/);
  const { origin: next } = await signBranch({ ...data, head: "4".repeat(40) }, origin, privateKey);
  assert.throws(() => compatible(next, origin), /older/);
  const conflict = await signBranch({ ...data, head: "5".repeat(40) }, origin, privateKey);
  assert.throws(() => compatible(next, conflict.origin), /Conflicting/);
  assert.throws(() => checkAdvance(origin, next, { refs: [], commits: new Map() }), /discard/);
});
test("incremental catch-up after two native repacks preserves exact signed bytes and Git history", async (t) => {
  const { cwd, git } = setup(t);
  git("init", "-q", "-b", "main");
  let copy, first, previous, privateKey;
  for (let i = 1; i <= 3; i++) {
    writeFileSync(join(cwd, "file"), i === 1 ? randomBytes(50000) : "edit " + i);
    git("add", "file");
    git("commit", "-qm", "update " + i);
    git("bundle", "create", "out.bundle", "HEAD", "refs/heads/main");
    const bytes = readFileSync(join(cwd, "out.bundle"));
    const graph = inspectBundle(bytes);
    if (copy) assert.equal(await preservesRecords(copy.bundle, bytes), false);
    const bundle = copy ? await repackUpdate(copy, bytes, graph) : new Blob([bytes]);
    const signed = await signBranch(
      {
        repo: "a/example",
        branch: "main",
        head: graph.head,
        digest: await digest(await bundle.arrayBuffer()),
        size: bundle.size,
      },
      previous,
      privateKey,
    );
    previous = signed.origin;
    privateKey = signed.privateKey;
    copy = {
      ...inspectBundle(new Uint8Array(await bundle.arrayBuffer())),
      project: { defaultBranch: "main" },
      bundle,
    };
    first ??= { bundle, origin: previous };
  }
  const plan = await deltaPlan(first, previous);
  const wire = await missingBytes(copy.bundle, plan.reuse);
  assert.ok(wire.size < 1000);
  const result = await plan.restore(wire);
  const checked = await checkedBundle(result, previous);
  checkAdvance(first.origin, previous, checked.graph);
  assert.deepEqual(checked.bytes, await copy.bundle.arrayBuffer());
  const same = await deltaPlan({ origin: previous, bundle: result }, previous);
  assert.equal((await missingBytes(result, same.reuse)).size, 0);
  await assert.rejects(plan.restore(wire.slice(1)), /length/);
  const corrupt = new Uint8Array(await wire.arrayBuffer());
  corrupt[corrupt.length - 1] ^= 1;
  await assert.rejects(
    checkedBundle(await plan.restore(new Blob([corrupt])), previous),
    /checksum/,
  );
  writeFileSync(join(cwd, "restored.bundle"), new Uint8Array(checked.bytes));
  git("clone", "-q", "restored.bundle", "copy");
  assert.equal(git("-C", "copy", "fsck", "--full"), "");
  assert.equal(git("-C", "copy", "rev-parse", "HEAD"), previous.head);
});
