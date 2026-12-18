import { check, MAX_BUNDLE } from "./pack.ts";
import {
  authorizeRecovery,
  checkOwner,
  descriptor,
  digest,
  generateSigner,
  localOwner,
  parseDescriptor,
  unwrap,
  verify,
  type Certificate,
  type Vault,
} from "./identity.ts";
import type { Seed } from "./sync.ts";

// v1: magic | salt (16) | IV (12) | AES-GCM ciphertext with 128-bit tag.
// All metadata, the signing key and a standalone signed branch are encrypted.
// No attacker-supplied KDF parameters or unbounded headers.
const utf8 = new TextEncoder();
const magic = utf8.encode("GitCommons backup 1\n");
const maxHeader = 16384;
const headerSize = magic.length + 28;
export const MAX_BACKUP = MAX_BUNDLE + maxHeader + headerSize + 16;
export const MIN_PASSWORD = 12;
async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  check(
    password.length >= MIN_PASSWORD &&
      password.length <= 1024 &&
      password.trim().length >= MIN_PASSWORD,
    "Use a passphrase of at least 12 characters.",
  );
  const bytes = utf8.encode(password);
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt },
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  } finally {
    bytes.fill(0);
  }
}
function params(header: Uint8Array<ArrayBuffer>) {
  return {
    name: "AES-GCM",
    iv: header.subarray(magic.length + 16),
    additionalData: header,
    tagLength: 128,
  };
}

export async function createBackup(
  { origin, bundle }: Seed,
  owner: CryptoKey,
  vault: Vault | undefined,
  password: string,
) {
  const signed = await verify(origin);
  await checkOwner(signed, owner, vault?.certificate);
  check(bundle.size === signed.size, "Saved branch is incomplete.");
  const header = new Uint8Array(headerSize);
  header.set(magic);
  crypto.getRandomValues(header.subarray(magic.length));
  const encryption = await derive(password, header.slice(magic.length, magic.length + 16));
  let key,
    certificate = vault?.certificate;
  if (vault) key = await unwrap(vault, true);
  else {
    // The original non-exportable key never leaves its browser. This
    // certificate grants exactly one independent key the right to sign.
    const recovery = await generateSigner();
    certificate = await authorizeRecovery(signed, owner, recovery.publicKey);
    key = recovery.privateKey;
  }
  await checkOwner(signed, key, certificate);
  const metadata = utf8.encode(JSON.stringify([descriptor(signed), certificate ?? null]) + "\n");
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", key));
  const clear = new Uint8Array(metadata.length + pkcs8.length + bundle.size);
  try {
    check(metadata.length + pkcs8.length <= maxHeader);
    clear.set(metadata);
    clear.set(pkcs8, metadata.length);
    clear.set(new Uint8Array(await bundle.arrayBuffer()), metadata.length + pkcs8.length);
    check(
      (await digest(clear.subarray(metadata.length + pkcs8.length))) === signed.digest,
      "Saved branch checksum mismatch. Backup cancelled.",
    );
    const encrypted = await crypto.subtle.encrypt(params(header), encryption, clear);
    return new Blob([header, encrypted], { type: "application/octet-stream" });
  } finally {
    clear.fill(0);
    pkcs8.fill(0);
  }
}

export async function openBackup(file: Blob, password: string) {
  check(
    file.size > headerSize + 16 && file.size <= MAX_BACKUP,
    "Choose a GitCommons signing backup (.gckey).",
  );
  const header = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());
  check(
    magic.every((v, i) => header[i] === v),
    "Choose a GitCommons signing backup (.gckey).",
  );
  const key = await derive(password, header.slice(magic.length, magic.length + 16));
  let clear: Uint8Array<ArrayBuffer>;
  try {
    clear = new Uint8Array(
      await crypto.subtle.decrypt(params(header), key, await file.slice(headerSize).arrayBuffer()),
    );
  } catch {
    throw new Error("Incorrect passphrase or damaged backup. No changes were made.");
  }
  try {
    const cut = clear.subarray(0, maxHeader).indexOf(10);
    check(cut > 0, "Invalid signing backup.");
    const [text, proof] = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(clear.subarray(0, cut)),
    );
    const origin = await verify(parseDescriptor(text));
    const end = clear.length - origin.size;
    check(end > cut + 1 && end <= maxHeader, "Incomplete signing backup.");
    check(
      (await digest(clear.subarray(end))) === origin.digest,
      "Backup branch checksum mismatch.",
    );
    const privateKey = await crypto.subtle.importKey(
      "pkcs8",
      clear.subarray(cut + 1, end),
      "Ed25519",
      true,
      ["sign"],
    );
    const certificate: Certificate | undefined = proof
      ? { signer: proof.signer, authorization: proof.authorization }
      : undefined;
    await checkOwner(origin, privateKey, certificate);
    const owner = await localOwner(privateKey, certificate);
    return {
      owner,
      origin,
      bundle: new Blob([clear.subarray(end)], { type: "application/octet-stream" }),
    };
  } finally {
    clear.fill(0);
  }
}
export type Recovery = Awaited<ReturnType<typeof openBackup>>;
