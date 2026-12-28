import {
  bundleHeader,
  check,
  headerEnd,
  HEADS,
  MAX_BUNDLE,
  MAX_HEADER,
  refList,
  TAGS,
  type Ref,
  type RefName,
} from "./pack.ts";
import {
  compatible,
  descriptor,
  digest,
  verify,
  parseDescriptor,
  type Origin,
  type Unsigned,
} from "./identity.ts";
import { inspectBundle, reaches } from "./graph.ts";
import type { Commit } from "../types.ts";
export type Seed = { origin: Origin; bundle: Blob };
const refsDigest = (refs: Ref[]) => digest(new TextEncoder().encode(refList(refs)));
export async function checkedBundle(
  bundle: Blob,
  origin?: Origin,
  progress?: (fraction: number) => void,
  // The default branch of an unsigned bundle, when it is already known.
  branch = origin?.branch,
) {
  check(bundle.size <= MAX_BUNDLE, "Git bundles must be at most 128 MiB.");
  if (origin) await verify(origin);
  const bytes = await bundle.arrayBuffer();
  const hash = await digest(bytes);
  check(
    !origin || (hash === origin.digest && bundle.size === origin.size),
    "Transfer checksum mismatch. The previous copy is unchanged.",
  );
  const graph = inspectBundle(new Uint8Array(bytes), progress, branch);
  if (origin) {
    check(
      graph.head === origin.head && (graph.tip ?? graph.head) === origin.head,
      "The Git branch does not match the signed revision.",
    );
    check(
      origin.refs
        ? origin.refs.digest === (await refsDigest(graph.refs))
        : graph.refs.length === 1,
      "The branches and tags do not match the signed revision.",
    );
  }
  return { graph, hash, bytes };
}
/** What to sign for a checked bundle. One branch keeps the format older apps read. */
export async function describe(
  repo: string,
  { graph, hash, bytes }: Awaited<ReturnType<typeof checkedBundle>>,
  current?: Origin,
  changes: { deleted?: boolean; rebuilt?: boolean } = {},
): Promise<Unsigned> {
  const { head, branch, refs } = graph;
  return {
    repo,
    head,
    branch,
    digest: hash,
    size: bytes.byteLength,
    ...((current?.refs || refs.length > 1) && {
      refs: { digest: await refsDigest(refs), ...changes },
    }),
  };
}
type History = { refs: RefName[]; commits: Map<string, Commit> };
/** Refuses an update that rewrites a branch, moves a tag or drops either. */
export function checkNames(old: RefName[], { refs, commits }: History) {
  const names = new Map(refs.map((ref) => [ref.name, ref.id]));
  for (const { name, id } of old) {
    const now = names.get(name);
    check(now, "This update would drop " + name + " without a signed deletion.");
    if (now === id) continue;
    check(!name.startsWith(TAGS), "The tag " + name.slice(TAGS.length) + " cannot be moved.");
    check(
      reaches(commits, now, id),
      "This update would discard the saved history of " + name.slice(HEADS.length) + ".",
    );
  }
}
/** Leave out oldRefs when only the default branch of the older revision is known. */
export function checkAdvance(old: Origin, next: Origin, history: History, oldRefs: RefName[] = []) {
  compatible(old, next);
  check(
    reaches(history.commits, next.head, old.head),
    "This update would discard the saved branch history.",
  );
  // Names from before a deletion can be gone or used again.
  if (old.seq >= (next.refs?.since ?? 1)) checkNames(oldRefs, history);
}

// The publisher preserves all older compressed records in order. Reuse that
// prefix across any number of missed revisions. Always replace the Git bundle
// header, pack count and trailing pack checksum, then verify the entire result.
export async function openHeader(file: Blob) {
  return bundleHeader(new Uint8Array(await file.slice(0, MAX_HEADER).arrayBuffer()));
}
export async function recordsStart(file: Blob) {
  const offset = headerEnd(new Uint8Array(await file.slice(0, MAX_HEADER).arrayBuffer()));
  check(offset, "Invalid Git bundle.");
  return offset + 12;
}
// Browser edits already append to the verified pack. Compare compressed
// records in bounded slices before deciding whether a native import needs
// repacking and another full graph walk.
export async function preservesRecords(old: Blob, bytes: Uint8Array) {
  const start = await recordsStart(old);
  const next = headerEnd(bytes) + 12;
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
  // A deletion can remove objects, so the new bundle does not continue the old one.
  if (old.origin.seq < (next.refs?.records ?? 1))
    return { reuse: 0, restore: async (wire: Blob) => wire };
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
