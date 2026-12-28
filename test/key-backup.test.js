import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createBackup, openBackup } from "../src/git/backup.ts";
import { createRepository } from "../src/git/create.ts";
import { descriptor, verify, signBranch, checkOwner } from "../src/git/identity.ts";
import { invitePath, parseInvite } from "../src/git/transfer.ts";
import { checkedBundle, seedFile, readSeed } from "../src/git/sync.ts";
import { decide, publicTarget, readMessage } from "../src/inbox/messages.ts";

const password = randomBytes(30).toString("hex");
async function fixture() {
  const bundle = await createRepository("Keep this project local", "Alex");
  const { graph, hash } = await checkedBundle(bundle);
  const data = {
    repo: "alex/notes",
    head: graph.head,
    branch: graph.branch,
    digest: hash,
    size: bundle.size,
  };
  const signed = await signBranch(data);
  return { ...signed, bundle, data };
}
test("an encrypted offline backup retains the exact signer, branch and discovery secret", async () => {
  const s = await fixture();
  assert.equal(s.privateKey.extractable, false);
  assert.equal(s.vault.wrapper.extractable, false);
  const first = await createBackup(s, s.privateKey, s.vault, password);
  const second = await createBackup(s, s.privateKey, s.vault, password);
  const raw = Buffer.from(await first.arrayBuffer());
  assert.notDeepEqual(raw, Buffer.from(await second.arrayBuffer()));
  for (const secret of [
    s.origin.repo,
    s.origin.key,
    s.origin.publicKey,
    password,
    descriptor(s.origin),
    "git bundle",
  ]) {
    assert.equal(raw.includes(secret), false);
  }
  await assert.rejects(openBackup(first, password + "x"), /Incorrect passphrase/);
  await assert.rejects(openBackup(first.slice(0, -1), password), /damaged/);
  raw[raw.length - 1] ^= 1;
  await assert.rejects(openBackup(new Blob([raw]), password), /damaged/);
  await assert.rejects(openBackup(seedFile(s), password), /gckey/);
  await assert.rejects(createBackup(s, s.privateKey, s.vault, "too short"), /12 characters/);
  const { owner, origin, bundle } = await openBackup(first, password);
  assert.equal(owner.privateKey.extractable, false);
  assert.deepEqual(origin, s.origin);
  assert.deepEqual(await bundle.arrayBuffer(), await s.bundle.arrayBuffer());
  const next = await signBranch(s.data, origin, owner.privateKey);
  const original = await signBranch(s.data, origin, s.privateKey);
  assert.deepEqual(next.origin, original.origin);
  const corrupt = new Uint8Array(await s.bundle.arrayBuffer());
  corrupt[0] ^= 1;
  await assert.rejects(
    createBackup({ ...s, bundle: new Blob([corrupt]) }, s.privateKey, s.vault, password),
    /checksum mismatch/,
  );
  const wrong = await fixture();
  await assert.rejects(createBackup(s, s.privateKey, wrong.vault, password), /signature/);
  await assert.rejects(createBackup(s, wrong.privateKey, undefined, password), /signature/);
});
test("a restored maintainer key can review a public project", async () => {
  const s = await fixture();
  const target = publicTarget("bitsocialnet/gitcommons", s.origin.branch, s.origin.publicKey);
  const patch = "a".repeat(64);
  const restore = async (vault) =>
    (await openBackup(await createBackup(s, s.privateKey, vault, password), password)).owner;
  const { privateKey, vault } = await restore(s.vault);
  for (const commit of [s.origin.head, ""]) {
    const review = [patch, "Thanks", commit, vault.certificate];
    const decision = await decide(target, s.origin, privateKey, ...review);
    assert.equal(decision.kind, commit ? "accept" : "changes");
    assert.deepEqual(await readMessage(target, JSON.stringify(decision)), decision);
  }
  // A key from before backups needs a certificate that only holders of the room secret can check.
  const old = await restore(undefined);
  await assert.rejects(
    async () =>
      decide(target, s.origin, old.privateKey, patch, "Thanks", "", old.vault.certificate),
    /browser that created the repository/,
  );
});
test("a non-exportable legacy owner authorizes only its own repository and a verified recovery signer", async () => {
  const s = await fixture();
  const backup = await createBackup(s, s.privateKey, undefined, password);
  const { origin, owner } = await openBackup(backup, password);
  const proof = owner.vault.certificate;
  assert.notEqual(proof.signer, origin.publicKey);
  assert.equal(owner.privateKey.extractable, false);
  await assert.rejects(checkOwner(origin, owner.privateKey), /signature/);
  for (const change of [{ repo: "alex/other" }, { branch: "other" }, { key: "d".repeat(48) }])
    await assert.rejects(
      checkOwner({ ...origin, ...change }, owner.privateKey, proof),
      /signature/,
    );
  const next = await signBranch(s.data, origin, owner.privateKey, proof);
  assert.equal(next.origin.publicKey, origin.publicKey);
  assert.deepEqual(await verify(parseInvite(invitePath(next.origin))), next.origin);
  await assert.rejects(verify({ ...next.origin, certificate: undefined }), /signature/);
  await assert.rejects(
    verify({ ...next.origin, certificate: { ...proof, authorization: "0".repeat(128) } }),
    /signature/,
  );
  const seed = { origin: next.origin, bundle: s.bundle };
  const publicFile = seedFile(seed);
  assert.deepEqual((await readSeed(publicFile)).origin, next.origin);
  await assert.rejects(openBackup(publicFile, password), /gckey/);
  const replacement = await createBackup(seed, owner.privateKey, owner.vault, password + "again");
  const recovered = await openBackup(replacement, password + "again");
  assert.deepEqual(recovered.owner.vault.certificate, proof);
  await checkOwner(next.origin, recovered.owner.privateKey, proof);
});
