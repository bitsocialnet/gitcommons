import { currentSeed, isRid, isSeedHost, isSha, seedOrder } from "./api.ts";

export type RadTab = "files" | "history" | "issues" | "patches";
export type RadRoute =
  | { kind: "explore"; seed: string }
  | { kind: "find"; rid: string }
  | { kind: "repo"; seed: string; rid: string; tab: RadTab; path: string; id?: string };

export const radHref = (seed: string, rid?: string, tab?: RadTab, rest = "") =>
  "#/rad/" + seed + (rid ? "/" + rid + (tab ? "/" + tab + (rest ? "/" + rest : "") : "") : "");
export const radPathHref = (seed: string, rid: string, path: string) =>
  radHref(seed, rid, "files", path.split("/").filter(Boolean).map(encodeURIComponent).join("/"));

/** A link that names no seed. Opening it finds one that has the repository. */
export const radLink = (rid: string) => "#/rad/" + rid;

/** Resolves a relative Markdown link or image in `file` to a repository path. "/x" starts at the root. */
export function resolveRepoPath(ref: string, file = "") {
  const base = "https://repo.invalid/" + file.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return decodeURIComponent(new URL(ref, base).pathname.slice(1));
}

/** #/rad, #/rad/<rid>, #/rad/<seed>, #/rad/<seed>/<rid>[/files/<path>|/history[/<sha>]|/issues[/<id>]|/patches[/<id>]] */
export function parseRadRoute(hash: string): RadRoute | null {
  if (hash !== "#/rad" && !hash.startsWith("#/rad/")) return null;
  const [, , host = seedOrder()[0], rid, tab = "files", ...rest] = hash
    .replace(/\/$/, "")
    .split("/");
  if (isRid(host) && rid === undefined) return { kind: "find", rid: host };
  if (!isSeedHost(host)) return null;
  const seed = currentSeed(host);
  if (rid === undefined) return { kind: "explore", seed };
  if (!isRid(rid)) return null;
  if (tab === "files") {
    try {
      const parts = rest.map(decodeURIComponent);
      if (parts.some((p) => !p || p === "." || p === ".." || p.includes("/") || p.includes("\0"))) return null;
      return { kind: "repo", seed, rid, tab, path: parts.join("/") };
    } catch {
      return null;
    }
  }
  if (
    (tab === "history" || tab === "issues" || tab === "patches") &&
    rest.length <= 1 &&
    (!rest[0] || isSha(rest[0]))
  )
    return { kind: "repo", seed, rid, tab, path: "", ...(rest[0] ? { id: rest[0] } : {}) };
  return null;
}
