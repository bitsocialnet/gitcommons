// Full SHA-1 Git bundles of branches and tags. Keep the original compressed pack so
// a receiver can serve exactly the same bytes, even after the sender disappears.
import pako from "pako";
import { sha1 } from "@noble/hashes/legacy.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const MAX_BUNDLE = 128 * 1024 * 1024;
export const MAX_HEADER = 256 * 1024;
export const MAX_REFS = 2000;
const MAX_OBJECT = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { fatal: true });
export type Kind = "commit" | "tree" | "blob" | "tag";
export type Entry = {
  type: Kind;
  start: number;
  end: number;
  rawSize: number;
  size: number;
  base?: string;
  depth: number;
};
export type Index = Map<string, Entry>;
export function check(condition: unknown, message = "Invalid Git pack."): asserts condition {
  if (!condition) throw new Error(message);
}
export function objectId(type: Kind, content: Uint8Array) {
  return bytesToHex(
    sha1
      .create()
      .update(encoder.encode(type + " " + content.length + "\0"))
      .update(content)
      .digest(),
  );
}
export const HEADS = "refs/heads/";
export const TAGS = "refs/tags/";
/** A branch or tag by its full name. An annotated tag names a tag object. */
export type RefName = { name: string; id: string };
export type Ref = RefName & { commit: string };
// Git compares names byte by byte. Code points sort the same way, UTF-16 units do not.
function byName(a: RefName, b: RefName) {
  const [x, y] = [a.name, b.name].map((name) => Array.from(name, (c) => c.codePointAt(0)!));
  for (let i = 0; i < x.length && i < y.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}
// Git forbids ASCII space and control characters, not other Unicode whitespace.
const isRefName = (name: string) =>
  /^refs\/(?:heads|tags)\/(?!-)[^ ~^:?*[\\\x00-\x1f\x7f]+$/.test(name) &&
  !name.includes("..") &&
  !name.endsWith(".") &&
  !name.includes("@{") &&
  name.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".lock"));
/** Checks names as Git does, and returns them in Git's order. */
export function checkRefs<T extends RefName>(refs: T[]): T[] {
  check(refs.length <= MAX_REFS, "A repository can publish up to 2,000 branches and tags.");
  const names = new Set(refs.map((ref) => ref.name));
  check(names.size === refs.length, "A branch or tag is listed twice.");
  for (const { name } of refs) {
    check(isRefName(name), "Invalid branch or tag name.");
    // As for the default branch. Links hold no more, and Git cannot list names over 64 KiB.
    const short = name.slice(name.indexOf("/", 5) + 1);
    check(encoder.encode(short).length <= 1024, "Branch and tag names can have up to 1,024 bytes.");
    for (let cut = name.lastIndexOf("/"); cut > 0; cut = name.lastIndexOf("/", cut - 1))
      check(!names.has(name.slice(0, cut)), "Git cannot store both " + name.slice(0, cut) + " and " + name + ".");
  }
  return [...refs].sort(byName);
}
/** The saved list with some names added or moved. */
export const mergeRefs = (old: RefName[], changed: RefName[]) =>
  checkRefs([
    ...new Map([...old, ...changed].map(({ name, id }) => [name, { name, id }])).values(),
  ]);
/** The text that a repository signs, as git show-ref --dereference prints it. */
export const refList = (refs: Ref[]) =>
  refs
    .map(
      ({ name, id, commit }) =>
        id + " " + name + "\n" + (id === commit ? "" : commit + " " + name + "^{}\n"),
    )
    .join("");
export function parseRefList(text: string): Ref[] {
  const refs: Ref[] = [];
  for (const line of text.split("\n").slice(0, -1)) {
    const match = /^([0-9a-f]{40}) ([^ ]+?)(\^\{\})?$/.exec(line);
    check(match, "Invalid list of branches and tags.");
    const [, id, name, peeled] = match;
    const last = refs.at(-1);
    if (!peeled) refs.push({ id, name, commit: id });
    else if (last) last.commit = id;
  }
  check(refList(checkRefs(refs)) === text, "Invalid list of branches and tags.");
  return refs;
}
export const writeHeader = (head: string, refs: RefName[]) =>
  "# v2 git bundle\n" + head + " HEAD\n" + refs.map((r) => r.id + " " + r.name + "\n").join("") + "\n";

/** Where the pack starts, or 0 when the end of the header is not in these bytes. */
export function headerEnd(bytes: Uint8Array) {
  const start = bytes.subarray(0, MAX_HEADER);
  let end = start.indexOf(10);
  while (end >= 0 && start[end + 1] !== 10) end = start.indexOf(10, end + 1);
  return end > 0 ? end + 2 : 0;
}
// A bundle does not say which branch HEAD means when several share its commit.
// A caller that knows the default branch names it.
export function bundleHeader(bytes: Uint8Array, branch?: string) {
  check(bytes.length <= MAX_BUNDLE, "Git bundles must be at most 128 MiB.");
  const offset = headerEnd(bytes);
  check(
    offset,
    bytes[0] === 35 && bytes.length > MAX_HEADER
      ? "This bundle lists too many branches and tags."
      : "Choose a complete Git bundle, not a patch or ZIP.",
  );
  const [magic, ...lines] = utf8.decode(bytes.subarray(0, offset - 2)).split("\n");
  check(
    magic === "# v2 git bundle" || magic === "# v3 git bundle",
    "Expected a Git v2 or v3 bundle.",
  );
  if (magic === "# v3 git bundle" && lines[0] === "@object-format=sha1") lines.shift();
  const refs: RefName[] = [];
  let tip: string | undefined;
  for (const line of lines) {
    const match = /^([0-9a-f]{40}) (HEAD|refs\/(?:heads|tags)\/[^ ]+)$/.exec(line);
    check(
      match && (match[2] !== "HEAD" || !tip),
      "Use a complete SHA-1 bundle of branches and tags, without prerequisites or other refs.",
    );
    if (match[2] === "HEAD") tip = match[1];
    else refs.push({ id: match[1], name: match[2] });
  }
  const sorted = checkRefs(refs);
  const branches = refs.filter((ref) => ref.name.startsWith(HEADS));
  check(branches.length, "This bundle contains no branch.");
  check(tip || branches.length === 1, "Include HEAD in the bundle to name its default branch.");
  const matching = branches.filter((ref) => !tip || ref.id === tip);
  const named = (name: string) => matching.find((ref) => ref.name === HEADS + name);
  const head = branch
    ? branches.find((ref) => ref.name === HEADS + branch)
    : (named("main") ?? named("master") ?? matching[0]);
  check(head, branch ? "This bundle does not contain the " + branch + " branch." : "The bundle's HEAD is not one of its branches.");
  return { head: head.id, branch: head.name.slice(HEADS.length), refs: sorted, tip, offset };
}

// Limit output before zlib can allocate more than the declared object size.
// The next pack record begins exactly where this one zlib stream ended.
function inflate(input: Uint8Array, size: number) {
  check(size <= MAX_OBJECT, "A Git object exceeds 64 MiB.");
  const z = new pako.Inflate({ windowBits: 15, chunkSize: size + 1 }) as pako.Inflate & {
    strm: { next_in: number };
    ended: boolean;
  };
  let result: Uint8Array | undefined;
  z.onData = (chunk) => {
    check(
      chunk instanceof Uint8Array && !result && chunk.length === size,
      "Invalid compressed Git object length.",
    );
    result = chunk;
  };
  check(
    z.push(input, false) && z.ended && (result?.length ?? 0) === size,
    "Incomplete compressed Git object.",
  );
  return { bytes: result ?? new Uint8Array(), length: z.strm.next_in };
}

function cursor(bytes: Uint8Array, start = 0) {
  let pos = start;
  const byte = () => {
    check(pos < bytes.length, "Truncated Git object.");
    return bytes[pos++];
  };
  function variable(first = byte(), bits = 7) {
    let n = first & ((1 << bits) - 1);
    while (first & 128) {
      check(bits < 32);
      first = byte();
      n += (first & 127) * 2 ** bits;
      bits += 7;
    }
    return n;
  }
  return {
    byte,
    variable,
    position: () => pos,
    skip: (n: number) => {
      pos += n;
      check(pos <= bytes.length);
    },
  };
}

// Git delta copy instructions have optional little-endian offset and size fields.
function delta(source: Uint8Array, ops: Uint8Array) {
  const c = cursor(ops);
  check(c.variable() === source.length, "Incorrect Git delta base.");
  const size = c.variable();
  check(size <= MAX_OBJECT, "A resolved Git delta exceeds 64 MiB.");
  const out = new Uint8Array(size);
  let written = 0;
  while (c.position() < ops.length) {
    const op = c.byte();
    if (op & 128) {
      let offset = 0,
        n = 0;
      for (let i = 0; i < 4; i++) if (op & (1 << i)) offset += c.byte() * 256 ** i;
      for (let i = 0; i < 3; i++) if (op & (16 << i)) n += c.byte() * 256 ** i;
      n = n || 65536;
      check(offset + n <= source.length && written + n <= size);
      out.set(source.subarray(offset, offset + n), written);
      written += n;
    } else {
      check(op && written + op <= size);
      const start = c.position();
      c.skip(op);
      out.set(ops.subarray(start, c.position()), written);
      written += op;
    }
  }
  check(written === size, "Truncated Git delta.");
  return out;
}

export function readObject(
  bytes: Uint8Array,
  index: Index,
  oid: string,
  cache?: Map<string, Uint8Array>,
): Uint8Array {
  const hit = cache?.get(oid);
  if (hit) return hit;
  const entry = index.get(oid);
  check(entry, "Missing Git object " + oid);
  const raw = inflate(bytes.subarray(entry.start, entry.end), entry.rawSize).bytes;
  return entry.base ? delta(readObject(bytes, index, entry.base, cache), raw) : raw;
}

// A public mirror can deliver a single compressed record and its delta bases
// before the reader asks for the full bundle. Verify every reconstructed ID.
export function unpackRecord(id: string, entry: Entry, record: Uint8Array, base?: Uint8Array) {
  check(record.length === entry.end - entry.start && Boolean(entry.base) === Boolean(base));
  const { bytes, length } = inflate(record, entry.rawSize);
  check(length === record.length);
  const content = base ? delta(base, bytes) : bytes;
  check(
    content.length === entry.size && objectId(entry.type, content) === id,
    "Git object verification failed.",
  );
  return content;
}

// offset is where the pack starts, after a bundle's header.
export function indexPack(bytes: Uint8Array, offset: number, progress?: (fraction: number) => void) {
  const pack = bytes.subarray(offset, -20);
  check(pack.length >= 12 && utf8.decode(pack.subarray(0, 4)) === "PACK");
  check(bytesToHex(sha1(pack)) === bytesToHex(bytes.subarray(-20)), "Git pack checksum mismatch.");
  const view = new DataView(pack.buffer, pack.byteOffset, pack.length);
  const count = view.getUint32(8);
  check(
    [2, 3].includes(view.getUint32(4)) && count <= 150000,
    "Unsupported Git pack version or object count.",
  );
  const c = cursor(pack, 12);
  const index: Index = new Map();
  const offsets = new Map<number, string>();
  const cache = new Map<string, Uint8Array>();
  let cached = 0,
    expanded = 0;
  // A REF_DELTA may point forward. Resolve its dependents once its base is known.
  type Pending = {
    pos: number;
    start: number;
    end: number;
    rawSize: number;
    kind?: Kind;
    base?: string | number;
  };
  const waiting = new Map<string | number, Pending[]>();
  function resolve(row: Pending, raw?: Uint8Array) {
    const base = typeof row.base === "number" ? offsets.get(row.base) : row.base;
    const parent = base ? index.get(base) : undefined;
    if (row.base !== undefined && !parent) {
      const list = waiting.get(row.base) ?? [];
      list.push(row);
      waiting.set(row.base, list);
      return;
    }
    const type = row.kind ?? parent?.type;
    const depth = parent ? parent.depth + 1 : 0;
    check(type && depth <= 80, "Unsupported Git delta chain.");
    raw ??= inflate(bytes.subarray(row.start, row.end), row.rawSize).bytes;
    const data = base ? delta(readObject(bytes, index, base, cache), raw) : raw;
    expanded += data.length;
    check(expanded <= 4 * 1024 ** 3, "This Git history expands beyond 4 GiB.");
    const oid = objectId(type, data);
    check(!index.has(oid), "Duplicate Git object.");
    index.set(oid, {
      type,
      start: row.start,
      end: row.end,
      rawSize: row.rawSize,
      size: data.length,
      base,
      depth,
    });
    offsets.set(row.pos, oid);
    cache.set(oid, data);
    cached += data.length;
    while (cached > 48 * 1024 ** 2) {
      const oldest = cache.keys().next().value!;
      cached -= cache.get(oldest)!.length;
      cache.delete(oldest);
    }
    for (const key of [oid, row.pos]) {
      const rows = waiting.get(key);
      waiting.delete(key);
      for (const child of rows ?? []) resolve(child);
    }
  }
  for (let i = 0; i < count; i++) {
    const pos = c.position(),
      first = c.byte(),
      type = (first >> 4) & 7;
    const rawSize = c.variable(first, 4);
    const kind = ([undefined, "commit", "tree", "blob", "tag"] as const)[type];
    let base: string | number | undefined;
    if (type === 6) {
      let b = c.byte(),
        distance = b & 127;
      while (b & 128) {
        b = c.byte();
        distance = (distance + 1) * 128 + (b & 127);
        check(distance <= pos);
      }
      check(distance > 0);
      base = pos - distance;
    } else if (type === 7) {
      base = bytesToHex(pack.subarray(c.position(), c.position() + 20));
      c.skip(20);
    } else check(kind, "Unsupported Git object type.");
    const start = offset + c.position();
    const { bytes: data, length } = inflate(pack.subarray(c.position()), rawSize);
    c.skip(length);
    resolve({ pos, start, end: start + length, rawSize, kind, base }, data);
    if (i % 250 === 0) progress?.(i / count);
  }
  check(!waiting.size && c.position() === pack.length, "Incomplete Git pack.");
  return index;
}
