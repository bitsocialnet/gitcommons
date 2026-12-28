import type { Config, Latest, Meta, ReadmeData, Route, Mirror } from "./types.ts";
import type { Origin } from "./git/identity.ts";
declare const __MIRRORS__: string[];
declare const __PUBLIC_PROJECTS__: Record<string, Origin>;
import seedit from "../examples/seedit/gitcommons.json" with { type: "json" };
import fivechan from "../examples/5chan/gitcommons.json" with { type: "json" };
import snapshots from "../examples/repository-snapshots.json" with { type: "json" };

export const examples: Record<string, Config> = {
  "bitsocialnet/seedit": seedit,
  "bitsocialnet/5chan": fivechan,
};
export const mirrors =
  typeof __MIRRORS__ !== "undefined" ? __MIRRORS__ : ["bitsocialnet/gitcommons"];
export const defaultRepo = mirrors[0] ?? "bitsocialnet/gitcommons";
export const replicas = new Map<string, Mirror>();
export const savedSnapshots = new Map<string, Mirror>();
// Pre-existing personal copies always keep their names and publishing keys.
export const catalog =
  mirrors.length || typeof __PUBLIC_PROJECTS__ === "undefined" ? {} : __PUBLIC_PROJECTS__;
if (typeof document !== "undefined" && document.documentElement.hasAttribute("data-portable")) {
  for (const [name, origin] of Object.entries(catalog)) {
    if (origin.size > 8 * 1048576) delete catalog[name];
  }
}
export const publicProject = (repo: string) =>
  replicas.has(repo) || mirrors.includes(repo)
    ? undefined
    : (savedSnapshots.get(repo)?.snapshot?.origin ?? catalog[repo]);
export const hasProject = (repo: string) =>
  mirrors.includes(repo) || replicas.has(repo) || !!publicProject(repo);
export const projects = () => [
  ...new Set([...replicas.keys(), ...mirrors, ...Object.keys(catalog), ...savedSnapshots.keys()]),
];
export function mirrorHref(repo: string, tab = "files", rev?: string, path = "") {
  const base = "#/" + repo + "/" + tab;
  if (!rev && !path) return base;
  // A branch or tag stays one part of the address, whatever slashes it contains.
  const [, kind, name] = /^(branch:|tag:)([^]+)$/.exec(rev ?? "") ?? [];
  const at = name ? kind + encodeURIComponent(name) : rev || "HEAD";
  return [base, at, ...path.split("/").filter(Boolean).map(encodeURIComponent)].join(
    "/",
  );
}
/** Opens the latest version of a file in the editor. Projects can link to it from their own pages. */
export const editHref = (repo: string, path: string) =>
  "#/" + repo + "/edit/" + path.split("/").map(encodeURIComponent).join("/");
export const commitHref = (repo: string, sha: string) => "#/" + repo + "/commit/" + sha;
export const hasTranslations = (repo: string) =>
  !!publicProject(repo) && ["bitsocialnet/seedit", "bitsocialnet/5chan"].includes(repo);
export const translationHref = (repo: string, language: string) =>
  "#/" + repo + "/patches/translate/" + language;
export const repoPattern = /^[a-z0-9](?:[a-z0-9-]{0,38})\/[a-z0-9_.-]{1,100}$/i;
export const isRepo = (text: string) =>
  repoPattern.test(text) && ![".", ".."].includes(text.split("/")[1]);
export const isCommunity = (v: unknown): v is string =>
  typeof v === "string" &&
  v.length <= 253 &&
  (/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+bso$/i.test(v) ||
    /^12D3KooW[1-9A-HJ-NP-Za-km-z]{44}$/.test(v));
const normalizeCommunity = (address: string) =>
  address?.includes(".") ? address.toLowerCase() : address;
export const isCid = (v: unknown): v is string =>
  typeof v === "string" && /^(?:Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{20,100})$/.test(v);

export function parseRoute(hash: string): Route | null {
  if (hash === "" || hash === "#" || hash === "#/")
    return { repo: defaultRepo, tab: "files", path: "" };
  const [, owner, name, section, ...parts] = hash.replace(/\/$/, "").split("/");
  const repo = (owner + "/" + name).toLowerCase();
  if (!hash.startsWith("#/") || !isRepo(repo) || !owner || !name) return null;
  const tab = section ?? (hasProject(repo) ? "files" : "discussions");
  if (hasProject(repo) && tab === "commit")
    return parts.length === 1 && /^[0-9a-f]{40}$/.test(parts[0])
      ? { repo, tab: "history", id: parts[0] }
      : null;
  if (hasProject(repo) && (tab === "issues" || tab === "patches")) {
    if (
      tab === "patches" &&
      parts.length === 2 &&
      parts[0] === "review" &&
      /^[0-9a-f]{64}$/.test(parts[1]) &&
      (publicProject(repo) || replicas.get(repo)?.replica?.signature)
    )
      return { repo, tab, review: parts[1] };
    if (
      tab === "patches" &&
      hasTranslations(repo) &&
      parts.length === 2 &&
      parts[0] === "translate" &&
      /^[a-z]{2,3}$/.test(parts[1])
    )
      return { repo, tab, language: parts[1] };
    if (
      tab === "patches" &&
      parts.length === 2 &&
      parts[0] === "share" &&
      /^[A-Za-z0-9_-]{1,32000}$/.test(parts[1])
    )
      return { repo, tab, share: parts[1] };
    if (parts.length > 1 || (parts.length && !/^[a-f0-9]{40}$/.test(parts[0]))) return null;
    return { repo, tab, id: parts[0] };
  }
  if (hasProject(repo) && (tab === "files" || tab === "history" || tab === "edit")) {
    const [at, ...segments] = tab === "edit" ? ["HEAD", ...parts] : parts;
    try {
      const rev = at && decodeURIComponent(at);
      if (rev !== undefined && !/^(?:HEAD|[0-9a-f]{40}|(?:branch|tag):[^]{1,1024})$/.test(rev))
        return null;
      const decoded = segments.map(decodeURIComponent);
      if (decoded.some((s) => !s || s === "." || s === ".." || s.includes("/") || s.includes("\0")))
        return null;
      const path = decoded.join("/");
      if (tab !== "edit") return { repo, tab, rev, path };
      return path ? { repo, tab: "files", rev, path, edit: true } : null;
    } catch {
      return null;
    }
  }
  const [address, cid, ...rest] = parts;
  if (rest.length) return null;
  if (tab !== "readme" && tab !== "discussions") return null;
  if (address !== undefined && !(tab === "discussions" && isCommunity(address) && isCid(cid)))
    return null;
  return { repo, tab, address: normalizeCommunity(address), cid };
}
export function seeditUrl(address: string, cid?: string) {
  return (
    "https://seedit.app/#/s/" +
    encodeURIComponent(address) +
    (cid ? "/comments/" + encodeURIComponent(cid) : "")
  );
}

export function parseManifest(input: unknown): Config {
  const value = input as { community?: unknown; resolutions?: unknown };
  if (!isCommunity(value?.community))
    throw new Error("gitcommons.json needs a .bso community name or a community public key.");
  const config: Config = { community: normalizeCommunity(value.community) };
  if (value.resolutions !== undefined) {
    const records = value.resolutions;
    if (!records || typeof records !== "object" || Array.isArray(records))
      throw new Error("Expected resolutions keyed by discussion CID.");
    config.resolutions = {};
    for (const [cid, record] of Object.entries(records)) {
      const { title, commit, release, releaseCommit } = (record || {}) as Record<string, unknown>;
      if (
        !isCid(cid) ||
        (title !== undefined &&
          (typeof title !== "string" ||
            !title.trim() ||
            title.length > 160 ||
            /[\x00-\x1f]/.test(title))) ||
        typeof commit !== "string" ||
        typeof releaseCommit !== "string" ||
        ![commit, releaseCommit].every(
          (id) => typeof id === "string" && /^[a-f0-9]{40}$/.test(id),
        ) ||
        typeof release !== "string" ||
        !/^[a-zA-Z0-9._+-]{1,80}$/.test(release)
      )
        throw new Error("Invalid resolution in gitcommons.json.");
      config.resolutions[cid] = { ...(title ? { title } : {}), commit, release, releaseCommit };
    }
  }
  return config;
}
export async function request(
  url: string,
  signal: AbortSignal,
  options: {
    allowMissing?: boolean;
    asText?: boolean;
    headers?: HeadersInit;
    timeout?: number;
  } = {},
) {
  const { allowMissing, asText, headers } = options;
  function unreachable(cause: unknown): never {
    if (signal.aborted) throw cause;
    throw Object.assign(new Error("Unable to reach " + new URL(url).hostname + "."), {
      unavailable: true,
      cause,
    });
  }
  let response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(options.timeout ?? 20000)]),
      headers,
      credentials: "omit",
    });
  } catch (cause) {
    unreachable(cause);
  }
  if (allowMissing && response.status === 404) return undefined;
  if (!response.ok) {
    if (
      response.status === 429 ||
      (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")
    ) {
      const error = new Error("GitHub’s anonymous request limit has been reached.");
      Object.assign(error, { rateLimited: true });
      throw error;
    }
    throw new Error(new URL(url).hostname + " returned HTTP " + response.status + ".");
  }
  // A body that stalls or breaks after the headers is a transport failure too.
  // Malformed JSON is parsed outside this handler so it stays a distinct error.
  let body;
  try {
    body = await response.text();
  } catch (cause) {
    unreachable(cause);
  }
  return asText ? body : JSON.parse(body);
}

function pilotOptions(repo: string) {
  return Object.hasOwn(examples, repo) ? { timeout: 4500 } : {};
}

export async function loadManifest(repo: string, signal: AbortSignal): Promise<Config | null> {
  if (!mirrors.length && Object.hasOwn(examples, repo))
    return { ...parseManifest(examples[repo]), example: true };
  let data;
  try {
    data = await request(
      "https://raw.githubusercontent.com/" + repo + "/HEAD/gitcommons.json",
      signal,
      { allowMissing: true, ...pilotOptions(repo) },
    );
  } catch (cause) {
    const error = cause as Error & { rateLimited?: boolean; unavailable?: boolean };
    if ((!error.unavailable && !error.rateLimited) || !Object.hasOwn(examples, repo)) throw error;
    return { ...parseManifest(examples[repo]), example: true, offline: true };
  }
  if (data !== undefined) return { ...parseManifest(data), example: false };
  if (Object.hasOwn(examples, repo)) return { ...parseManifest(examples[repo]), example: true };
  return null;
}
const lastSeen = new Map();
async function githubRecord(repo: string, field: "repository" | "commit", signal: AbortSignal) {
  if (!mirrors.length && Object.hasOwn(examples, repo)) {
    const snapshot = snapshots[repo as keyof typeof snapshots];
    return { ...snapshot[field], cachedAt: snapshot.checkedAt };
  }
  const key = repo + "/" + field;
  const suffix = field === "commit" ? "/commits?per_page=1" : "";
  try {
    const result = await request(
      "https://api.github.com/repos/" + repo + suffix,
      signal,
      pilotOptions(repo),
    );
    const record = field === "commit" ? result[0] : result;
    lastSeen.set(key, { ...record, cachedAt: new Date().toISOString() });
    return record;
  } catch (cause) {
    const error = cause as Error & { rateLimited?: boolean; unavailable?: boolean };
    const snapshot = snapshots[repo as keyof typeof snapshots];
    const cached =
      lastSeen.get(key) || (snapshot && { ...snapshot[field], cachedAt: snapshot.checkedAt });
    if ((error.rateLimited || error.unavailable) && cached) return cached;
    throw error;
  }
}
export const loadRepo = (repo: string, signal: AbortSignal): Promise<Meta> =>
  githubRecord(repo, "repository", signal);
export const loadCommit = (repo: string, signal: AbortSignal): Promise<Latest> =>
  githubRecord(repo, "commit", signal);
export function resolveReadmeRef(ref: string, repositoryRoot: string, readmePath: string) {
  // A single leading slash in a README refers to the root of the selected revision.
  if (ref.startsWith("/") && !ref.startsWith("//")) return new URL("." + ref, repositoryRoot);
  return new URL(ref, new URL(readmePath, repositoryRoot));
}

export async function loadReadme(repo: string, signal: AbortSignal): Promise<ReadmeData | null> {
  try {
    if (mirrors.length || !Object.hasOwn(examples, repo)) return await githubReadme(repo, signal);
  } catch (cause) {
    const error = cause as Error & { rateLimited?: boolean; unavailable?: boolean };
    if ((!error.unavailable && !error.rateLimited) || !Object.hasOwn(examples, repo)) throw error;
  }
  const backup =
    repo === "bitsocialnet/seedit"
      ? await import("../examples/seedit/readme.md?raw")
      : await import("../examples/5chan/readme.md?raw");
  return {
    markdown: backup.default,
    cachedAt: snapshots[repo as keyof typeof snapshots].checkedAt,
  };
}

async function githubReadme(repo: string, signal: AbortSignal) {
  const markdown = await request(
    "https://raw.githubusercontent.com/" + repo + "/HEAD/README.md",
    signal,
    { asText: true, allowMissing: true, ...pilotOptions(repo) },
  );
  if (markdown !== undefined) return { markdown };
  const html = await request("https://api.github.com/repos/" + repo + "/readme", signal, {
    headers: { Accept: "application/vnd.github.html+json" },
    asText: true,
    allowMissing: true,
  });
  return html ? { html } : null;
}
