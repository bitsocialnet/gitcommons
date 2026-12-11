const base = "./mirror/";
const pageSize = 30;
export const blobUrl = (oid) => base + "blobs/" + oid + ".bin";

async function read(url, signal) {
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.ok)
    throw new Error(
      response.status === 404
        ? "This object is outside the published snapshot."
        : "Could not read the published mirror.",
    );
  return response;
}
const json = async (file, signal) => (await read(base + file + ".json", signal)).json();
export const loadMirrorProject = (_, signal) => json("project", signal);

export async function loadFiles(key, signal) {
  const [sha, path] = JSON.parse(key);
  const { tree } = await json("commits/" + sha, signal);
  let entry = { type: "tree", oid: tree };
  for (const part of path ? path.split("/") : []) {
    const entries = entry.type === "tree" && (await json("trees/" + entry.oid, signal));
    entry = entries && entries.find((e) => e.name === part);
    if (!entry) throw new Error("This path does not exist at this commit.");
  }
  if (entry.type === "tree") return { ...entry, entries: await json("trees/" + entry.oid, signal) };
  if (entry.type !== "blob" || entry.size > 1024 * 1024) return entry;
  const bytes = new Uint8Array(await (await read(blobUrl(entry.oid), signal)).arrayBuffer());
  if (!bytes.includes(0)) {
    try {
      return {
        ...entry,
        text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes),
      };
    } catch {
      /* Binary file. */
    }
  }
  return entry;
}

export function selectHistory(commits, sha, path, page = 1) {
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
export async function loadHistory(key, signal) {
  const [head, sha, path, page] = JSON.parse(key);
  return selectHistory(await json("history/" + head, signal), sha, path, page);
}
