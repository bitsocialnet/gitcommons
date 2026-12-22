import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { maintainerKeys } from "../scripts/pilots.js";
import { change, compareText, numberedDiff } from "../src/patch.ts";
import { checkedBundle } from "../src/git/sync.ts";
import { commitEdit } from "../src/git/create.ts";
import { authorizeRecovery, generateSigner, signBranch } from "../src/git/identity.ts";
import {
  branchTarget,
  decide,
  publicTarget,
  readMessage,
  submit,
  MAX_MESSAGE,
} from "../src/inbox/messages.ts";
import { catalog, parseRoute, replicas } from "../src/project.ts";
import { forProject, reviewHref } from "../src/inbox/target.ts";
import { threads, status, unread } from "../src/inbox/threads.ts";
import { capacity, checkCapacity, MAX_MESSAGES, row } from "../src/inbox/messages.ts";

const repo = "bitsocialnet/seedit";
const root = "a".repeat(40);

test("the site and inbox seeder accept only public project key mappings", () => {
  const key = "b".repeat(64);
  const config = { [repo]: key };
  assert.deepEqual(maintainerKeys(JSON.stringify(config)), config);
  assert.deepEqual(maintainerKeys(""), {});
  for (const invalid of [
    "{",
    "null",
    "[]",
    "true",
    { [repo]: "" },
    { [repo]: key + "0" },
    { "my/fork": key },
  ]) {
    const value = typeof invalid === "string" ? invalid : JSON.stringify(invalid);
    assert.throws(() => maintainerKeys(value), /GITCOMMONS_MAINTAINERS/);
  }
});

test("numbered diffs keep Git line offsets, blank context and EOF markers", () => {
  const text = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\n";
  const result = numberedDiff(
    compareText("test.txt", "x\n" + text + "old", "y\nz\n" + text + "new"),
  );
  assert.equal(result.lines.filter((line) => line.kind === "hunk").length, 2);
  assert.equal(result.lines.filter((line) => line.kind === "marker").length, 2);
  assert.equal(result.lines.find((line) => line.text === "-old").left, 14);
  assert.equal(result.lines.find((line) => line.text === "+new").right, 15);
  assert.equal(result.added, 3);
  assert.equal(result.removed, 2);
  const blank = numberedDiff(compareText("readme", "x\n\n", "--- y\n\n"));
  assert.equal(blank.added, 1);
  assert.deepEqual(blank.lines.at(-1), { text: " ", kind: "context", left: 2, right: 2 });
});
const edit = change(
  { repo, sha: root, path: "text.md", oid: "b".repeat(40) },
  "First\n",
  "Second\n",
  "Second draft",
);
async function publisher(head = root) {
  return signBranch({ repo, branch: "main", head, size: 300, digest: "f".repeat(64) });
}
test("patches keep a stable project identity and a deterministic ID across retries", async () => {
  const { origin, privateKey } = await publisher();
  const another = await publisher();
  const target = branchTarget(origin);
  const { origin: next } = await signBranch(
    { ...origin, head: "c".repeat(40) },
    origin,
    privateKey,
  );
  assert.equal(target.id, branchTarget(next).id);
  assert.notEqual(target.id, branchTarget(another.origin).id);
  assert.notEqual(target.id, publicTarget(repo, "main").id);
  const device = await generateSigner(false);
  assert.equal(device.privateKey.extractable, false);
  const patch = await submit(target, device, edit, "Ada");
  assert.deepEqual(await submit(branchTarget(next), device, edit, "Ada"), patch);
  assert.notEqual((await submit(target, await generateSigner(false), edit, "Ada")).id, patch.id);
  const text = JSON.stringify(patch);
  assert.equal(text.includes(origin.key), false);
  assert.deepEqual(await readMessage(target, text), patch);
  await assert.rejects(readMessage(branchTarget(another.origin), text), /identity/);
  await assert.rejects(readMessage(target, "a".repeat(MAX_MESSAGE + 1)), /96 KiB/);
  await assert.rejects(submit(target, device, edit, "Ada\nAuthor"));
  for (const update of [
    { name: "Grace" },
    { edit: { ...edit, path: "../other" } },
    { edit: { ...edit, insert: "new" } },
    { edit: { ...edit, repo: "else/where" } },
    { id: "0".repeat(64) },
    { signature: "1".repeat(128) },
  ]) {
    await assert.rejects(readMessage(target, JSON.stringify({ ...patch, ...update })));
  }
});

test("only the pinned publisher can sign a decision, including after authorized recovery", async () => {
  const { origin, privateKey } = await publisher();
  const target = branchTarget(origin);
  const id = "a".repeat(64);
  const other = await publisher();
  await assert.rejects(
    async () => decide(target, other.origin, other.privateKey, id, "No"),
    /maintainer/,
  );
  await assert.rejects(decide(target, origin, other.privateKey, id, "No"), /signature/);
  await assert.rejects(decide(target, origin, privateKey, id, "  "), /decision/);
  const decision = await decide(target, origin, privateKey, id, "Please fix spelling.");
  assert.equal(decision.kind, "changes");
  const recovery = await generateSigner();
  const cert = await authorizeRecovery(origin, privateKey, recovery.publicKey);
  const accepted = await decide(target, origin, recovery.privateKey, id, "Thanks!", root, cert);
  assert.equal(accepted.kind, "accept");
  assert.equal(accepted.commit, root);
  assert.deepEqual(await readMessage(target, JSON.stringify(accepted)), accepted);
  for (const update of [
    { patch: "b".repeat(64) },
    { kind: "changes" },
    { commit: "c".repeat(40) },
    { destination: "foo/bar" },
    { note: "other" },
    { signer: other.origin.publicKey },
    { certificate: undefined },
  ])
    await assert.rejects(readMessage(target, JSON.stringify({ ...accepted, ...update })));
});

test("a recreated mirror uses the public inbox while a local publisher has a separate one", async (t) => {
  const { origin } = await publisher();
  const other = await publisher();
  t.after(() => {
    delete catalog[repo];
    replicas.delete(repo);
  });
  catalog[repo] = origin;
  const initial = forProject(repo);
  assert.equal(initial.maintainer, undefined);
  catalog[repo] = other.origin;
  assert.deepEqual(forProject(repo), initial);
  const id = "d".repeat(64);
  assert.deepEqual(parseRoute(reviewHref(repo, id)), { repo, tab: "patches", review: id });
  assert.equal(parseRoute(reviewHref(repo, "../x")), null);
  assert.equal(parseRoute(reviewHref(repo, id.slice(1))), null);
  replicas.set(repo, { replica: origin });
  assert.notEqual(forProject(repo).id, initial.id);
  assert.equal(forProject(repo).maintainer, origin.publicKey);
  const bound = publicTarget(repo, "main", origin.publicKey);
  await assert.rejects(
    async () => decide(bound, other.origin, other.privateKey, id, "Changes"),
    /maintainer/,
  );
});

test("a personal fork receipt cannot turn into an acceptance after public enrollment", async () => {
  const author = await generateSigner(false);
  const { origin, privateKey } = await publisher();
  const unbound = publicTarget(repo, "main");
  const bound = publicTarget(repo, "main", origin.publicKey);
  const patch = await submit(unbound, author, edit, "Writer");
  const applied = await decide(unbound, origin, privateKey, patch.id, "Testing", root);
  const accepted = await decide(bound, origin, privateKey, patch.id, "Ready", root);
  assert.equal(applied.kind, "apply");
  assert.notEqual(accepted.id, applied.id);
  await assert.rejects(readMessage(unbound, JSON.stringify(accepted)), /Unknown maintainer/);
  await assert.rejects(readMessage(bound, JSON.stringify({ ...applied, kind: "accept" })));
  const rows = [row(patch, true), row(applied, false)];
  for (const target of [unbound, bound]) {
    const [thread] = threads(target, rows);
    assert.equal(status(thread), "Open");
    assert.equal(thread.applications[0].message.id, applied.id);
    assert.equal(unread(thread, author.publicKey), applied.id);
  }
  assert.equal(capacity.patch + capacity.review + capacity.apply, MAX_MESSAGES);
  assert.throws(() => checkCapacity(patch, capacity.patch));
  assert.throws(() => checkCapacity(applied, capacity.apply));
  assert.doesNotThrow(() => checkCapacity(accepted, capacity.patch - 1));
});

test("only the original signing key can link a revision to a change request", async () => {
  const author = await generateSigner(false);
  const { origin, privateKey } = await publisher();
  const target = branchTarget(origin);
  const patch = await submit(target, author, edit, "Writer");
  const changes = await decide(target, origin, privateKey, patch.id, "Please revise.");
  const another = await submit(target, await generateSigner(false), edit, "Writer", patch.id);
  const revision = await submit(target, author, { ...edit, title: "Revised" }, "Writer", patch.id);
  const initial = [row(patch, true), row(changes, false), row(another, false)];
  const [first, second] = threads(target, initial);
  assert.equal(status(first), "Changes requested");
  assert.equal(unread(first, author.publicKey), changes.id);
  assert.equal(second.previous, undefined);
  const [old, current] = threads(target, [
    row(patch, true),
    row(revision, true),
    { ...row(changes, false), opened: true },
  ]);
  assert.equal(old.revision.id, revision.id);
  assert.equal(current.previous.id, patch.id);
  assert.equal(unread(old, author.publicKey), undefined);
});

test("acceptance uses the exact reviewed bytes and preserves unrelated commits and Git authorship", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "gc-review-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=Owner", "-c", "user.email=test@example.com", ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    }).trim();
  git("init", "--template=", "-q", "-b", "main");
  const file = join(dir, "text.md");
  const original = "Hello\n";
  writeFileSync(file, original);
  git("add", "text.md");
  git("commit", "-qm", "Original");
  const sha = git("rev-parse", "HEAD");
  const data = change(
    { repo, sha, path: "text.md", oid: git("rev-parse", "HEAD:text.md") },
    original,
    "Bonjour\n",
    "Translate the greeting",
  );
  const target = publicTarget(repo, "main");
  const patch = await submit(target, await generateSigner(false), data, "Ada");
  async function copy() {
    const path = join(dir, git("rev-parse", "HEAD") + ".bundle");
    git("bundle", "create", path, "HEAD", "refs/heads/main");
    const bundle = new Blob([readFileSync(path)]);
    const { graph } = await checkedBundle(bundle);
    return { ...graph, bundle, project: { head: { sha: graph.head }, defaultBranch: "main" } };
  }
  writeFileSync(join(dir, "other"), "Preserve\n");
  git("add", "other");
  git("commit", "-qm", "Unrelated");
  const base = await copy();
  const bundle = await commitEdit(base, patch.edit, "Bob", patch);
  const { graph } = await checkedBundle(bundle);
  assert.equal(graph.history[0].parents[0], base.head);
  assert.equal(graph.history[0].author, "Ada");
  writeFileSync(join(dir, "updated.bundle"), new Uint8Array(await bundle.arrayBuffer()));
  git("clone", "-q", "--template=", "updated.bundle", "updated");
  assert.equal(git("-C", "updated", "fsck", "--full"), "");
  assert.equal(git("-C", "updated", "show", "HEAD:other"), "Preserve");
  assert.equal(git("-C", "updated", "show", "HEAD:text.md"), "Bonjour");
  assert.equal(git("-C", "updated", "show", "-s", "--format=%cn"), "Bob");
  assert.equal(git("-C", "updated", "show", "-s", "--format=%b"), "GitCommons-Patch: " + patch.id);
  await assert.rejects(commitEdit(base, { ...data, sha: "0".repeat(40) }, "Bob", patch), /outside/);
  chmodSync(file, 0o755);
  git("update-index", "--chmod=+x", "text.md");
  git("commit", "-qm", "File mode");
  await assert.rejects(commitEdit(await copy(), data, "Bob", patch), /permissions/);
  writeFileSync(file, "Changed\n");
  git("commit", "-qam", "Same file changed");
  await assert.rejects(commitEdit(await copy(), data, "Bob", patch), /File has changed/);
});
