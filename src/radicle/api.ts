/**
 * Read Radicle repositories from public seed nodes in the browser. Seeds run radicle-httpd,
 * whose JSON API (GET only) and Git smart HTTP endpoint answer any origin.
 *
 * Radicle removed httpd's write endpoints in 2024, and nodes only speak Noise over TCP, so a
 * browser can read and clone from Radicle but cannot publish to it without a Radicle node.
 */
import { services } from "../services.ts";

/**
 * Public seeds with their own servers. The first is the default and the other is its fallback. On
 * 2026-12-28 seed.radicle.at answered every request, while oak.radicle.garden went down for a while.
 */
export const SEEDS = ["seed.radicle.at", "oak.radicle.garden"];
/** Hosts that now only redirect to oak. Browser requests refuse redirects, so old links name it here. */
const MOVED = new Set([
  "seed.radicle.garden",
  "iris.radicle.garden",
  "rosa.radicle.garden",
  "iris.radicle.network",
  "rosa.radicle.network",
]);
export const currentSeed = (host: string) => (MOVED.has(host.toLowerCase()) ? "oak.radicle.garden" : host);
/** The chosen seed first, then the public ones unless settings leave them out. */
export function seedOrder() {
  const { seed, onlySeed } = services();
  if (!seed || !isSeedHost(seed)) return SEEDS;
  return [...new Set([currentSeed(seed), ...(onlySeed ? [] : SEEDS)])];
}

const RID = /^rad:z[1-9A-HJ-NP-Za-km-z]{20,60}$/;
const SHA = /^[0-9a-f]{40}$/;
export const isRid = (value: unknown): value is string => typeof value === "string" && RID.test(value);
export const isSha = (value: unknown): value is string => typeof value === "string" && SHA.test(value);
export const isSeedHost = (value: string) =>
  value.length <= 253 &&
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}(?::\d{1,5})?$/i.test(value) &&
  !/^(?:localhost|.*\.local)(?::|$)/i.test(value);

/** Accepts a RID, a radicle.network or app.radicle.xyz link, a seed's repository link, or a seed's Git URL. */
export function parseRadicleInput(input: string): { rid: string; seed?: string } | undefined {
  const value = input.trim();
  if (isRid(value)) return { rid: value };
  if (/^z[1-9A-HJ-NP-Za-km-z]{20,60}$/.test(value)) return { rid: "rad:" + value };
  try {
    const url = new URL(value);
    const git = url.pathname.match(/^\/(z[1-9A-HJ-NP-Za-km-z]{20,60})\.git\/?$/)?.[1];
    if (git)
      return url.protocol === "https:" && !url.username && !url.password && isSeedHost(url.host)
        ? { rid: "rad:" + git, seed: currentSeed(url.host) }
        : undefined;
    const rid = decodeURIComponent(url.pathname + url.hash).match(/rad:z[1-9A-HJ-NP-Za-km-z]{20,60}/)?.[0];
    if (!rid) return undefined;
    const seed = decodeURIComponent(url.pathname + url.hash).match(/\/nodes\/([^/]+)\//)?.[1];
    return { rid, ...(seed && isSeedHost(seed) ? { seed: currentSeed(seed) } : {}) };
  } catch {
    return undefined;
  }
}

export type RadAuthor = { id: string; alias?: string };
export type RadRepo = {
  rid: string;
  name: string;
  description: string;
  defaultBranch: string;
  head?: string;
  delegates: RadAuthor[];
  threshold?: number;
  seeding?: number;
  issues: Record<string, number>;
  patches: Record<string, number>;
};
export type RadTreeEntry = { name: string; path: string; oid: string; kind: "tree" | "blob" | "submodule" };
export type RadBlob = { name: string; path: string; binary: boolean; content?: string };
export type RadCommit = {
  id: string;
  summary: string;
  description: string;
  parents: string[];
  author: { name: string; email: string };
  committer: { name: string; email: string; time: number };
};
export type RadComment = {
  id: string;
  author: RadAuthor;
  body: string;
  timestamp: number;
  replyTo?: string | null;
  reactions?: { emoji: string; authors: RadAuthor[] }[];
};
export type RadIssue = {
  id: string;
  author: RadAuthor;
  title: string;
  state: { status: string; reason?: string };
  labels: string[];
  assignees: RadAuthor[];
  discussion: RadComment[];
};
export type RadReview = { id: string; author: RadAuthor; verdict?: "accept" | "reject" | null; summary?: string | null; timestamp: number };
export type RadRevision = {
  id: string;
  author: RadAuthor;
  description: string;
  base: string;
  oid: string;
  timestamp: number;
  discussions: RadComment[];
  reviews: RadReview[];
};
export type RadPatch = {
  id: string;
  author: RadAuthor;
  title: string;
  state: { status: string; revision?: string; commit?: string };
  target: string;
  labels: string[];
  merges: { author: RadAuthor; commit: string; timestamp: number; revision: string }[];
  revisions: RadRevision[];
};
type DiffLine = { line: string; type: "addition" | "deletion" | "context" };
export type RadDiff = {
  files: {
    status: string;
    path?: string;
    oldPath?: string;
    newPath?: string;
    diff?: { type: string; hunks?: { header: string; lines: DiffLine[] }[] };
  }[];
  stats?: { filesChanged: number; insertions: number; deletions: number };
};

export class RadicleError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function get<T>(seed: string, path: string, signal?: AbortSignal): Promise<T> {
  if (!isSeedHost(seed)) throw new RadicleError(0, "Invalid Radicle seed address.");
  let response: Response;
  try {
    response = await fetch("https://" + seed + "/api/v1" + path, {
      signal,
      credentials: "omit",
      redirect: "error",
      headers: { accept: "application/json" },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new RadicleError(0, seed + " is unreachable. Try another seed.");
  }
  if (response.status === 404) throw new RadicleError(404, "This seed does not have it.");
  if (response.status === 429) throw new RadicleError(429, seed + " is rate limiting requests. Wait a minute or try another seed.");
  if (!response.ok) throw new RadicleError(response.status, seed + " answered " + response.status + ". Try another seed.");
  return response.json() as Promise<T>;
}

const enc = encodeURIComponent;
const pathOf = (path: string) => path.split("/").filter(Boolean).map(enc).join("/");

type RawRepo = {
  rid: string;
  delegates?: (RadAuthor | string)[];
  threshold?: number;
  seeding?: number;
  seeds?: number;
  payloads?: Record<string, { data?: Record<string, unknown>; meta?: Record<string, unknown> } & Record<string, unknown>>;
};
export function parseRepo(raw: RawRepo): RadRepo {
  const project = raw.payloads?.["xyz.radicle.project"];
  // httpd 0.31 wraps the payload as {data, meta}; search results and older seeds may not.
  const data = (project?.data ?? project ?? {}) as Record<string, unknown>;
  const meta = (project?.meta ?? {}) as { issues?: Record<string, number>; patches?: Record<string, number>; head?: string };
  return {
    rid: raw.rid,
    name: typeof data.name === "string" ? data.name : raw.rid,
    description: typeof data.description === "string" ? data.description : "",
    defaultBranch: typeof data.defaultBranch === "string" ? data.defaultBranch : "main",
    ...(isSha(meta.head) ? { head: meta.head } : {}),
    delegates: (raw.delegates ?? []).map((d) => (typeof d === "string" ? { id: d } : d)),
    threshold: raw.threshold,
    seeding: raw.seeding ?? raw.seeds,
    issues: meta.issues ?? {},
    patches: meta.patches ?? {},
  };
}

export const radicle = {
  repo: async (seed: string, rid: string, signal?: AbortSignal) =>
    parseRepo(await get<RawRepo>(seed, "/repos/" + enc(rid), signal)),
  repos: async (seed: string, page = 0, signal?: AbortSignal) =>
    (await get<RawRepo[]>(seed, `/repos?show=all&sort=activity&page=${page}&perPage=30`, signal)).map(parseRepo),
  search: async (seed: string, q: string, signal?: AbortSignal) =>
    (await get<RawRepo[]>(seed, "/repos/search?q=" + enc(q), signal)).map(parseRepo),
  tree: (seed: string, rid: string, sha: string, path: string, signal?: AbortSignal) =>
    get<{ entries: RadTreeEntry[] }>(seed, `/repos/${enc(rid)}/tree/${sha}/${pathOf(path)}`, signal),
  blob: (seed: string, rid: string, sha: string, path: string, signal?: AbortSignal) =>
    get<RadBlob>(seed, `/repos/${enc(rid)}/blob/${sha}/${pathOf(path)}`, signal),
  readme: (seed: string, rid: string, sha: string, signal?: AbortSignal) =>
    get<RadBlob>(seed, `/repos/${enc(rid)}/readme/${sha}`, signal),
  pinned: async (seed: string, signal?: AbortSignal) =>
    (await get<RawRepo[]>(seed, "/repos?show=pinned", signal)).map(parseRepo),
  commits: (seed: string, rid: string, sha: string, page = 0, signal?: AbortSignal, perPage = 30) =>
    get<RadCommit[]>(seed, `/repos/${enc(rid)}/commits?parent=${sha}&page=${page}&perPage=${perPage}`, signal),
  commit: (seed: string, rid: string, sha: string, signal?: AbortSignal) =>
    get<{ commit: RadCommit; diff: RadDiff }>(seed, `/repos/${enc(rid)}/commits/${sha}`, signal),
  issues: (seed: string, rid: string, status: string, page = 0, signal?: AbortSignal, perPage = 30) =>
    get<RadIssue[]>(seed, `/repos/${enc(rid)}/issues?status=${enc(status)}&page=${page}&perPage=${perPage}`, signal),
  issue: (seed: string, rid: string, id: string, signal?: AbortSignal) =>
    get<RadIssue>(seed, `/repos/${enc(rid)}/issues/${id}`, signal),
  patches: (seed: string, rid: string, status: string, page = 0, signal?: AbortSignal, perPage = 30) =>
    get<RadPatch[]>(seed, `/repos/${enc(rid)}/patches?status=${enc(status)}&page=${page}&perPage=${perPage}`, signal),
  patch: (seed: string, rid: string, id: string, signal?: AbortSignal) =>
    get<RadPatch>(seed, `/repos/${enc(rid)}/patches/${id}`, signal),
  diff: async (seed: string, rid: string, base: string, oid: string, signal?: AbortSignal) =>
    (await get<{ diff: RadDiff }>(seed, `/repos/${enc(rid)}/diff/${base}/${oid}`, signal)).diff,
  rawUrl: (seed: string, rid: string, sha: string, path: string) =>
    `https://${seed}/raw/${enc(rid)}/${sha}/${pathOf(path)}`,
};

/** Runs a read on each seed in turn until one answers. For pages that do not name a seed. */
export async function onSeed<T>(read: (seed: string, signal: AbortSignal) => Promise<T>, signal: AbortSignal) {
  let missing = 0;
  const seeds = seedOrder();
  for (const seed of seeds) {
    signal.throwIfAborted();
    try {
      const attempt = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
      const value = await read(seed, attempt);
      attempt.throwIfAborted();
      return { seed, value };
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof RadicleError && error.status === 404) missing++;
    }
  }
  throw missing === seeds.length
    ? new RadicleError(404, "None of your seeds has this repository.")
    : new RadicleError(0, "No Radicle seed answered. Choose a seed or try again.");
}

export type Directory = { seed?: string; query: string; page: number; view: "featured" | "active" };
// Try another seed only for the anonymous landing page. A typed search,
// selected host, repository or page number always stays on one seed.
export async function exploreDirectory({ seed, query, page, view }: Directory, signal: AbortSignal) {
  const read = async (host: string, signal: AbortSignal) =>
    query
      ? radicle.search(host, query, signal)
      : view === "featured"
        ? radicle.pinned(host, signal)
        : radicle.repos(host, page, signal);
  if (seed || query || page) {
    const host = seed ?? seedOrder()[0];
    return { seed: host, rows: await read(host, signal) };
  }
  const { seed: host, value: rows } = await onSeed(read, signal);
  return { seed: host, rows };
}

/** A unified diff for the existing Diff view. */
export function unifiedDiff(diff: RadDiff) {
  return diff.files
    .map((file) => {
      const from = file.oldPath ?? file.path ?? file.newPath ?? "";
      const to = file.newPath ?? file.path ?? from;
      const head = `diff ${file.status} ${to}\n--- a/${from}\n+++ b/${to}\n`;
      if (file.diff?.type !== "plain") return head + "(binary or empty)\n";
      return (
        head +
        (file.diff.hunks ?? [])
          .map(
            (hunk) =>
              hunk.header.trimEnd() +
              "\n" +
              hunk.lines
                .map((l) => (l.type === "addition" ? "+" : l.type === "deletion" ? "-" : " ") + l.line.replace(/\n$/, ""))
                .join("\n"),
          )
          .join("\n")
      );
    })
    .join("\n");
}

export const shortDid = (id: string) => id.replace(/^did:key:/, "").slice(0, 10) + "…";
export const authorName = (author?: RadAuthor) => author?.alias || (author ? shortDid(author.id) : "unknown");
