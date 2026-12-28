/**
 * Read Radicle repositories from public seed nodes in the browser. Seeds run radicle-httpd,
 * whose JSON API (GET only) and Git smart HTTP endpoint answer any origin.
 *
 * Radicle removed httpd's write endpoints in 2024, and nodes only speak Noise over TCP, so a
 * browser can read and clone from Radicle but cannot publish to it without a Radicle node.
 */
export const DEFAULT_SEED = "seed.radicle.garden";
/**
 * Public seeds checked on 2026-12-28. The .garden and .network hosts all redirect to oak, so they
 * fail together. seed.radicle.at answers from its own server and stays second as the real fallback.
 */
export const SEEDS = [
  "seed.radicle.garden",
  "seed.radicle.at",
  "oak.radicle.garden",
  "iris.radicle.network",
  "rosa.radicle.network",
];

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
        ? { rid: "rad:" + git, seed: url.host }
        : undefined;
    const rid = decodeURIComponent(url.pathname + url.hash).match(/rad:z[1-9A-HJ-NP-Za-km-z]{20,60}/)?.[0];
    if (!rid) return undefined;
    const seed = decodeURIComponent(url.pathname + url.hash).match(/\/nodes\/([^/]+)\//)?.[1];
    return { rid, ...(seed && isSeedHost(seed) ? { seed } : {}) };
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
  commits: (seed: string, rid: string, sha: string, page = 0, signal?: AbortSignal) =>
    get<RadCommit[]>(seed, `/repos/${enc(rid)}/commits?parent=${sha}&page=${page}&perPage=30`, signal),
  issues: (seed: string, rid: string, status: string, page = 0, signal?: AbortSignal) =>
    get<RadIssue[]>(seed, `/repos/${enc(rid)}/issues?status=${enc(status)}&page=${page}&perPage=30`, signal),
  issue: (seed: string, rid: string, id: string, signal?: AbortSignal) =>
    get<RadIssue>(seed, `/repos/${enc(rid)}/issues/${id}`, signal),
  patches: (seed: string, rid: string, status: string, page = 0, signal?: AbortSignal) =>
    get<RadPatch[]>(seed, `/repos/${enc(rid)}/patches?status=${enc(status)}&page=${page}&perPage=30`, signal),
  patch: (seed: string, rid: string, id: string, signal?: AbortSignal) =>
    get<RadPatch>(seed, `/repos/${enc(rid)}/patches/${id}`, signal),
  diff: async (seed: string, rid: string, base: string, oid: string, signal?: AbortSignal) =>
    (await get<{ diff: RadDiff }>(seed, `/repos/${enc(rid)}/diff/${base}/${oid}`, signal)).diff,
  rawUrl: (seed: string, rid: string, sha: string, path: string) =>
    `https://${seed}/raw/${enc(rid)}/${sha}/${pathOf(path)}`,
};

// Try another seed only for the anonymous landing page. A typed search,
// selected host, repository or page number always stays on one seed.
export async function exploreDirectory(
  { seed, query, page }: { seed?: string; query: string; page: number },
  signal: AbortSignal,
) {
  if (seed || query || page) {
    const host = seed ?? DEFAULT_SEED;
    const rows = query ? await radicle.search(host, query, signal) : await radicle.repos(host, page, signal);
    return { seed: host, rows };
  }
  for (const host of SEEDS) {
    signal.throwIfAborted();
    try {
      const attempt = AbortSignal.any([signal, AbortSignal.timeout(3000)]);
      const rows = await radicle.repos(host, 0, attempt);
      attempt.throwIfAborted();
      return { seed: host, rows };
    } catch {
      signal.throwIfAborted();
    }
  }
  throw new RadicleError(0, "No public seed returned a repository list. Choose a seed or try again.");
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
