import type { Commit } from "./types.ts";
import { commitHref, hasProject } from "./project.ts";
import { loadHistory, loadMirrorProject } from "./snapshot.ts";
import { authorName, isRid, onSeed, radicle } from "./radicle/api.ts";
import { radHref } from "./radicle/route.ts";
import type { Star } from "./stars.ts";

export type Entry = {
  star: Star;
  kind: "commit" | "issue" | "patch";
  title: string;
  by: string;
  /** Milliseconds. */
  at: number;
  href: string;
  /** Commits folded into this row, beyond the one shown. */
  more?: number;
  /** The author's clock was ahead, so the real time is not known. */
  undated?: true;
};
export type Feed = {
  entries: Entry[];
  failed: { star: Star; error: string }[];
  /** Repositories that have not answered yet. */
  waiting: number;
};

const PER_KIND = 10;
const LIMIT = 80;
const TOGETHER = 4;
/** Longest wait for one repository, so a seed that stops answering cannot hold up the rest. */
const PATIENCE = 12000;
/** Small differences between clocks are normal. */
const CLOCK_SKEW = 600000;

async function radicleEntries(star: Star, signal: AbortSignal): Promise<Entry[]> {
  const { seed, value: repo } = await onSeed((host, s) => radicle.repo(host, star.id, s), signal);
  // Seeds sometimes report zero issues and patches for a repository that has many. Ask anyway.
  const [commits, issues, patches] = await Promise.all([
    repo.head ? radicle.commits(seed, star.id, repo.head, 0, signal, PER_KIND) : [],
    radicle.issues(seed, star.id, "open", 0, signal, PER_KIND),
    radicle.patches(seed, star.id, "open", 0, signal, PER_KIND),
  ]);
  return [
    ...commits.map((commit) => ({
      star,
      kind: "commit" as const,
      title: commit.summary,
      by: commit.author.name,
      at: commit.committer.time * 1000,
      href: radHref(seed, star.id, "history", commit.id),
    })),
    ...issues.map((issue) => ({
      star,
      kind: "issue" as const,
      title: issue.title,
      by: authorName(issue.author),
      at: (issue.discussion[0]?.timestamp ?? 0) * 1000,
      href: radHref(seed, star.id, "issues", issue.id),
    })),
    ...patches.map((patch) => ({
      star,
      kind: "patch" as const,
      title: patch.title,
      by: authorName(patch.author),
      at: (patch.revisions[0]?.timestamp ?? 0) * 1000,
      href: radHref(seed, star.id, "patches", patch.id),
    })),
  ];
}

async function projectEntries(star: Star, signal: AbortSignal): Promise<Entry[]> {
  if (!hasProject(star.id)) throw new Error("This project is not in this copy of GitCommons.");
  const { head } = await loadMirrorProject(star.id, signal);
  const { commits } = await loadHistory(
    JSON.stringify([star.id, head.sha, head.sha, "", 1]),
    signal,
  );
  return (commits as Commit[]).slice(0, PER_KIND).map((commit) => ({
    star,
    kind: "commit",
    title: commit.subject,
    by: commit.author,
    at: Date.parse(commit.date),
    href: commitHref(star.id, commit.sha),
  }));
}

/**
 * Newest first. A repository's commits from one day share a row, so a busy project cannot fill the
 * page. Dates come from other people's computers: one set in the future goes last, never on top.
 */
export function arrange(entries: Entry[], now = Date.now()) {
  const rows: Entry[] = [];
  const days = new Map<string, Entry>();
  const dated = entries
    .filter(({ at }) => Number.isFinite(at) && at > 0)
    .map((entry) => ({
      ...entry,
      at: Math.min(entry.at, now),
      ...(entry.at > now + CLOCK_SKEW && { undated: true as const }),
    }));
  const order = (entry: Entry) => (entry.undated ? 0 : entry.at);
  for (const entry of dated.sort((a, b) => order(b) - order(a))) {
    if (entry.kind === "commit" && !entry.undated) {
      const day = entry.star.id + " " + new Date(entry.at).toDateString();
      const first = days.get(day);
      if (first) {
        first.more = (first.more ?? 0) + 1;
        continue;
      }
      days.set(day, entry);
    }
    rows.push(entry);
  }
  return rows.slice(0, LIMIT);
}

/**
 * Reads every starred repository from its seed or snapshot and reports after each one. A repository
 * that fails or hangs does not hide the rest.
 */
export async function loadFeed(
  list: Star[],
  signal: AbortSignal,
  report?: (feed: Feed) => void,
  patience = PATIENCE,
): Promise<Feed> {
  const queue = [...list];
  const entries: Entry[] = [];
  const failed: Feed["failed"] = [];
  let waiting = queue.length;
  const feed = (): Feed => ({ entries: arrange(entries), failed: [...failed], waiting });
  async function work() {
    for (let star = queue.shift(); star; star = queue.shift()) {
      const attempt = AbortSignal.any([signal, AbortSignal.timeout(patience)]);
      try {
        const read = isRid(star.id) ? radicleEntries : projectEntries;
        entries.push(...(await read(star, attempt)));
      } catch (error) {
        signal.throwIfAborted();
        failed.push({ star, error: error instanceof Error ? error.message : String(error) });
      }
      waiting--;
      report?.(feed());
    }
  }
  await Promise.all(Array.from({ length: TOGETHER }, work));
  return feed();
}
