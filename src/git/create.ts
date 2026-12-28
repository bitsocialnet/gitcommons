import pako from "pako";
import { hexToBytes } from "@noble/hashes/utils.js";
import {
  check,
  HEADS,
  mergeRefs,
  objectId,
  readObject,
  writeHeader,
  type Index,
  type Kind,
  type RefName,
} from "./pack.ts";
import { parseTree } from "./graph.ts";
import { recordsStart } from "./sync.ts";
import type { Replica } from "./library.ts";
import { createPatch, editable, type Edit } from "../patch.ts";
import type { Submission } from "../inbox/messages.ts";
import type { Mirror } from "../types.ts";

const encode = (s: string) => new TextEncoder().encode(s);
function header(code: number, size: number) {
  let n = size;
  const bytes = [(code << 4) | (n & 15)];
  n >>>= 4;
  while (n) {
    bytes[bytes.length - 1] |= 128;
    bytes.push(n & 127);
    n >>>= 7;
  }
  return new Uint8Array(bytes);
}
/** Every branch and tag of a saved copy. */
export const savedRefs = ({ refs, defaultBranch, head }: Pick<Mirror, "refs" | "defaultBranch" | "head">) =>
  refs ?? [{ name: HEADS + defaultBranch, id: head.sha, commit: head.sha }];
function builder(copy?: Pick<Replica, "index" | "bundle" | "project">) {
  const added = new Map<string, BlobPart[]>();
  function add(type: Kind, body: Uint8Array) {
    const id = objectId(type, body);
    if (!copy?.index.has(id) && !added.has(id)) {
      const code = { commit: 1, tree: 2, blob: 3, tag: 4 }[type];
      added.set(id, [header(code, body.length), new Uint8Array(pako.deflate(body))]);
    }
    return id;
  }
  // Reuse a compressed delta as a REF_DELTA record. The base must be in the
  // saved pack or added earlier. The caller verifies the finished bundle.
  function addDelta(id: string, base: string, size: number, compressed: Uint8Array<ArrayBuffer>) {
    if (!copy?.index.has(id) && !added.has(id))
      added.set(id, [header(7, size), new Uint8Array(hexToBytes(base)), compressed]);
  }
  async function commit(tree: string, name: string, title: string, patch?: Submission) {
    check(
      name.trim() && name.length <= 100 && !/[<>\x00-\x1f]/.test(name),
      "Enter a valid Git author name.",
    );
    const date = Math.floor(Date.now() / 1000) + " +0000";
    const identity = name.trim() + " <local@gitcommons.invalid> " + date;
    const author = patch
      ? patch.name + " <" + patch.signer + "@gitcommons.invalid> " + date
      : identity;
    const parent = copy ? "parent " + copy.project.head.sha + "\n" : "";
    const head = add(
      "commit",
      encode(
        "tree " +
          tree +
          "\n" +
          parent +
          "author " +
          author +
          "\ncommitter " +
          identity +
          "\n\n" +
          title +
          (patch ? "\n\nGitCommons-Patch: " + patch.id : "") +
          "\n",
      ),
    );
    const branch = { name: HEADS + (copy?.project.defaultBranch ?? "main"), id: head };
    return finish(head, mergeRefs(copy ? savedRefs(copy.project) : [], [branch]));
  }
  async function finish(head: string, refs: RefName[]) {
    const count = new DataView(new ArrayBuffer(4));
    count.setUint32(0, (copy?.index.size ?? 0) + added.size);
    // Existing delta offsets are relative to other records, so the old
    // compressed records can be reused verbatim between header and trailer.
    const previous = copy?.bundle;
    const start = previous && (await recordsStart(previous));
    const pack = new Blob([
      encode("PACK"),
      new Uint8Array([0, 0, 0, 2]),
      count.buffer,
      previous?.slice(start, -20) ?? "",
      ...[...added.values()].flat(),
    ]);
    const sum = await crypto.subtle.digest("SHA-1", await pack.arrayBuffer());
    return new Blob([writeHeader(head, refs), pack, sum], { type: "application/octet-stream" });
  }
  return { add, addDelta, commit, finish };
}

export async function createRepository(readme: string, name: string) {
  const content = encode(readme);
  check(content.length <= 1048576, "Enter a README up to 1 MiB.");
  const { add, commit } = builder();
  const tree = new Uint8Array([
    ...encode("100644 README.md\0"),
    ...hexToBytes(add("blob", content)),
  ]);
  return commit(add("tree", tree), name, "Initial commit");
}

function locate(copy: Replica, bytes: Uint8Array, path: string, sha: string) {
  const dirs: { tree: Uint8Array; position: number }[] = [];
  let oid = copy.roots.get(sha);
  check(oid, "The base commit is outside this branch.");
  let mode = "";
  for (const component of path.split("/")) {
    check(copy.index.get(oid)?.type === "tree");
    const tree = readObject(bytes, copy.index, oid).slice();
    const entries = parseTree(tree, copy.index);
    const i = entries.findIndex((entry) => entry.name === component);
    check(i >= 0, "The path no longer exists.");
    let position = 0;
    for (let j = 0; j <= i; j++) position = tree.indexOf(0, position) + 21;
    dirs.push({ tree, position: position - 20 });
    oid = entries[i].oid;
    mode = entries[i].mode;
  }
  return { oid, mode, dirs };
}

export async function commitEdit(copy: Replica, edit: Edit, name: string, patch?: Submission) {
  const head = copy.project.head.sha;
  if (!patch) check(head === edit.sha, "The branch changed. Reopen the current file.");
  const bytes = new Uint8Array(await copy.bundle.arrayBuffer());
  const { add, commit } = builder(copy);
  const { oid: original, mode, dirs } = locate(copy, bytes, edit.path, head);
  const entry = copy.index.get(original);
  check(original === edit.oid && entry?.type === "blob", "File has changed.");
  check(entry.size <= 1048576, "This file is too large to edit.");
  const before = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    readObject(bytes, copy.index, original),
  );
  if (patch) {
    // Unrelated commits may advance the branch. Never transplant offsets to
    // a different file or change modes, even for a byte-identical symlink.
    const base = locate(copy, bytes, edit.path, edit.sha);
    check(
      base.oid === original &&
        base.mode === mode &&
        editable(
          { type: "blob", mode, name: edit.path, oid: original, size: entry.size, text: before },
          edit.path,
        ) &&
        !before.includes("\0"),
      "The base file or its permissions have changed.",
    );
    await createPatch(before, edit);
  }
  let oid = add("blob", encode(before.slice(0, edit.start) + edit.insert + before.slice(edit.end)));
  for (const { tree, position } of dirs.reverse()) {
    tree.set(hexToBytes(oid), position);
    oid = add("tree", tree);
  }
  return commit(oid, name, edit.title, patch);
}

// Native Git may reorder or recompress the pack when exporting another bundle.
// Keep the saved records, and keep native deltas for new objects so the
// repacked bundle stays close to the native size. The index lists every
// base before its dependents.
export async function repackUpdate(
  copy: Pick<Replica, "index" | "bundle" | "project">,
  bytes: Uint8Array,
  graph: { index: Index; head: string; refs: RefName[] },
) {
  const { add, addDelta, finish } = builder(copy);
  const depths = new Map<string, number>();
  for (const [id, entry] of graph.index) {
    if (copy.index.has(id)) continue;
    const depth = entry.base && (copy.index.get(entry.base)?.depth ?? depths.get(entry.base));
    if (entry.base && typeof depth === "number" && depth < 50) {
      addDelta(id, entry.base, entry.rawSize, bytes.slice(entry.start, entry.end));
      depths.set(id, depth + 1);
    } else {
      check(add(entry.type, readObject(bytes, graph.index, id)) === id);
      depths.set(id, 0);
    }
  }
  return finish(graph.head, graph.refs);
}
