import type { Commit } from "./types.ts";

/**
 * Every file at `sha`, from the changes each commit records. `commits` lists children before parents,
 * so the first commit that mentions a path is the last one to change it. A merge that keeps one side
 * still differs from its other parent, so the path is mentioned there too. No directory is read.
 */
export function pathsAt(commits: Commit[], sha: string) {
  const reachable = new Set([sha]);
  const present = new Map<string, boolean>();
  for (const commit of commits) {
    if (!reachable.has(commit.sha)) continue;
    for (const parent of commit.parents) reachable.add(parent);
    const deleted = new Set(commit.deleted);
    for (const path of commit.changes.flat())
      if (!present.has(path)) present.set(path, !deleted.has(path));
  }
  const paths = [...present].filter(([, exists]) => exists).map(([path]) => path);
  // Commits mention changed directories as well as the files inside them.
  const directories = new Set<string>();
  for (const path of paths)
    for (let cut = path.lastIndexOf("/"); cut > 0; cut = path.lastIndexOf("/", cut - 1)) {
      const directory = path.slice(0, cut);
      if (directories.has(directory)) break;
      directories.add(directory);
    }
  return paths.filter((path) => !directories.has(path)).sort();
}

/** Files a commit changed. History also mentions the directories above them, which are left out. */
export function changedFiles(commit: Commit, changes = commit.changes.flat()) {
  const files = new Set(changes);
  for (const path of changes) {
    const cut = path.lastIndexOf("/");
    if (cut >= 0) files.delete(path.slice(0, cut));
  }
  for (const path of commit.replaced ?? []) if (changes.includes(path)) files.add(path);
  return [...files].sort();
}

/** Paths that contain every word of the query. File name matches come first, then shorter paths. */
export function matchPaths(paths: string[], query: string, limit = 50) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return paths.slice(0, limit);
  const rank = (path: string) => {
    const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
    if (name === words[0]) return 0;
    if (name.startsWith(words[0])) return 1;
    return words.every((word) => name.includes(word)) ? 2 : 3;
  };
  return paths
    .filter((path) => words.every((word) => path.toLowerCase().includes(word)))
    .map((path) => ({ path, rank: rank(path) }))
    .sort(
      (a, b) => a.rank - b.rank || a.path.length - b.path.length || a.path.localeCompare(b.path),
    )
    .slice(0, limit)
    .map(({ path }) => path);
}
