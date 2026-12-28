import { useEffect, useState } from "react";
import { CircleDot, GitCommitHorizontal, GitPullRequest, Star as StarIcon } from "lucide-react";
import { mirrorHref } from "./project.ts";
import { Notice, useResource } from "./resource.tsx";
import { StarButton } from "./star-button.tsx";
import { loadFeed, type Entry } from "./feed.ts";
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
            <time
              dateTime={new Date(entry.at).toISOString()}
              title={new Date(entry.at).toLocaleString()}
            >
              {ago(entry.at)}
            </time>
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
  const result = useResource(loadFeed, JSON.stringify(list.map(({ id, name }) => ({ id, name }))));
  const feed = result.data;
  useEffect(() => {
    if (feed?.entries.length) markSeen();
  }, [feed]);
  if (!feed || result.error)
    return <Notice resource={result} loading="Reading your starred repositories…" />;
  return (
    <>
      {feed.entries.length ? (
        <ul className="topics feed">
          {feed.entries.map((entry) => (
            <Item key={entry.href} entry={entry} fresh={seen !== undefined && entry.at > seen} />
          ))}
        </ul>
      ) : (
        !feed.failed.length && <p className="notice">No activity yet.</p>
      )}
      {feed.failed.length > 0 && (
        <p className="notice" role="status">
          Could not read {feed.failed.map(({ star }) => star.name).join(", ")}.{" "}
          <button onClick={result.retry}>Try again</button>
        </p>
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
              <p>Stars stay in this browser. Nobody else can see them, and they are not counted.</p>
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
