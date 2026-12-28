import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createBackup, openBackup } from "../src/git/backup.ts";
import { commitEdit } from "../src/git/create.ts";
import {
  authorizeRecovery,
  compatible,
  descriptor,
  generateSigner,
  parseDescriptor,
  signBranch,
  verify,
} from "../src/git/identity.ts";
import { bundleHeader, MAX_REFS, parseRefList, readObject, refList, writeHeader } from "../src/git/pack.ts";
import { checkAdvance, checkedBundle, deltaPlan, describe, readSeed, seedFile } from "../src/git/sync.ts";
import { invitePath, parseInvite } from "../src/git/transfer.ts";
import { branchTarget } from "../src/inbox/messages.ts";
import { change } from "../src/patch.ts";
import { mirrorHref, parseRoute } from "../src/project.ts";
import { findRef, listRefs } from "../src/refs.ts";
import { selectHistory } from "../src/snapshot.ts";

function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), "gitcommons-refs-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const env = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const raw = (args, input) =>
    execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.invalid", ...args], { cwd, env, input });
  const git = (...args) => raw(args).toString().trim();
  const commit = (text) => {
    writeFileSync(join(cwd, "file"), text);
    git("add", ".");
    git("commit", "-qm", text.trim());
    return git("rev-parse", "HEAD");
  };
  const bundle = (...refs) => {
    git("bundle", "create", "-q", "out.bundle", ...(refs.length ? refs : ["HEAD", "--branches", "--tags"]));
    return new Blob([readFileSync(join(cwd, "out.bundle"))]);
  };
  // The list exactly as Git prints it.
  const list = () => raw(["show-ref", "--dereference"]).toString();
  git("init", "-q", "-b", "main");
  return { cwd, raw, git, commit, bundle, list };
}
// Signs what native Git exported, as a revision of the one before it.
async function publish(bundle, previous, changes) {
  const checked = await checkedBundle(bundle, undefined, undefined, "main");
  const current = previous?.origin;
  const data = await describe("a/example", checked, current, changes);
  const signed = await signBranch(data, current, previous?.privateKey);
  return { ...signed, privateKey: previous?.privateKey ?? signed.privateKey, bundle, graph: checked.graph };
}
const advance = (old, next) => checkAdvance(old.origin, next.origin, next.graph, old.graph.refs);

test("a repository with one branch keeps the older format until it gains a name", async (t) => {
  const { git, commit, bundle } = setup(t);
  commit("one\n");
  const one = await publish(bundle());
  assert.equal(one.origin.refs, undefined);
  assert.equal(JSON.parse(descriptor(one.origin))[0], "gitcommons/branch/2");
  assert.equal(JSON.parse(descriptor(one.origin)).length, 10);
  commit("two\n");
  const two = await publish(bundle(), one);
  assert.equal(two.origin.refs, undefined);
  git("tag", "v1.0");
  const three = await publish(bundle(), two);
  assert.equal(JSON.parse(descriptor(three.origin))[0], "gitcommons/repository/1");
  assert.deepEqual([three.origin.seq, three.origin.refs.since, three.origin.refs.records], [3, 1, 1]);
  advance(two, three);
  // The inbox and the recovery certificate depend on what did not change.
  assert.equal(branchTarget(three.origin).id, branchTarget(one.origin).id);

  // The newer format stays, even when only the default branch is left.
  git("tag", "-d", "v1.0");
  const four = await publish(bundle(), three, { deleted: true });
  assert.equal(four.graph.refs.length, 1);
  assert.equal(JSON.parse(descriptor(four.origin))[0], "gitcommons/repository/1");
  advance(three, four);
  const { repo, branch, head, digest, size } = four.origin;
  const older = { ...three.origin, refs: undefined, seq: 4 };
  const downgrade = await signBranch({ repo, branch, head, digest, size }, older, three.privateKey);
  await verify(downgrade.origin);
  assert.throws(() => compatible(three.origin, downgrade.origin), /drop the repository's other branches/);
  assert.throws(() => compatible(four.origin, downgrade.origin), /drop the repository's other branches/);
});

test("signed branches and tags round trip through seeds, invites, backups and native Git", async (t) => {
  const { cwd, git, raw, commit, bundle, list } = setup(t);
  commit("one\n");
  git("tag", "light");
  git("tag", "-a", "v1.0", "-m", "First release 🌲");
  git("tag", "-a", "nested", "-m", "A tag of a tag", "v1.0");
  git("switch", "-qc", "p2p/🌲");
  commit("on the branch\n");
  git("tag", "-a", "v1.0-rc", "-m", "Sorts between a tag and its commit");
  git("branch", "Zeta");
  git("branch", "rel\u2028next");
  // A signed tag is opaque bytes that no part of the app may rewrite.
  const main = git("rev-parse", "main");
  const armor = "-----BEGIN PGP SIGNATURE-----\n\niQEz//+=\n-----END PGP SIGNATURE-----\n";
  const signed = "object " + main + "\ntype commit\ntag v2.0\ntagger T <t@example.invalid> 1700000000 +0130\n\nSigned  \n" + armor;
  const id = raw(["hash-object", "-t", "tag", "-w", "--stdin"], signed).toString().trim();
  git("update-ref", "refs/tags/v2.0", id);
  git("switch", "-q", "main");

  const one = await publish(bundle());
  assert.equal(one.graph.branch, "main");
  assert.equal(refList(one.graph.refs), list());
  assert.deepEqual(parseRefList(list()), one.graph.refs);
  const bytes = new Uint8Array(await one.bundle.arrayBuffer());
  assert.equal(new TextDecoder().decode(readObject(bytes, one.graph.index, id)), signed);
  assert.equal(one.graph.count, 1);
  assert.equal(one.graph.history.length, 2);
  // History of any name comes from the same list.
  assert.equal(selectHistory(one.graph.history, git("rev-parse", "p2p/🌲"), "").commits.length, 2);
  assert.equal(selectHistory(one.graph.history, main, "").commits.length, 1);

  const seed = await readSeed(seedFile(one));
  assert.deepEqual(seed.origin, one.origin);
  assert.deepEqual(parseInvite(invitePath(one.origin)), { ...one.origin, offer: undefined });
  const signer = await generateSigner();
  const signedAgain = await signBranch(await describe("a/example", await checkedBundle(one.bundle)));
  const backup = await createBackup(
    { origin: signedAgain.origin, bundle: one.bundle }, signedAgain.privateKey, signedAgain.vault, "a long passphrase",
  );
  const opened = await openBackup(backup, "a long passphrase");
  assert.deepEqual(opened.origin, signedAgain.origin);
  await checkedBundle(opened.bundle, opened.origin);

  // A restored key signs the same fields with its certificate.
  const certificate = await authorizeRecovery(one.origin, one.privateKey, signer.publicKey);
  const data = await describe("a/example", await checkedBundle(one.bundle), one.origin);
  const recovered = await signBranch(data, one.origin, signer.privateKey, certificate);
  assert.equal(JSON.parse(descriptor(recovered.origin))[0], "gitcommons/recovered-repository/1");
  assert.deepEqual(parseDescriptor(descriptor(recovered.origin)), recovered.origin);

  // Every copy is an ordinary Git bundle.
  writeFileSync(join(cwd, "copy.bundle"), new Uint8Array(await seed.bundle.arrayBuffer()));
  git("clone", "-q", "--mirror", "copy.bundle", "copy");
  assert.equal(raw(["-C", "copy", "show-ref", "--dereference"]).toString(), list());
  assert.equal(git("-C", "copy", "fsck", "--full", "--strict"), "");
});

test("a changed, hidden or added name does not match the signature", async (t) => {
  const { git, commit, bundle } = setup(t);
  commit("one\n");
  git("tag", "v1.0");
  git("branch", "next");
  const one = await publish(bundle());
  const { origin } = one;
  for (const refs of [
    undefined,
    { ...origin.refs, digest: "a".repeat(64) },
    { ...origin.refs, since: 2 },
    { ...origin.refs, records: 2 },
  ])
    await assert.rejects(verify({ ...origin, refs }), /signature|Invalid signed branch/);
  // Even a valid signature cannot cover names that differ from the bundle.
  async function resign(head, refs) {
    const pack = one.bundle.slice(bundleHeader(new Uint8Array(await one.bundle.arrayBuffer())).offset);
    const altered = new Blob([writeHeader(head, refs), pack]);
    const { hash } = await checkedBundle(altered, undefined, undefined, "main");
    const { repo, branch, seq } = origin;
    const data = { repo, branch, head: origin.head, digest: hash, size: altered.size };
    const list = { digest: origin.refs.digest };
    const next = await signBranch({ ...data, refs: list }, { ...origin, seq }, one.privateKey);
    return checkedBundle(altered, next.origin);
  }
  const refs = one.graph.refs;
  await assert.rejects(resign(origin.head, refs.filter((r) => r.name !== "refs/tags/v1.0")), /do not match/);
  await assert.rejects(resign(origin.head, [...refs, { name: "refs/tags/v2", id: origin.head }]), /do not match/);
  // One signed branch cannot carry other names along.
  const { repo, branch, head, digest, size } = origin;
  const plain = await signBranch({ repo, branch, head, digest, size });
  await assert.rejects(checkedBundle(one.bundle, plain.origin), /do not match/);
  // Another format is refused with a reason, and nonsense is not mistaken for one.
  const newer = JSON.parse(descriptor(origin)).with(0, "gitcommons/repository/2");
  assert.throws(() => parseDescriptor(JSON.stringify(newer)), /Update GitCommons/);
  assert.throws(() => parseDescriptor(JSON.stringify(["something", ...newer.slice(1)])), /Expected a signed/);
  assert.throws(() => parseDescriptor(descriptor({ ...origin, refs: { ...origin.refs, since: 9 } })), /Invalid/);
});

test("updates may add, advance and delete names but not rewrite, move or drop them", async (t) => {
  const { git, commit, bundle } = setup(t);
  commit("one\n");
  git("tag", "-a", "v1.0", "-m", "v1.0");
  git("switch", "-qc", "next");
  const published = commit("on next\n");
  git("switch", "-q", "main");
  const one = await publish(bundle());

  // The default branch moves on, next moves on, and a tag is new.
  commit("two\n");
  git("switch", "-q", "next");
  commit("more on next\n");
  git("tag", "v1.1");
  git("switch", "-q", "main");
  const two = await publish(bundle(), one);
  advance(one, two);

  git("tag", "-f", "v1.0");
  const moved = await publish(bundle(), two);
  assert.throws(() => advance(two, moved), /tag v1\.0 cannot be moved/);
  git("tag", "-d", "v1.0");
  const dropped = await publish(bundle(), two);
  assert.throws(() => advance(two, dropped), /drop refs\/tags\/v1\.0 without a signed deletion/);

  // A signed deletion explains the same content, and any later use of the name.
  const deleted = await publish(bundle(), two, { deleted: true, rebuilt: true });
  assert.deepEqual([deleted.origin.refs.since, deleted.origin.refs.records], [3, 3]);
  advance(two, deleted);
  advance(one, deleted);
  git("tag", "v1.0");
  const reused = await publish(bundle(), deleted);
  assert.equal(reused.origin.refs.since, 3);
  advance(deleted, reused);
  advance(two, reused);
  // From here on the reused name is as fixed as any other.
  git("tag", "-d", "v1.0");
  const again = await publish(bundle(), reused);
  assert.throws(() => advance(reused, again), /without a signed deletion/);
  // The numbers cannot go back, or appear in the middle of what a reader has.
  assert.throws(
    () => compatible(reused.origin, { ...reused.origin, seq: 9, refs: { ...reused.origin.refs, since: 1 } }),
    /Conflicting/,
  );
  assert.throws(
    () => compatible(reused.origin, { ...reused.origin, seq: 9, refs: { ...reused.origin.refs, records: 4 } }),
    /Conflicting/,
  );

  git("tag", "v1.0");
  git("branch", "-f", "next", published + "^");
  const rewound = await publish(bundle(), reused);
  assert.throws(() => advance(reused, rewound), /discard the saved history of next/);
  // Not even a deletion lets the default branch lose commits.
  git("reset", "-q", "--hard", "HEAD~1");
  const rewritten = await publish(bundle(), reused, { deleted: true, rebuilt: true });
  assert.throws(() => advance(reused, rewritten), /discard the saved branch history/);
});

test("an update reuses saved records unless a deletion removed some", async (t) => {
  const { git, commit, bundle } = setup(t);
  commit("one\n");
  git("tag", "v1.0");
  const one = await publish(bundle());
  const grown = { ...one.origin, seq: 2, size: one.origin.size + 100 };
  assert.ok((await deltaPlan(one, grown)).reuse > 0);
  const rebuilt = { ...grown, refs: { ...grown.refs, since: 2, records: 2 } };
  const plan = await deltaPlan(one, rebuilt);
  assert.equal(plan.reuse, 0);
  assert.equal(await plan.restore(one.bundle), one.bundle);
});

test("a browser edit moves only the default branch", async (t) => {
  const { cwd, git, commit, bundle } = setup(t);
  commit("one\n");
  git("tag", "-a", "v1.0", "-m", "v1.0");
  git("branch", "next");
  const { graph, ...one } = await publish(bundle());
  const project = { defaultBranch: "main", head: graph.latest, refs: graph.refs };
  const edit = change(
    { repo: "a/example", sha: graph.head, path: "file", oid: git("rev-parse", "HEAD:file") },
    "one\n",
    "two\n",
    "Edit",
  );
  const edited = await commitEdit({ ...graph, bundle: one.bundle, project }, edit, "Bob");
  const next = await publish(edited, one);
  checkAdvance(one.origin, next.origin, next.graph, graph.refs);
  const names = (refs) => refs.filter((ref) => ref.name !== "refs/heads/main");
  assert.deepEqual(names(next.graph.refs), names(graph.refs));
  writeFileSync(join(cwd, "edited.bundle"), new Uint8Array(await edited.arrayBuffer()));
  git("clone", "-q", "edited.bundle", "copy");
  assert.equal(git("-C", "copy", "tag"), "v1.0");
  assert.equal(git("-C", "copy", "fsck", "--full"), "");
});

test("bundles list a limited number of valid names that lead to commits", async (t) => {
  const { git, raw, commit, bundle } = setup(t);
  const id = commit("one\n");
  const ref = (name) => ({ name, id });
  const parse = (refs, branch) => bundleHeader(new TextEncoder().encode(writeHeader(id, refs.map(ref))), branch);
  const many = Array.from({ length: MAX_REFS - 1 }, (_, i) => "refs/tags/v" + i);
  assert.equal(parse(["refs/heads/main", ...many]).refs.length, MAX_REFS);
  assert.throws(() => parse(["refs/heads/main", "refs/heads/next", ...many]), /up to 2,000/);
  const long = Array.from({ length: 1900 }, (_, i) => "refs/tags/" + "x".repeat(200) + i);
  assert.throws(() => parse(["refs/heads/main", ...long]), /too many branches and tags/);
  parse(["refs/heads/" + "é".repeat(512), "refs/tags/" + "x".repeat(1024)]);
  assert.throws(() => parse(["refs/heads/main", "refs/tags/x" + "é".repeat(512)]), /up to 1,024 bytes/);
  for (const names of [
    ["refs/heads/main", "refs/heads/main"],
    ["refs/heads/main", "refs/heads/main/x"],
    ["refs/heads/main", "refs/tags/-v1"],
    ["refs/heads/main", "refs/tags/v1.lock"],
    ["refs/heads/main", "refs/tags/a..b"],
    ["refs/heads/main", "refs/tags/v1^{}"],
    ["refs/heads/main", "refs/notes/commits"],
    ["refs/tags/v1"],
  ])
    assert.throws(() => parse(names), Error, names.join(" "));
  // HEAD does not say which of several branches it means.
  assert.equal(parse(["refs/heads/a", "refs/heads/main"]).branch, "main");
  assert.equal(parse(["refs/heads/a", "refs/heads/main"], "a").branch, "a");
  assert.throws(() => parse(["refs/heads/main"], "next"), /does not contain the next branch/);

  git("tag", "files", "HEAD^{tree}");
  await assert.rejects(checkedBundle(bundle()), /files does not lead to a commit/);
  git("tag", "-d", "files");
  let object = id;
  for (let depth = 0; depth < 9; depth++) {
    const type = depth ? "tag" : "commit";
    object = raw(["mktag"], "object " + object + "\ntype " + type + "\ntag x\ntagger T <t@example.invalid> 1700000000 +0000\n\nx\n").toString().trim();
  }
  git("update-ref", "refs/tags/deep", object);
  await assert.rejects(checkedBundle(bundle()), /Invalid Git tag/);
  // An object that no name reaches is refused, as for one branch.
  git("tag", "-d", "deep");
  git("switch", "-qc", "next");
  commit("two\n");
  const both = bundle();
  const header = bundleHeader(new Uint8Array(await both.arrayBuffer()));
  const hidden = new Blob([
    writeHeader(id, [ref("refs/heads/main")]),
    both.slice(header.offset),
  ]);
  await assert.rejects(checkedBundle(hidden), /objects outside its branches and tags/);
});

test("files signed by a released version still open and continue in the same format", async () => {
  const fixture = JSON.parse(
    readFileSync(new URL("./fixtures/single-branch.json", import.meta.url), "utf8"),
  );
  const blob = (text) => new Blob([Buffer.from(text, "base64")]);
  const seed = await readSeed(blob(fixture.seed));
  const { graph } = await checkedBundle(seed.bundle, seed.origin);
  assert.equal(new TextDecoder().decode(new Uint8Array(await seedFile(seed).arrayBuffer())),
    new TextDecoder().decode(Buffer.from(fixture.seed, "base64")));
  assert.deepEqual(parseInvite(fixture.invite), { ...seed.origin, offer: undefined });
  assert.equal(invitePath(seed.origin), fixture.invite);
  const backup = await openBackup(blob(fixture.backup), fixture.password);
  assert.deepEqual(backup.origin, seed.origin);

  const project = { defaultBranch: graph.branch, head: graph.latest };
  const edit = change(
    { repo: seed.origin.repo, sha: graph.head, path: "README.md", oid: graph.index.keys().next().value },
    "# Orchard\n\nSaved by an older GitCommons.\n",
    "# Orchard\n\nEdited since.\n",
    "Edit",
  );
  const bundle = await commitEdit({ ...graph, bundle: seed.bundle, project }, edit, "Orla");
  const checked = await checkedBundle(bundle);
  const data = await describe(seed.origin.repo, checked, seed.origin);
  const { origin } = await signBranch(data, seed.origin, backup.owner.privateKey);
  assert.equal(origin.publicKey, seed.origin.publicKey);
  assert.deepEqual([JSON.parse(descriptor(origin))[0], origin.seq], ["gitcommons/branch/2", 2]);
  checkAdvance(seed.origin, origin, checked.graph);
});

test("addresses name a branch or tag, whatever characters it contains", () => {
  const repo = "bitsocialnet/gitcommons";
  for (const rev of ["branch:p2p/next", "tag:v1.0", "tag:rel#1 🌲", "branch:100%/x", "tag:HEAD"])
    for (const tab of ["files", "history"])
      for (const path of ["", "docs/a b#1.md"])
        assert.deepEqual(parseRoute(mirrorHref(repo, tab, rev, path)), { repo, tab, rev, path });
  assert.equal(
    mirrorHref(repo, "files", "branch:p2p/next", "README.md"),
    "#/bitsocialnet/gitcommons/files/branch:p2p%2Fnext/README.md",
  );
  for (const rev of ["main", "tag:", "remote:x", "%E0%A4%A"])
    assert.equal(parseRoute("#/" + repo + "/files/" + rev), null, rev);
});

test("the switcher lists the default branch first and the newest version first", () => {
  const id = "a".repeat(40);
  const names = ["heads/alpha", "heads/main", "tags/v1.10", "tags/v1.9", "tags/v1.9.1", "tags/main"];
  const refs = names.map((name) => ({ name: "refs/" + name, id, commit: id }));
  const project = { refs, defaultBranch: "main", head: { sha: id } };
  const { branches, tags } = listRefs(project);
  assert.deepEqual(branches.map((ref) => ref.rev), ["branch:main", "branch:alpha"]);
  assert.deepEqual(tags.map((ref) => ref.label), ["v1.10", "v1.9.1", "v1.9", "main"]);
  assert.equal(findRef(project, "tag:main").tag, true);
  assert.equal(findRef(project, "tag:v2"), undefined);
  // Older copies and public snapshots have one branch.
  const older = { ...project, refs: undefined };
  assert.deepEqual(listRefs(older).branches.map((ref) => ref.rev), ["branch:main"]);
  assert.equal(findRef(older, "tag:v1.9"), undefined);
});
