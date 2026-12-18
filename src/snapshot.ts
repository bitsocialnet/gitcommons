import type { Mirror, FileEntry, FileView, Commit, ReadmeData } from "./types.ts";
import { getReplica, type Replica } from "./git/library.ts";
import { defaultRepo, replicas } from "./project.ts";
export const mirrorBase = (repo: string) =>
  repo === defaultRepo ? "./mirror/" : "./mirrors/" + repo + "/";
const pageSize = 30;
export const blobUrl = (repo: string, oid: string) => mirrorBase(repo) + "blobs/" + oid + ".bin";

async function read(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? "This object is outside the published snapshot."
        : "Could not read the published mirror.",
    );
  return response;
}
const packs = new WeakMap<Replica, Promise<Uint8Array>>();
async function object(copy: Replica, oid: string) {
  if (!packs.has(copy))
    packs.set(
      copy,
      copy.bundle.arrayBuffer().then((data) => new Uint8Array(data)),
    );
  const { readObject } = await import("./git/pack.ts");
  return readObject((await packs.get(copy))!, copy.index, oid);
}
export async function localBlob(repo: string, oid?: string) {
  const copy = await getReplica(repo);
  if (!oid) return copy.bundle;
  if (copy.index.get(oid)?.type !== "blob") throw new Error("This object is not a Git blob.");
  return new Blob([new Uint8Array(await object(copy, oid))], { type: "application/octet-stream" });
}
async function blob(repo: string, oid: string, signal: AbortSignal) {
  return replicas.has(repo) ? localBlob(repo, oid) : read(blobUrl(repo, oid), signal);
}
async function json(repo: string, file: string, signal: AbortSignal) {
  if (!replicas.has(repo)) return (await read(mirrorBase(repo) + file + ".json", signal)).json();
  signal.throwIfAborted();
  const copy = await getReplica(repo);
  const [type, oid] = file.split("/");
  if (type === "history" && copy.project.head.sha === oid) return copy.history;
  if (type === "commits" && copy.roots.has(oid)) return { tree: copy.roots.get(oid) };
  if (type === "trees" && copy.index.get(oid)?.type === "tree") {
    const { parseTree } = await import("./git/graph.ts");
    return parseTree(await object(copy, oid), copy.index);
  }
  throw new Error("This object is outside the saved Git branch.");
}
export async function loadMirrorProject(repo: string, signal: AbortSignal): Promise<Mirror> {
  return replicas.get(repo) ?? json(repo, "project", signal);
}

export async function loadFiles(key: string, signal: AbortSignal): Promise<FileView> {
  const [repo, sha, path] = JSON.parse(key);
  const { tree } = await json(repo, "commits/" + sha, signal);
  let entry: FileEntry = { type: "tree", oid: tree, name: "", mode: "040000", size: null };
  for (const part of path ? path.split("/") : []) {
    const entries: FileEntry[] | false =
      entry.type === "tree" && (await json(repo, "trees/" + entry.oid, signal));
    const child: FileEntry | undefined | false = entries && entries.find((e) => e.name === part);
    if (!child) throw new Error("This path does not exist at this commit.");
    entry = child;
  }
  if (entry.type === "tree")
    return { type: "tree", entries: await json(repo, "trees/" + entry.oid, signal) };
  const file = { ...entry, type: entry.type };
  if (entry.type !== "blob" || !Number.isFinite(entry.size) || (entry.size ?? 0) > 1024 * 1024)
    return file;
  const bytes = new Uint8Array(await (await blob(repo, entry.oid, signal)).arrayBuffer());
  if (!bytes.includes(0)) {
    try {
      return {
        ...file,
        text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
      };
    } catch {
      /* Binary file. */
    }
  }
  return file;
}

export function selectHistory(commits: Commit[], sha: string, path: string, page = 1) {
  const reachable = new Set([sha]);
  const selected = [];
  for (const commit of commits) {
    if (!reachable.has(commit.sha)) continue;
    const sameParent = path
      ? commit.changes.findIndex(
          (files) => !files.some((file) => file === path || file.startsWith(path + "/")),
        )
      : -1;
    if (sameParent === -1) {
      selected.push(commit);
      for (const parent of commit.parents) reachable.add(parent);
    } else if (commit.parents[sameParent]) {
      reachable.add(commit.parents[sameParent]);
    }
  }
  if (!commits.some((c) => c.sha === sha))
    throw new Error("This commit is outside the published snapshot.");
  return {
    commits: selected.slice((page - 1) * pageSize, page * pageSize),
    hasMore: selected.length > page * pageSize,
  };
}
export async function loadHistory(key: string, signal: AbortSignal) {
  const [repo, head, sha, path, page] = JSON.parse(key);
  return selectHistory(await json(repo, "history/" + head, signal), sha, path, page);
}

export async function loadMirrorReadme(
  key: string,
  signal: AbortSignal,
): Promise<ReadmeData | null> {
  const [repo, sha] = JSON.parse(key);
  const root = await loadFiles(JSON.stringify([repo, sha, ""]), signal);
  if (root.type !== "tree") return null;
  // Prefer README.md, then the first Markdown README in Git's tree order, whatever its case.
  const blobs = root.entries.filter((entry) => entry.type === "blob");
  const readme =
    blobs.find((entry) => entry.name === "README.md") ??
    blobs.find((entry) => /^readme\.(?:md|markdown)$/i.test(entry.name));
  if (!readme) return null;
  const markdown = await (await blob(repo, readme.oid, signal)).text();
  return { markdown };
}
