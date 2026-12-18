import { DEFAULT_SEED, isRid, isSeedHost, isSha } from "./api.ts";

export type RadTab = "files" | "history" | "issues" | "patches";
export type RadRoute =
  | { kind: "explore"; seed: string }
  | { kind: "repo"; seed: string; rid: string; tab: RadTab; path: string; id?: string };

export const radHref = (seed: string, rid?: string, tab?: RadTab, rest = "") =>
  "#/rad/" + seed + (rid ? "/" + rid + (tab ? "/" + tab + (rest ? "/" + rest : "") : "") : "");
export const radPathHref = (seed: string, rid: string, path: string) =>
  radHref(seed, rid, "files", path.split("/").filter(Boolean).map(encodeURIComponent).join("/"));

/** Resolves a relative Markdown link or image in `file` to a repository path. "/x" starts at the root. */
export function resolveRepoPath(ref: string, file = "") {
  const base = "https://repo.invalid/" + file.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return decodeURIComponent(new URL(ref, base).pathname.slice(1));
}

/** #/rad, #/rad/<seed>, #/rad/<seed>/<rid>[/files/<path>|/history|/issues[/<id>]|/patches[/<id>]] */
export function parseRadRoute(hash: string): RadRoute | null {
  if (hash !== "#/rad" && !hash.startsWith("#/rad/")) return null;
  const [, , seed = DEFAULT_SEED, rid, tab = "files", ...rest] = hash.replace(/\/$/, "").split("/");
  if (!isSeedHost(seed)) return null;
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
  if (tab === "history" && !rest.length) return { kind: "repo", seed, rid, tab, path: "" };
  if ((tab === "issues" || tab === "patches") && rest.length <= 1 && (!rest[0] || isSha(rest[0])))
    return { kind: "repo", seed, rid, tab, path: "", ...(rest[0] ? { id: rest[0] } : {}) };
  return null;
}
