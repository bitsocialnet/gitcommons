// Full, single-branch SHA-1 Git bundles. Keep the original compressed pack so a
// receiver can serve exactly the same bytes, even after the sender disappears.
import pako from "pako";
import { sha1 } from "@noble/hashes/legacy.js";
import { bytesToHex } from "@noble/hashes/utils.js";

export const MAX_BUNDLE = 128 * 1024 * 1024;
const MAX_OBJECT = 64 * 1024 * 1024;
const encoder = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { fatal: true });
type Kind = "commit" | "tree" | "blob";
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
export function bundleHeader(bytes: Uint8Array) {
  check(bytes.length <= MAX_BUNDLE, "Git bundles must be at most 128 MiB.");
  const end = bytes.subarray(0, 16384).findIndex((b, i) => b === 10 && bytes[i + 1] === 10);
  check(end > 0, "Choose a complete Git bundle, not a patch or ZIP.");
  const [magic, ...refs] = utf8.decode(bytes.subarray(0, end)).split("\n");
  check(
    magic === "# v2 git bundle" || magic === "# v3 git bundle",
    "Expected a Git v2 or v3 bundle.",
  );
  if (magic === "# v3 git bundle" && refs[0] === "@object-format=sha1") refs.shift();
  const branch = refs.find((r) => r.slice(41).startsWith("refs/heads/"));
  // Git forbids ASCII space and control characters, not other Unicode whitespace.
  const match = branch?.match(/^([0-9a-f]{40}) refs\/heads\/([^ ~^:?*\[\\\x00-\x1f\x7f]+)$/);
  check(
    match &&
      refs.length <= 2 &&
      refs.every((r) => r === branch || r === match[1] + " HEAD") &&
      new Set(refs).size === refs.length,
    "Use a complete SHA-1 bundle of one branch, without prerequisites, tags or other refs.",
  );
  const [, head, name] = match;
  check(
    !name.startsWith("-") &&
      !name.includes("..") &&
      !name.endsWith(".") &&
      !name.includes("@{") &&
      name.split("/").every((p) => p && !p.startsWith(".") && !p.endsWith(".lock")),
    "Invalid branch name.",
  );
  return { head, branch: name, offset: end + 2 };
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

export function indexPack(bytes: Uint8Array, progress?: (fraction: number) => void) {
  const { head, branch, offset } = bundleHeader(bytes);
  const pack = bytes.subarray(offset, -20);
  check(pack.length >= 12 && utf8.decode(pack.subarray(0, 4)) === "PACK");
  check(bytesToHex(sha1(pack)) === bytesToHex(bytes.subarray(-20)), "Git pack checksum mismatch.");
  const view = new DataView(pack.buffer, pack.byteOffset, pack.length);
  const count = view.getUint32(8);
  check(
    [2, 3].includes(view.getUint32(4)) && count > 0 && count <= 150000,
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
    const kind = ([undefined, "commit", "tree", "blob"] as const)[type];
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
    } else check(kind, "Only branch history, trees and blobs are supported.");
    const start = offset + c.position();
    const { bytes: data, length } = inflate(pack.subarray(c.position()), rawSize);
    c.skip(length);
    resolve({ pos, start, end: start + length, rawSize, kind, base }, data);
    if (i % 250 === 0) progress?.(i / count);
  }
  check(
    !waiting.size && c.position() === pack.length && index.get(head)?.type === "commit",
    "Incomplete Git pack or missing branch head.",
  );
  return { head, branch, index };
}
