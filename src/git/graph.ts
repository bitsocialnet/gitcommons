import { bytesToHex } from "@noble/hashes/utils.js";
import {
  bundleHeader,
  check,
  HEADS,
  indexPack,
  readObject,
  type Index,
  type Ref,
} from "./pack.ts";
import { parseManifest } from "../project.ts";
import type { Commit, FileEntry } from "../types.ts";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const text = new TextDecoder();
export function parseTree(bytes: Uint8Array, index: Index) {
  const entries: FileEntry[] = [];
  const names = new Set<string>();
  for (let i = 0; i < bytes.length; ) {
    const space = bytes.indexOf(32, i);
    const zero = bytes.indexOf(0, space + 1);
    check(space > i && zero > space + 1 && zero + 21 <= bytes.length, "Broken Git tree.");
    const mode = decoder.decode(bytes.subarray(i, space)).padStart(6, "0");
    check(
      ["040000", "100644", "100755", "120000", "160000"].includes(mode),
      "Unsupported tree mode.",
    );
    const name = decoder.decode(bytes.subarray(space + 1, zero));
    check(
      !names.has(name) && !name.includes("/") && ![".", "..", ".git"].includes(name.toLowerCase()),
      "Invalid Git path.",
    );
    names.add(name);
    const oid = bytesToHex(bytes.subarray(zero + 1, zero + 21));
    const type = mode === "040000" ? "tree" : mode === "160000" ? "commit" : "blob";
    check(
      type === "commit" || index.get(oid)?.type === type,
      "A referenced Git object is missing.",
    );
    entries.push({ type, name, mode, oid, size: type === "blob" ? index.get(oid)!.size : null });
    i = zero + 21;
  }
  return entries;
}

/** Whether a commit is in the history of another. Pass every commit of the repository. */
export function reaches(commits: Map<string, Commit>, from: string, target: string) {
  const seen = new Set([from]);
  for (const sha of seen) {
    if (sha === target) return true;
    for (const parent of commits.get(sha)?.parents ?? []) seen.add(parent);
  }
  return false;
}

export function inspectBundle(
  bytes: Uint8Array,
  progress?: (fraction: number) => void,
  defaultBranch?: string,
) {
  const { head, branch, offset, ...header } = bundleHeader(bytes, defaultBranch);
  const index = indexPack(bytes, offset, (n) => progress?.(n * 0.6));
  const commits = new Map<string, Commit>();
  const roots = new Map<string, string>();
  const children = new Map<string, number>();
  const seen = new Set<string>();
  const cache = new Map<string, Uint8Array>();
  function object(oid: string) {
    if (cache.size > 2000) cache.clear();
    const data = readObject(bytes, index, oid, cache);
    if (data.length < 16384) cache.set(oid, data);
    return data;
  }
  // An annotated tag names a tag object, which can name another one.
  function peel({ name, id }: { name: string; id: string }) {
    let commit = id;
    for (let depth = 0; index.get(commit)?.type === "tag"; depth++) {
      check(depth < 8 && !name.startsWith(HEADS), "Invalid Git tag " + name + ".");
      seen.add(commit);
      const match = /^object ([0-9a-f]{40})\ntype (commit|tag|tree|blob)\ntag [^\n]+\n/.exec(
        text.decode(object(commit)),
      );
      check(match && index.get(match[1])?.type === match[2], "Invalid Git tag " + name + ".");
      commit = match[1];
    }
    const type = index.get(commit)?.type;
    check(type, "The bundle is missing the commit of " + name + ".");
    check(type === "commit", name + " does not lead to a commit.");
    return commit;
  }
  const refs: Ref[] = header.refs.map((ref) => ({ ...ref, commit: peel(ref) }));
  const pending = [head, ...refs.map((ref) => ref.commit)];
  while (pending.length) {
    const sha = pending.pop()!;
    if (commits.has(sha)) continue;
    check(index.get(sha)?.type === "commit", "A parent commit is missing.");
    seen.add(sha);
    const message = text.decode(object(sha));
    const cut = message.indexOf("\n\n");
    const meta = message.slice(0, cut).split("\n");
    const root = meta[0].match(/^tree ([a-f0-9]{40})$/)?.[1];
    const author = meta
      .find((line) => line.startsWith("author "))
      ?.match(/^author (.*) <[^>]*> /)?.[1];
    const time = Number(
      meta.find((line) => line.startsWith("committer "))?.match(/> (\d+) [+-]\d{4}$/)?.[1],
    );
    check(
      root && cut > 0 && author !== undefined && Number.isFinite(time),
      "Unsupported Git commit.",
    );
    const parents = meta.filter((l) => l.startsWith("parent ")).map((l) => l.slice(7));
    check(parents.length <= 128);
    for (const parent of parents) {
      pending.push(parent);
      children.set(parent, (children.get(parent) ?? 0) + 1);
    }
    roots.set(sha, root);
    commits.set(sha, {
      sha,
      author,
      date: new Date(time * 1000).toISOString(),
      parents,
      subject: message
        .slice(cut + 2)
        .trimStart()
        .split("\n")[0],
      changes: [],
      deleted: [],
    });
  }

  const trees = new Map<string, FileEntry[]>();
  let entries = 0,
    steps = 0;
  function tree(oid?: string): FileEntry[] {
    if (!oid) return [];
    const known = trees.get(oid);
    if (known) return known;
    check(index.get(oid)?.type === "tree", "A commit tree is missing.");
    const list = parseTree(object(oid), index);
    entries += list.length;
    check(entries <= 1800000, "Too many directory entries for this browser.");
    if (entries > 300000 && trees.size > 6000) trees.clear();
    trees.set(oid, list);
    return list;
  }
  // A shared subtree can be reached at several depths. Walk it once, but check
  // its height against every path that reaches it.
  const heights = new Map<string, number>();
  function visit(oid: string, depth: number): number {
    const known = heights.get(oid);
    check(depth + (known ?? 0) <= 128, "Git tree nesting limit exceeded.");
    if (known !== undefined) return known;
    seen.add(oid);
    let height = 0;
    for (const e of tree(oid)) {
      if (e.type === "tree") height = Math.max(height, visit(e.oid, depth + 1) + 1);
      if (e.type === "blob") seen.add(e.oid);
    }
    heights.set(oid, height);
    return height;
  }
  for (const root of roots.values()) visit(root, 0);
  check(seen.size === index.size, "The bundle contains objects outside its branches and tags.");
  progress?.(0.8);

  // Visit children before parents, including both sides of merge commits. Start at
  // every branch or tag that no other one contains, with the default branch first.
  const tips = [...new Set(refs.map((ref) => ref.commit))].filter(
    (sha) => sha !== head && !children.has(sha),
  );
  const queue = children.has(head) ? tips : [...tips, head],
    history: Commit[] = [];
  while (queue.length) {
    const sha = queue.pop()!,
      commit = commits.get(sha)!;
    const deleted = new Set<string>();
    const replaced = new Set<string>();
    for (const parent of commit.parents.length ? commit.parents : [undefined]) {
      const changed: string[] = [];
      function compare(a: string | undefined, b: string | undefined, path: string) {
        if (a === b) return;
        const old = tree(a),
          next = tree(b);
        steps += old.length + next.length;
        check(steps <= 12000000, "Git history is too large for this browser.");
        const left = new Map(old.map((f) => [f.name, f]));
        const right = new Map(next.map((f) => [f.name, f]));
        for (const name of new Set([...left.keys(), ...right.keys()])) {
          const prev = left.get(name),
            current = right.get(name);
          if (prev?.oid === current?.oid && prev?.mode === current?.mode) continue;
          const file = path + name;
          check(file.length <= 4096);
          changed.push(file);
          if (!current) deleted.add(file);
          else if (prev && (prev.type === "tree") !== (current.type === "tree")) replaced.add(file);
          compare(
            prev?.type === "tree" ? prev.oid : undefined,
            current?.type === "tree" ? current.oid : undefined,
            file + "/",
          );
        }
      }
      compare(parent ? roots.get(parent) : undefined, roots.get(sha), "");
      commit.changes.push(changed);
      if (parent) {
        const count = children.get(parent)! - 1;
        children.set(parent, count);
        if (!count) queue.push(parent);
      }
    }
    commit.deleted = [...deleted];
    if (replaced.size) commit.replaced = [...replaced];
    history.push(commit);
  }
  check(history.length === commits.size);
  const images: Record<string, string> = {};
  function collectImages(oid: string, path: string) {
    for (const file of tree(oid)) {
      check(++steps <= 13000000);
      if (file.type === "tree") collectImages(file.oid, path + file.name + "/");
      else if (file.type === "blob" && /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file.name))
        images[path + file.name] = file.oid;
    }
  }
  const root = roots.get(head)!;
  collectImages(root, "");
  const manifest = tree(root).find(
    (e) => e.name === "gitcommons.json" && e.type === "blob" && e.mode !== "120000",
  );
  const config = manifest
    ? parseManifest(JSON.parse(decoder.decode(object(manifest.oid))))
    : undefined;
  // The number of commits in the default branch.
  let count = history.length;
  if (refs.length > 1) {
    const branchCommits = new Set([head]);
    for (const sha of branchCommits)
      for (const parent of commits.get(sha)!.parents) branchCommits.add(parent);
    count = branchCommits.size;
  }
  const { subject, author, date } = commits.get(head)!;
  return {
    head,
    branch,
    refs,
    tip: header.tip,
    latest: { sha: head, author, date, subject },
    count,
    images,
    config,
    history,
    commits,
    index,
    roots,
  };
}
