import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { isRepo } from "../project.ts";
import { check, MAX_BUNDLE } from "./pack.ts";

// A pre-backup, non-exportable root can authorize a signing key for one
// repository. Only a root can issue a certificate. There is no delegation chain.
export type Certificate = { signer: string; authorization: string };
export type Origin = {
  repo: string;
  branch: string;
  publicKey: string;
  key: string;
  seq: number;
  head: string;
  digest: string;
  size: number;
  signature: string;
  certificate?: Certificate;
};
const encoder = new TextEncoder();
const hex = (s: unknown, length: number) =>
  typeof s === "string" && s.length === length && /^[0-9a-f]+$/.test(s);
function fields(o: Origin) {
  const proof = o.certificate;
  return [
    proof ? "gitcommons/recovered-branch/1" : "gitcommons/branch/2",
    o.repo,
    o.branch,
    o.publicKey,
    o.key,
    o.seq,
    o.head,
    o.digest,
    o.size,
    ...(proof ? [proof.signer, proof.authorization] : []),
  ];
}
export function descriptor(o: Origin) {
  return JSON.stringify([...fields(o), o.signature]);
}
export function parseDescriptor(text: string): Origin {
  check(text.length <= 8192, "Invalid signed branch.");
  const data = JSON.parse(text);
  check(
    Array.isArray(data) &&
      ((data.length === 10 && data[0] === "gitcommons/branch/2") ||
        (data.length === 12 && data[0] === "gitcommons/recovered-branch/1")),
    "Expected a signed GitCommons branch.",
  );
  const signature = data.at(-1);
  const [, repo, branch, publicKey, key, seq, head, digest, size, signer, authorization] = data;
  check(
    typeof repo === "string" &&
      isRepo(repo) &&
      repo === repo.toLowerCase() &&
      typeof branch === "string" &&
      branch.length > 0 &&
      encoder.encode(branch).length <= 1024 &&
      !/[\x00-\x1f\x7f]/.test(branch) &&
      hex(publicKey, 64) &&
      hex(key, 48) &&
      Number.isSafeInteger(seq) &&
      seq >= 1 &&
      hex(head, 40) &&
      hex(digest, 64) &&
      Number.isSafeInteger(size) &&
      size > 0 &&
      size <= MAX_BUNDLE &&
      hex(signature, 128) &&
      (data.length === 10 || (hex(signer, 64) && hex(authorization, 128))),
    "Invalid signed branch.",
  );
  const value: Origin = { repo, branch, publicKey, key, seq, head, digest, size, signature };
  if (data.length === 12) value.certificate = { signer, authorization };
  return value;
}
const encode = (values: unknown[]) => encoder.encode(JSON.stringify(values));
const authorization = (o: Origin, signer: string) =>
  encode(["gitcommons/authorize-recovery/1", o.repo, o.branch, o.publicKey, o.key, signer]);
export const sign = async (key: CryptoKey, payload: Uint8Array<ArrayBuffer>) =>
  bytesToHex(new Uint8Array(await crypto.subtle.sign("Ed25519", key, payload)));
export async function checkSignature(
  publicKey: string,
  signature: string,
  payload: Uint8Array<ArrayBuffer>,
) {
  const key = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(hexToBytes(publicKey)),
    "Ed25519",
    false,
    ["verify"],
  );
  check(
    await crypto.subtle.verify("Ed25519", key, new Uint8Array(hexToBytes(signature)), payload),
    "Invalid repository signature.",
  );
}
export async function authority(origin: Origin, certificate?: Certificate) {
  if (!certificate) return origin.publicKey;
  const { signer, authorization: signature } = certificate;
  check(hex(signer, 64) && hex(signature, 128), "Invalid signing certificate.");
  await checkSignature(origin.publicKey, signature, authorization(origin, signer));
  return signer;
}
export async function verify(origin: Origin) {
  const value = parseDescriptor(descriptor(origin));
  await checkSignature(
    await authority(value, value.certificate),
    value.signature,
    encode(fields(value)),
  );
  return value;
}
export async function authorizeRecovery(
  origin: Origin,
  owner: CryptoKey,
  signer: string,
): Promise<Certificate> {
  return { signer, authorization: await sign(owner, authorization(origin, signer)) };
}
export async function checkOwner(origin: Origin, owner: CryptoKey, certificate?: Certificate) {
  const payload = encode([
    "gitcommons/check-owner/1",
    origin.publicKey,
    origin.repo,
    origin.branch,
    origin.key,
    origin.seq,
  ]);
  await checkSignature(await authority(origin, certificate), await sign(owner, payload), payload);
}
export function compatible(current: Origin, next: Origin) {
  check(
    current.publicKey === next.publicKey &&
      current.repo === next.repo &&
      current.branch === next.branch &&
      current.key === next.key,
    "Repository identity mismatch. The saved publisher is unchanged.",
  );
  check(next.seq >= current.seq, "Rejected an older signed revision.");
  check(
    next.seq !== current.seq || descriptor(next) === descriptor(current),
    "Conflicting signed revision.",
  );
}
// A discovery link is a lower bound. A saved, newer signed revision of
// the same publisher takes precedence. A direct offer names exact bytes.
export function checkInvite(saved: Origin, invite: Origin & { offer?: string }) {
  if (!invite.offer && saved.seq > invite.seq) compatible(invite, saved);
  else compatible(saved, invite);
}

// Never store an extractable signing key or plaintext PKCS#8 in IndexedDB.
// Keep the device wrapper separate from all public replication records.
export type Vault = {
  wrapper: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  wrapped: ArrayBuffer;
  certificate?: Certificate;
};
export type Owner = { privateKey: CryptoKey; vault: Vault };
export async function localOwner(key: CryptoKey, certificate?: Certificate): Promise<Owner> {
  const wrapper = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
    "wrapKey",
    "unwrapKey",
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const wrapped = await crypto.subtle.wrapKey("pkcs8", key, wrapper, { name: "AES-GCM", iv });
  const vault = { wrapper, iv, wrapped, certificate };
  const privateKey = await unwrap(vault, false);
  return { privateKey, vault };
}
export function unwrap(vault: Vault, extractable: boolean) {
  return crypto.subtle.unwrapKey(
    "pkcs8",
    vault.wrapped,
    vault.wrapper,
    { name: "AES-GCM", iv: vault.iv },
    "Ed25519",
    extractable,
    ["sign"],
  );
}
export async function generateSigner(extractable = true) {
  const pair = (await crypto.subtle.generateKey("Ed25519", extractable, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicKey = bytesToHex(
    new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
  );
  return { publicKey, privateKey: pair.privateKey };
}
export async function signBranch(
  data: Pick<Origin, "repo" | "branch" | "head" | "digest" | "size">,
  current?: Origin,
  privateKey?: CryptoKey,
  certificate?: Certificate,
) {
  let publicKey, key, vault: Vault | undefined;
  if (current) {
    check(privateKey, "Only the publisher can sign updates. Save a fork instead.");
    publicKey = current.publicKey;
    key = current.key;
  } else {
    const pair = await generateSigner();
    ({ privateKey, vault } = await localOwner(pair.privateKey));
    publicKey = pair.publicKey;
    key = bytesToHex(crypto.getRandomValues(new Uint8Array(24)));
  }
  const unsigned = {
    ...data,
    publicKey,
    key,
    seq: (current?.seq ?? 0) + 1,
    signature: "",
    certificate,
  };
  const signature = await sign(privateKey, encode(fields(unsigned)));
  const origin = await verify({ ...unsigned, signature });
  if (current) compatible(current, origin);
  return { origin, privateKey, vault };
}
export async function digest(bytes: BufferSource) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}
