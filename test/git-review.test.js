import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { bundleHeader } from "../src/git/pack.ts";
import { inspectBundle } from "../src/git/graph.ts";
import { repackUpdate } from "../src/git/create.ts";
import { checkedBundle, preservesRecords } from "../src/git/sync.ts";

function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), "gitcommons-review-"));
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
const header = (ref) =>
  new TextEncoder().encode("# v2 git bundle\n" + "a".repeat(40) + " " + ref + "\n\n");

test("branch names may contain non-ASCII whitespace but not ASCII spaces or controls", () => {
  assert.equal(bundleHeader(header("refs/heads/rel\u00a0next")).branch, "rel\u00a0next");
  assert.equal(bundleHeader(header("refs/heads/p2p/\u3000\u2028x")).branch, "p2p/\u3000\u2028x");
  for (const name of ["rel next", "rel\tnext", "a\x7fb", "a~1"])
    assert.throws(() => bundleHeader(header("refs/heads/" + name)), /branches and tags|branch or tag name/);
});

test("a shared subtree cannot hide tree nesting beyond the limit", (t) => {
  const chain = (name, n) => Array(n).fill(name).join("/");
  // "a/<d x 100>" and "b/<e x n>/<d x 100>" share the tree of the d chain.
  // The walk meets it first two levels down, then again n + 2 levels down.
  function bundle(n) {
    const { git, cwd } = setup(t);
    git("init", "-q", "-b", "main");
    for (const dir of [join("a", chain("d", 100)), join("b", chain("e", n), chain("d", 100))]) {
      mkdirSync(join(cwd, dir), { recursive: true });
      writeFileSync(join(cwd, dir, "f"), "same\n");
    }
    git("add", ".");
    git("commit", "-qm", "deep");
    git("bundle", "create", "deep.bundle", "HEAD", "refs/heads/main");
    return readFileSync(join(cwd, "deep.bundle"));
  }
  assert.throws(() => inspectBundle(bundle(100)), /nesting/);
  assert.equal(inspectBundle(bundle(20)).history.length, 1);
});

test("repacking a native update keeps new objects as deltas", async (t) => {
  const { git, cwd } = setup(t);
  git("init", "-q", "-b", "main");
  const data = randomBytes(2 * 1024 * 1024);
  const revise = (i) => {
    data[i * 4096] ^= 0xff;
    writeFileSync(join(cwd, "data.bin"), data);
    git("add", "data.bin");
    git("commit", "-qm", "revision " + i);
  };
  revise(0);
  git("bundle", "create", "old.bundle", "HEAD", "refs/heads/main");
  const old = readFileSync(join(cwd, "old.bundle"));
  const copy = {
    ...inspectBundle(old),
    project: { defaultBranch: "main" },
    bundle: new Blob([old]),
  };
  for (let i = 1; i <= 6; i++) revise(i);
  git("repack", "-adfq");
  git("bundle", "create", "new.bundle", "HEAD", "refs/heads/main");
  const native = readFileSync(join(cwd, "new.bundle"));
  assert.equal(await preservesRecords(copy.bundle, native), false);
  const graph = inspectBundle(native);
  const bundle = await repackUpdate(copy, native, graph);
  // Six full 2 MiB blobs would add 12 MiB. Native deltas need about one.
  assert.ok(bundle.size < old.length + native.length, "repack size " + bundle.size);
  const checked = await checkedBundle(bundle);
  assert.equal(checked.graph.head, graph.head);
  assert.equal(checked.graph.index.size, graph.index.size);
  assert.ok([...checked.graph.index.values()].every((entry) => entry.depth <= 50));
  writeFileSync(join(cwd, "repacked.bundle"), new Uint8Array(checked.bytes));
  git("clone", "-q", "repacked.bundle", "copy");
  assert.equal(git("-C", "copy", "fsck", "--full"), "");
  assert.deepEqual(readFileSync(join(cwd, "copy", "data.bin")), data);
});
