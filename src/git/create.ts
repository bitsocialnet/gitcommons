import pako from "pako";
import { hexToBytes } from "@noble/hashes/utils.js";
import { objectId, bundleHeader, readObject, check } from "./pack.ts";
import { parseTree } from "./graph.ts";
import type { Replica } from "./library.ts";
import type { Edit } from "../patch.ts";

const encode = (s: string) => new TextEncoder().encode(s);
type Kind = "commit" | "tree" | "blob";
function builder(copy?: Replica) {
  const added = new Map<string, BlobPart[]>();
  function add(type: Kind, body: Uint8Array) {
    const id = objectId(type, body);
    if (!copy?.index.has(id) && !added.has(id)) {
      const code = { commit: 1, tree: 2, blob: 3 }[type];
      let n = body.length;
      const header = [(code << 4) | (n & 15)];
      n >>>= 4;
      while (n) {
        header[header.length - 1] |= 128;
        header.push(n & 127);
        n >>>= 7;
      }
      added.set(id, [new Uint8Array(header), new Uint8Array(pako.deflate(body))]);
    }
    return id;
  }
  async function commit(tree: string, name: string, title: string) {
    check(
      name.trim() && name.length <= 100 && !/[<>\x00-\x1f]/.test(name),
      "Enter a valid Git author name.",
    );
    const identity =
      name.trim() + " <local@gitcommons.invalid> " + Math.floor(Date.now() / 1000) + " +0000";
    const parent = copy ? "parent " + copy.project.head.sha + "\n" : "";
    const head = add(
      "commit",
      encode(
        "tree " +
          tree +
          "\n" +
          parent +
          "author " +
          identity +
          "\ncommitter " +
          identity +
          "\n\n" +
          title +
          "\n",
      ),
    );
    return finish(head);
  }
  async function finish(head: string) {
    const count = new DataView(new ArrayBuffer(4));
    count.setUint32(0, (copy?.index.size ?? 0) + added.size);
    // Existing delta offsets are relative to other records, so the old
    // compressed records can be reused verbatim between header and trailer.
    const previous = copy?.bundle;
    const offset = previous
      ? bundleHeader(new Uint8Array(await previous.slice(0, 16384).arrayBuffer())).offset
      : 0;
    const pack = new Blob([
      encode("PACK"),
      new Uint8Array([0, 0, 0, 2]),
      count.buffer,
      previous?.slice(offset + 12, -20) ?? "",
      ...[...added.values()].flat(),
    ]);
    const sum = await crypto.subtle.digest("SHA-1", await pack.arrayBuffer());
    const branch = copy?.project.defaultBranch ?? "main";
    return new Blob(
      ["# v2 git bundle\n" + head + " HEAD\n" + head + " refs/heads/" + branch + "\n\n", pack, sum],
      { type: "application/octet-stream" },
    );
  }
  return { add, commit, finish };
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

export async function commitEdit(copy: Replica, edit: Edit, name: string) {
  check(copy.project.head.sha === edit.sha, "The branch changed. Reopen the current file.");
  const bytes = new Uint8Array(await copy.bundle.arrayBuffer());
  const { add, commit } = builder(copy);
  const dirs: { tree: Uint8Array; position: number }[] = [];
  let oid = copy.roots.get(edit.sha)!;
  for (const component of edit.path.split("/")) {
    check(copy.index.get(oid)?.type === "tree");
    const tree = readObject(bytes, copy.index, oid).slice();
    const entries = parseTree(tree, copy.index);
    const i = entries.findIndex((entry) => entry.name === component);
    check(i >= 0, "The path no longer exists.");
    let position = 0;
    for (let j = 0; j <= i; j++) position = tree.indexOf(0, position) + 21;
    dirs.push({ tree, position: position - 20 });
    oid = entries[i].oid;
  }
  check(oid === edit.oid && copy.index.get(oid)?.type === "blob", "File has changed.");
  const before = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
    readObject(bytes, copy.index, oid),
  );
  oid = add("blob", encode(before.slice(0, edit.start) + edit.insert + before.slice(edit.end)));
  for (const { tree, position } of dirs.reverse()) {
    tree.set(hexToBytes(oid), position);
    oid = add("tree", tree);
  }
  return commit(oid, name, edit.title);
}

// Native Git may reorder or recompress the pack when exporting another bundle.
export async function repackUpdate(
  copy: Replica,
  bytes: Uint8Array,
  graph: Pick<Replica, "index"> & { head: string },
) {
  const { add, finish } = builder(copy);
  for (const [id, entry] of graph.index) {
    if (!copy.index.has(id)) check(add(entry.type, readObject(bytes, graph.index, id)) === id);
  }
  return finish(graph.head);
}
