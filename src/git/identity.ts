import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { isRepo } from "../project.ts";
import { check, MAX_BUNDLE } from "./pack.ts";

// A pre-backup, non-exportable root can authorize a signing key for one
// repository. Only a root can issue a certificate. There is no delegation chain.
export type Certificate = { signer: string; authorization: string };
// What a repository with more than its default branch signs in addition.
export type RefSet = {
  /** SHA-256 of the list of every branch and tag. */
  digest: string;
  /** No branch or tag has been deleted since this revision. */
  since: number;
  /** The bundle has only grown at its end since this revision. */
  records: number;
};
export type Origin = {
  repo: string;
  /** The default branch. It is part of the repository's identity. */
  branch: string;
  publicKey: string;
  key: string;
  seq: number;
  head: string;
  digest: string;
  size: number;
  signature: string;
  certificate?: Certificate;
  refs?: RefSet;
};
const encoder = new TextEncoder();
const hex = (s: unknown, length: number) =>
  typeof s === "string" && s.length === length && /^[0-9a-f]+$/.test(s);
// The first two sign one branch, so apps that know nothing else keep working
// with repositories that need nothing else. See docs/git-host.md.
const formats = {
  "gitcommons/branch/2": { refs: false, certificate: false },
  "gitcommons/recovered-branch/1": { refs: false, certificate: true },
  "gitcommons/repository/1": { refs: true, certificate: false },
  "gitcommons/recovered-repository/1": { refs: true, certificate: true },
};
function fields(o: Origin) {
  const { refs, certificate } = o;
  return [
    Object.entries(formats).find(
      ([, f]) => f.refs === Boolean(refs) && f.certificate === Boolean(certificate),
    )![0],
    o.repo,
    o.branch,
    o.publicKey,
    o.key,
    o.seq,
    o.head,
    ...(refs ? [refs.digest, refs.since, refs.records] : []),
    o.digest,
    o.size,
    ...(certificate ? [certificate.signer, certificate.authorization] : []),
  ];
}
export function descriptor(o: Origin) {
  return JSON.stringify([...fields(o), o.signature]);
}
const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 1;
export function parseDescriptor(text: string): Origin {
  check(text.length <= 8192, "Invalid signed branch.");
  const data = JSON.parse(text);
  const name = Array.isArray(data) ? data[0] : undefined;
  const format = Object.hasOwn(formats, name) ? formats[name as keyof typeof formats] : undefined;
  check(
    format || !/^gitcommons\/[a-z-]*(?:branch|repository)\/\d+$/.test(name),
    "This repository uses a newer format. Update GitCommons to open it.",
  );
  check(
    format && data.length === 10 + (format.refs ? 3 : 0) + (format.certificate ? 2 : 0),
    "Expected a signed GitCommons branch.",
  );
  const [, repo, branch, publicKey, key, seq, head, ...rest] = data;
  const refs = format.refs
    ? { digest: rest.shift(), since: rest.shift(), records: rest.shift() }
    : undefined;
  const [digest, size] = rest;
  const signature = data.at(-1);
  const certificate = format.certificate
    ? { signer: rest[2], authorization: rest[3] }
    : undefined;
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
      count(seq) &&
      hex(head, 40) &&
      (!refs ||
        (hex(refs.digest, 64) &&
          count(refs.since) &&
          refs.since <= seq &&
          count(refs.records) &&
          refs.records <= seq)) &&
      hex(digest, 64) &&
      count(size) &&
      size <= MAX_BUNDLE &&
      hex(signature, 128) &&
      (!certificate || (hex(certificate.signer, 64) && hex(certificate.authorization, 128))),
    "Invalid signed branch.",
  );
  return {
    repo,
    branch,
    publicKey,
    key,
    seq,
    head,
    digest,
    size,
    signature,
    ...(refs && { refs }),
    ...(certificate && { certificate }),
  };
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
  if (!current.refs) return;
  check(next.refs, "This revision would drop the repository's other branches and tags.");
  // Each number stays the same or names a revision after the one it replaces.
  for (const field of ["since", "records"] as const)
    check(
      next.refs[field] === current.refs[field] || next.refs[field] > current.seq,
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
export type Unsigned = Pick<Origin, "repo" | "branch" | "head" | "digest" | "size"> & {
  refs?: { digest: string; deleted?: boolean; rebuilt?: boolean };
};
export async function signBranch(
  data: Unsigned,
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
  const seq = (current?.seq ?? 0) + 1;
  const { refs, ...common } = data;
  const unsigned: Origin = {
    ...common,
    publicKey,
    key,
    seq,
    signature: "",
    certificate,
    // Every revision in the older format only ever added to the one before.
    refs: refs && {
      digest: refs.digest,
      since: refs.deleted ? seq : (current?.refs?.since ?? 1),
      records: refs.rebuilt ? seq : (current?.refs?.records ?? 1),
    },
  };
  const signature = await sign(privateKey, encode(fields(unsigned)));
  const origin = await verify({ ...unsigned, signature });
  if (current) compatible(current, origin);
  return { origin, privateKey, vault };
}
export async function digest(bytes: BufferSource) {
  return bytesToHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}
