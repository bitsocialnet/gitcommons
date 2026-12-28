import { useEffect, useRef, useState } from "react";
import { CircleDot, GitCommitHorizontal, GitPullRequest, Star as StarIcon } from "lucide-react";
import { mirrorHref } from "./project.ts";
import { StarButton } from "./star-button.tsx";
import { arrange, loadFeed, type Entry, type Feed } from "./feed.ts";
import { lastSeen, markSeen, useStars, type Star } from "./stars.ts";
import { isRid } from "./radicle/api.ts";
import { radLink } from "./radicle/route.ts";

const starHref = ({ id }: Star) => (isRid(id) ? radLink(id) : mirrorHref(id));
const icons = { commit: GitCommitHorizontal, issue: CircleDot, patch: GitPullRequest };
const verbs = { commit: "committed to", issue: "opened an issue in", patch: "proposed a patch to" };
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
function ago(at: number, now = Date.now()) {
  const minutes = Math.round((at - now) / 60000);
  if (minutes > -60) return relative.format(minutes, "minute");
  if (minutes > -1440) return relative.format(Math.round(minutes / 60), "hour");
  if (minutes > -43200) return relative.format(Math.round(minutes / 1440), "day");
  return new Date(at).toLocaleDateString(undefined, { dateStyle: "medium" });
}

function Item({ entry, fresh }: { entry: Entry; fresh: boolean }) {
  const Icon = icons[entry.kind];
  return (
    <li>
      <a href={entry.href}>
        <Icon size={18} aria-hidden />
        <span className="topic-text">
          <strong>
            {entry.title || "Untitled"}
            {fresh && <span className="new-mark">New</span>}
          </strong>
          <small>
            {entry.by} {verbs[entry.kind]} {entry.star.name} ·{" "}
            {entry.undated ? (
              "dated in the future"
            ) : (
              <time
                dateTime={new Date(entry.at).toISOString()}
                title={new Date(entry.at).toLocaleString()}
              >
                {ago(entry.at)}
              </time>
            )}
            {entry.more ? " · " + entry.more + " more that day" : ""}
          </small>
        </span>
      </a>
    </li>
  );
}

function Activity({ list }: { list: Star[] }) {
  // Read once, so rows stay marked until the next visit.
  const [seen] = useState(lastSeen);
  // The repositories being read now, and the rows from those already read.
  const [batch, setBatch] = useState(list);
  const [kept, setKept] = useState<Entry[]>([]);
  const [feed, setFeed] = useState<Feed>({ entries: [], failed: [], waiting: list.length });
  const { waiting, failed } = feed;
  function read(next: Star[]) {
    setKept([...kept, ...feed.entries]);
    setFeed({ entries: [], failed: [], waiting: next.length });
    setBatch(next);
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    loadFeed(batch, signal, (next) => !signal.aborted && setFeed(next)).then(
      ({ entries }) => {
        if (entries.length && !signal.aborted) markSeen();
      },
      () => {
        /* Only leaving the page stops the whole read. */
      },
    );
    return () => controller.abort();
  }, [batch]);
  // A star added in another tab.
  const known = useRef(new Set(list.map(({ id }) => id)));
  useEffect(() => {
    const added = list.filter(({ id }) => !known.current.has(id));
    if (waiting || !added.length) return;
    for (const { id } of added) known.current.add(id);
    read([...added, ...failed.map(({ star }) => star)]);
  });
  // Removing a star here also removes its rows.
  const entries = arrange([...kept, ...feed.entries]).filter(({ star }) =>
    list.some(({ id }) => id === star.id),
  );
  return (
    <>
      {entries.length > 0 && (
        <ul className="topics feed">
          {entries.map((entry) => (
            <Item
              key={entry.href}
              entry={entry}
              fresh={seen !== undefined && !entry.undated && entry.at > seen}
            />
          ))}
        </ul>
      )}
      {waiting > 0 ? (
        <p className="notice" role="status">
          {entries.length ? "Reading more repositories…" : "Reading your starred repositories…"}
        </p>
      ) : failed.length > 0 ? (
        <p className="notice" role="status">
          Could not read {failed.map(({ star }) => star.name).join(", ")}.{" "}
          <button onClick={() => read(failed.map(({ star }) => star))}>Try again</button>
        </p>
      ) : (
        !entries.length && <p className="notice">No activity yet.</p>
      )}
    </>
  );
}

export function Starred() {
  const list = useStars();
  useEffect(() => {
    document.title = "Starred · GitCommons";
  }, []);
  return (
    <main className="workspace">
      <header className="page-head">
        <h1>Starred</h1>
        <p>New commits, issues and patches from repositories you star.</p>
      </header>
      {list.length ? (
        <div className="columns">
          <section className="reader" aria-label="Activity">
            <Activity list={list} />
          </section>
          <aside>
            <section>
              <h2>
                <StarIcon size={17} aria-hidden /> Repositories
              </h2>
              <ul className="starred-list">
                {list.map((star) => (
                  <li key={star.id}>
                    <a href={starHref(star)}>{star.name}</a>
                    <StarButton star={star} compact />
                  </li>
                ))}
              </ul>
              <p>
                Stars are saved in this browser, not published or counted. Radicle seeds see which
                repositories you ask them for.
              </p>
            </section>
          </aside>
        </div>
      ) : (
        <div className="reader empty-stars">
          <p>
            You have no stars yet. Star a repository to follow it here without an account. Stars
            stay in this browser.
          </p>
          <a className="primary" href="#/explore">
            Explore repositories
          </a>
        </div>
      )}
    </main>
  );
}
