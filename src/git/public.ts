import type { Commit, Mirror } from "../types.ts";
import { check, MAX_BUNDLE, unpackRecord, type Entry, type Index } from "./pack.ts";
import { descriptor, digest, verify, type Origin } from "./identity.ts";
import { parseTree } from "./graph.ts";

export const projectPath = (origin: Origin) => "./projects/" + origin.digest + "/";
export const bundlePath = (origin: Origin) => projectPath(origin) + "branch.bundle";

type Table = { roots: Map<string, string>; index: Index };
type Row = [string, Entry["type"], number, number, number, number, string | number | null];

async function readJson(origin: Origin, name: string) {
  const response = await fetch(projectPath(origin) + name + ".json", {
    credentials: "omit",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok)
    throw new Error("Could not open the project. Reload to check for a newer snapshot.");
  return response.json();
}

// An aborted navigation must not cancel a lookup shared by another reader.
const projects = new Map<string, Promise<Mirror>>();
export function readProject(origin: Origin): Promise<Mirror> {
  const key = descriptor(origin);
  let pending = projects.get(key);
  if (!pending) {
    pending = (async () => {
      const verified = await verify(origin);
      const project: Mirror = await readJson(verified, "project");
      check(
        project.snapshot &&
          project.head.sha === verified.head &&
          project.defaultBranch === verified.branch &&
          project.name === verified.repo.split("/")[1],
        "Project revision changed. Reload the page.",
      );
      // The service worker may have cached these Git facts during a prior
      // deployment. Only the current catalog designates the peer group.
      return { ...project, snapshot: { ...project.snapshot, origin: verified } };
    })();
    projects.set(key, pending);
    pending.catch(() => projects.delete(key));
  }
  return pending;
}

const tables = new Map<string, Promise<Table>>();
function table(origin: Origin, name: "tip" | "index"): Promise<Table> {
  const key = origin.digest + "/" + name;
  let pending = tables.get(key);
  if (!pending) {
    pending = (async () => {
      const { roots, records } = (await readJson(origin, name)) as {
        roots: [string, string][];
        records: Row[];
      };
      const index: Index = new Map();
      check(records.length <= 150000);
      for (const [id, type, start, end, rawSize, size, ref] of records) {
        const base = typeof ref === "number" ? records[ref]?.[0] : ref;
        const depth = base ? (index.get(base)?.depth ?? 81) + 1 : 0;
        check(
          (ref === null || !!base) &&
            depth <= 80 &&
            Number.isSafeInteger(start) &&
            Number.isSafeInteger(end) &&
            start > 0 &&
            end > start &&
            end <= origin.size &&
            !index.has(id),
          "Unexpected Git record.",
        );
        index.set(id, { type, start, end, rawSize, size, depth, base: base ?? undefined });
      }
      return { roots: new Map(roots), index };
    })();
    tables.set(key, pending);
    pending.catch(() => tables.delete(key));
  }
  return pending;
}

async function objectIndex(origin: Origin, oid: string) {
  if (!tables.has(origin.digest + "/index")) {
    const { index } = await table(origin, "tip");
    if (index.has(oid)) return index;
  }
  return (await table(origin, "index")).index;
}

const histories = new Map<string, Promise<Commit[]>>();
export function publicHistory(origin: Origin): Promise<Commit[]> {
  const key = origin.digest;
  let data = histories.get(key);
  if (!data) {
    data = readJson(origin, "history");
    histories.set(key, data);
    data.catch(() => histories.delete(key));
  }
  return data;
}

export async function readBundle(
  origin: Origin,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  await verify(origin);
  // Chrome can mix cached 206 records with a compressed full response and
  // fail the download partway through. IndexedDB holds the verified copy.
  const response = await fetch(bundlePath(origin), {
    signal,
    credentials: "omit",
    cache: "no-store",
  });
  check(response.ok && response.body, "The bundle is unavailable. Try a peer or reload the page.");
  const stream = response.body.getReader();
  const parts: BlobPart[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      length += value.byteLength;
      check(length <= origin.size, "Unexpected Git bundle size.");
      parts.push(value);
      progress(length / origin.size);
    }
  } finally {
    await stream.cancel().catch(() => {});
  }
  check(length === origin.size, "Incomplete Git bundle.");
  return new Blob(parts);
}

const whole = new Map<string, Uint8Array>();
async function slice(origin: Origin, start: number, end: number, signal: AbortSignal) {
  const cached = whole.get(origin.digest);
  if (cached) return cached.subarray(start, end);
  const response = await fetch(bundlePath(origin), {
    signal,
    credentials: "omit",
    cache: "no-store",
    headers: { Range: "bytes=" + start + "-" + (end - 1) },
  });
  // The portable ZIP is often run from a simple HTTP server without Range support.
  if (response.status === 200 && origin.size <= 8 * 1048576) {
    const bytes = await response.arrayBuffer();
    check(
      bytes.byteLength === origin.size && (await digest(bytes)) === origin.digest,
      "Invalid Git bundle.",
    );
    const data = new Uint8Array(bytes);
    whole.set(origin.digest, data);
    return data.subarray(start, end);
  }
  if (response.status !== 206) {
    await response.body?.cancel();
    throw new Error(
      "This host cannot serve part of a bundle. Save a full offline copy to browse it.",
    );
  }
  check(
    response.headers.get("Content-Range") ===
      "bytes " + start + "-" + (end - 1) + "/" + origin.size,
    "Received a different Git revision. Reload the project.",
  );
  const bytes = new Uint8Array(await response.arrayBuffer());
  check(bytes.length === end - start, "Incomplete Git record.");
  return bytes;
}

// The two sides of a diff usually share most of their Git delta bases.
// Share pending reads only within one cancellation scope.
const pendingRanges = new WeakMap<AbortSignal, Map<string, Promise<Uint8Array>>>();
function range(origin: Origin, start: number, end: number, signal: AbortSignal) {
  const pending = pendingRanges.get(signal) ?? new Map<string, Promise<Uint8Array>>();
  pendingRanges.set(signal, pending);
  const key = origin.digest + "/" + start + "-" + end;
  let request = pending.get(key);
  if (!request) {
    request = slice(origin, start, end, signal).finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return request;
}

// Keep at most 4 MiB of verified directory data by Git object ID.
// File contents remain on demand.
const trees = new Map<string, Uint8Array>();
async function object(origin: Origin, index: Index, oid: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const ancestors: [string, Entry][] = [];
  let id: string | undefined = oid;
  let body: Uint8Array | undefined;
  while (id) {
    const entry = index.get(id);
    check(entry && ancestors.length <= 80 && origin.size <= MAX_BUNDLE, "Missing Git object.");
    if (entry.type === "tree" && trees.has(id)) {
      body = trees.get(id);
      break;
    }
    ancestors.push([id, entry]);
    id = entry.base;
  }
  // Adjacent delta records are common. Fetch them in one request, even
  // when the chain runs in reverse order in the pack.
  const regions: { start: number; end: number; ids: string[] }[] = [];
  for (const [key, { start, end }] of [...ancestors].sort((a, b) => a[1].start - b[1].start)) {
    const region = regions.at(-1);
    if (region && start - region.end <= 8192) {
      region.ids.push(key);
      region.end = end;
    } else regions.push({ start, end, ids: [key] });
  }
  const records = new Map<string, Uint8Array>();
  await Promise.all(
    regions.map(async ({ start, end, ids }) => {
      const bytes = await range(origin, start, end, signal);
      for (const key of ids) {
        const e = index.get(key)!;
        records.set(key, bytes.subarray(e.start - start, e.end - start));
      }
    }),
  );
  for (const [key, entry] of ancestors.reverse()) {
    body = unpackRecord(key, entry, records.get(key)!, body);
    if (entry.type === "tree" && body.byteLength <= 32768) {
      trees.set(key, body);
      if (trees.size > 128) trees.delete(trees.keys().next().value!);
    }
  }
  return body!;
}

export async function publicBlob(origin: Origin, oid: string, signal: AbortSignal) {
  const index = await objectIndex(origin, oid);
  check(index.get(oid)?.type === "blob", "Expected a Git blob.");
  return new Blob([new Uint8Array(await object(origin, index, oid, signal))], {
    type: "application/octet-stream",
  });
}

export async function publicJson(origin: Origin, file: string, signal: AbortSignal) {
  const project = await readProject(origin);
  const snapshot = project.snapshot!;
  const [kind, oid] = file.split("/");
  if (kind === "history" && oid === origin.head) return publicHistory(origin);
  if (kind === "commits" && oid === origin.head) return { tree: snapshot.root };
  if (kind === "trees" && oid === snapshot.root) return snapshot.entries;
  if (kind === "commits") {
    const { roots } = await table(origin, "index");
    if (roots.has(oid)) return { tree: roots.get(oid) };
  }
  if (kind === "trees") {
    const index = await objectIndex(origin, oid);
    if (index.get(oid)?.type === "tree")
      return parseTree(await object(origin, index, oid, signal), index);
  }
  throw new Error("This commit is outside the public snapshot.");
}
