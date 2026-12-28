import type { Mirror, FileEntry, FileView, Commit, ReadmeData } from "./types.ts";
import { getReplica, snapshotKey, readPack, type Replica } from "./git/library.ts";
import { defaultRepo, replicas, savedSnapshots, publicProject } from "./project.ts";
import { publicBlob, publicJson, readProject } from "./git/public.ts";
import { parseTree, reaches } from "./git/graph.ts";
import { readObject } from "./git/pack.ts";
import { pathsAt } from "./paths.ts";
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
  let pack = packs.get(copy);
  if (!pack) {
    // WebKit can cancel a Blob read during navigation. Observe it immediately
    // and let the next file lookup retry instead of caching a failed read.
    pack = readPack(copy).then((data) => new Uint8Array(data));
    packs.set(copy, pack);
    pack.catch(() => {
      if (packs.get(copy) === pack) packs.delete(copy);
    });
  }
  return readObject(await pack, copy.index, oid);
}
const localKey = (repo: string) => (replicas.has(repo) ? repo : snapshotKey(repo));
export async function localBlob(repo: string, oid?: string, signal = new AbortController().signal) {
  const origin = publicProject(repo);
  if (origin && oid && !savedSnapshots.has(repo)) return publicBlob(origin, oid, signal);
  const copy = await getReplica(localKey(repo));
  if (!oid) return copy.bundle;
  if (copy.index.get(oid)?.type !== "blob") throw new Error("This object is not a Git blob.");
  return new Blob([new Uint8Array(await object(copy, oid))], { type: "application/octet-stream" });
}
async function blob(repo: string, oid: string, signal: AbortSignal) {
  return replicas.has(repo) || publicProject(repo)
    ? localBlob(repo, oid, signal)
    : read(blobUrl(repo, oid), signal);
}
async function json(repo: string, file: string, signal: AbortSignal) {
  const origin = publicProject(repo);
  if (origin && !savedSnapshots.has(repo)) return publicJson(origin, file, signal);
  if (!origin && !replicas.has(repo))
    return (await read(mirrorBase(repo) + file + ".json", signal)).json();
  signal.throwIfAborted();
  const copy = await getReplica(localKey(repo));
  const [type, oid] = file.split("/");
  if (type === "history" && copy.project.head.sha === oid) return copy.history;
  if (type === "commits" && copy.roots.has(oid)) return { tree: copy.roots.get(oid) };
  if (type === "trees" && copy.index.get(oid)?.type === "tree") {
    return parseTree(await object(copy, oid), copy.index);
  }
  throw new Error("This object is outside the saved Git branch.");
}
export async function loadMirrorProject(repo: string, signal: AbortSignal): Promise<Mirror> {
  const origin = publicProject(repo);
  if (origin) return savedSnapshots.get(repo) ?? readProject(origin);
  return replicas.get(repo) ?? json(repo, "project", signal);
}

class PathMissing extends Error {}
async function entryAt(repo: string, sha: string, path: string, signal: AbortSignal) {
  const { tree } = await json(repo, "commits/" + sha, signal);
  let entry: FileEntry = { type: "tree", oid: tree, name: "", mode: "040000", size: null };
  for (const part of path ? path.split("/") : []) {
    const entries: FileEntry[] | false =
      entry.type === "tree" && (await json(repo, "trees/" + entry.oid, signal));
    const child: FileEntry | undefined | false = entries && entries.find((e) => e.name === part);
    if (!child) throw new PathMissing("This path does not exist at this commit.");
    entry = child;
  }
  return entry;
}
export async function loadFiles(key: string, signal: AbortSignal): Promise<FileView> {
  const [repo, sha, path] = JSON.parse(key);
  const entry = await entryAt(repo, sha, path, signal);
  if (entry.type === "tree")
    return { type: "tree", entries: await json(repo, "trees/" + entry.oid, signal) };
  const file = { ...entry, type: entry.type };
  if (entry.type !== "blob" || !Number.isFinite(entry.size) || (entry.size ?? 0) > 1024 * 1024)
    return file;
  signal.throwIfAborted();
  const bytes =
    replicas.has(repo) || savedSnapshots.has(repo)
      ? await object(await getReplica(localKey(repo)), entry.oid)
      : new Uint8Array(await (await blob(repo, entry.oid, signal)).arrayBuffer());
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

/** Reads an image as it was at one commit, without decoding it as text first. */
export async function imageAt(repo: string, sha: string, path: string, signal: AbortSignal) {
  const entry = await entryAt(repo, sha, path, signal);
  if (entry.type !== "blob") throw new PathMissing("This path is not a file at this commit.");
  const file = await blob(repo, entry.oid, signal);
  return file instanceof Blob ? file : file.blob();
}

// Only an absent tree entry counts as an addition or deletion. A failed
// download or a corrupt Git record must fail the comparison.
export async function fileAt(repo: string, sha: string | null, path: string, signal: AbortSignal) {
  if (!sha) return;
  try {
    const file = await loadFiles(JSON.stringify([repo, sha, path]), signal);
    return file.type === "tree" ? undefined : file;
  } catch (e) {
    if (!(e instanceof PathMissing)) throw e;
  }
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

/** Whether a commit is in the history of the default branch, where patches go. */
export async function loadOnBranch(key: string, signal: AbortSignal) {
  const [repo, head, sha] = JSON.parse(key);
  const { refs } = replicas.get(repo) ?? savedSnapshots.get(repo) ?? {};
  if (sha === head || !refs) return true;
  const commits: Commit[] = await json(repo, "history/" + head, signal);
  return reaches(new Map(commits.map((commit) => [commit.sha, commit])), head, sha);
}

// Prefer README.md, then the first Markdown README in Git's tree order, whatever its case.
export const findReadme = (entries: FileEntry[]) =>
  entries.find((entry) => entry.type === "blob" && entry.name === "README.md") ??
  entries.find((entry) => entry.type === "blob" && /^readme\.(?:md|markdown)$/i.test(entry.name));

export async function loadPaths(key: string, signal: AbortSignal) {
  const [repo, sha] = JSON.parse(key);
  const { head } = await loadMirrorProject(repo, signal);
  return pathsAt(await json(repo, "history/" + head.sha, signal), sha);
}

export async function loadMirrorReadme(
  key: string,
  signal: AbortSignal,
): Promise<ReadmeData | null> {
  const [repo, sha] = JSON.parse(key);
  const root = await loadFiles(JSON.stringify([repo, sha, ""]), signal);
  if (root.type !== "tree") return null;
  const readme = findReadme(root.entries);
  if (!readme) return null;
  const markdown = await (await blob(repo, readme.oid, signal)).text();
  return { markdown };
}
