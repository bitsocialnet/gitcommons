import { bundleHeader, check, MAX_BUNDLE } from "./pack.ts";
import {
  compatible,
  descriptor,
  digest,
  verify,
  parseDescriptor,
  type Origin,
} from "./identity.ts";
import { inspectBundle } from "./graph.ts";
export type Seed = { origin: Origin; bundle: Blob };
export async function checkedBundle(
  bundle: Blob,
  origin?: Origin,
  progress?: (fraction: number) => void,
) {
  check(bundle.size <= MAX_BUNDLE, "Git bundles must be at most 128 MiB.");
  if (origin) await verify(origin);
  const bytes = await bundle.arrayBuffer();
  const hash = await digest(bytes);
  check(
    !origin || (hash === origin.digest && bundle.size === origin.size),
    "Transfer checksum mismatch. The previous copy is unchanged.",
  );
  const graph = inspectBundle(new Uint8Array(bytes), progress);
  check(
    !origin || (graph.head === origin.head && graph.branch === origin.branch),
    "The Git branch does not match the signed revision.",
  );
  return { graph, hash, bytes };
}
export function checkAdvance(old: Origin, next: Origin, roots: Map<string, string>) {
  compatible(old, next);
  check(roots.has(old.head), "This update would discard the saved branch history.");
}

// The publisher preserves all older compressed records in order. Reuse that
// prefix across any number of missed revisions. Always replace the Git bundle
// header, pack count and trailing pack checksum, then verify the entire result.
export async function recordsStart(file: Blob) {
  return bundleHeader(new Uint8Array(await file.slice(0, 16384).arrayBuffer())).offset + 12;
}
// Browser edits already append to the verified pack. Compare compressed
// records in bounded slices before deciding whether a native import needs
// repacking and another full graph walk.
export async function preservesRecords(old: Blob, bytes: Uint8Array) {
  const start = await recordsStart(old);
  const next = bundleHeader(bytes).offset + 12;
  const length = old.size - start - 20;
  if (next + length + 20 > bytes.length) return false;
  const chunk = 1024 * 1024;
  for (let pos = 0; pos < length; pos += chunk) {
    const part = new Uint8Array(
      await old.slice(start + pos, start + Math.min(length, pos + chunk)).arrayBuffer(),
    );
    for (let i = 0; i < part.length; i++) if (part[i] !== bytes[next + pos + i]) return false;
  }
  return true;
}
export async function deltaPlan(old: Seed | undefined, next: Origin) {
  if (!old) return { reuse: 0, restore: async (wire: Blob) => wire };
  compatible(old.origin, next);
  if (old.origin.seq === next.seq) return { reuse: next.size, restore: async () => old.bundle };
  const begin = await recordsStart(old.bundle);
  const records = old.bundle.slice(begin, -20);
  const reuse = records.size;
  check(reuse > 0 && reuse < next.size, "Invalid incremental update size.");
  return {
    reuse,
    restore: async (wire: Blob) => {
      check(wire.size === next.size - reuse, "Incorrect update length.");
      const start = await recordsStart(wire);
      check(start + 20 <= wire.size, "Incomplete update.");
      return new Blob([wire.slice(0, start), records, wire.slice(start)], {
        type: "application/octet-stream",
      });
    },
  };
}
export async function missingBytes(file: Blob, reuse: number) {
  check(Number.isSafeInteger(reuse) && reuse >= 0 && reuse <= file.size, "Invalid sync offset.");
  if (!reuse) return file;
  if (reuse === file.size) return new Blob([]);
  const start = await recordsStart(file);
  check(start + reuse + 20 <= file.size, "Invalid sync range.");
  return new Blob([file.slice(0, start), file.slice(start + reuse)]);
}
export function seedFile({ origin, bundle }: Seed) {
  return new Blob([descriptor(origin) + "\n", bundle], { type: "application/octet-stream" });
}
export async function readSeed(file: Blob): Promise<Seed> {
  check(file.size <= MAX_BUNDLE + 8193, "Seeder file too large.");
  const bytes = new Uint8Array(await file.slice(0, 8193).arrayBuffer());
  const cut = bytes.indexOf(10);
  check(cut > 0, "Invalid seeder file.");
  const origin = parseDescriptor(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, cut)),
  );
  const bundle = file.slice(cut + 1);
  await checkedBundle(bundle, origin);
  return { origin, bundle };
}
