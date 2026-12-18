import type { Mirror, Route, Revision } from "./types.ts";
import React from "react";
import { CircleDot, GitPullRequest } from "lucide-react";
import { mirrorHref } from "./project.ts";

function identity(value: string) {
  return value?.replace(/^did:key:/, "").slice(0, 12) + "…";
}

export function Diff({ diff }: { diff: string }) {
  return (
    <pre aria-label="Changes">
      {diff
        .trimEnd()
        .split("\n")
        .map((line, index) => (
          <span
            key={index}
            className={line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : ""}
          >
            {line || " "}
          </span>
        ))}
    </pre>
  );
}
function Changes({ revision }: { revision: Revision }) {
  return (
    <section className="changes">
      <h3>
        Revision <code>{revision.oid.slice(0, 8)}</code>
      </h3>
      <p>{revision.body}</p>
      <Diff diff={revision.diff} />
      {revision.reviews.map((review) => (
        <div className="review" key={review.author}>
          <strong title={review.author}>{identity(review.author)}</strong> ·{" "}
          {review.verdict === "accept"
            ? "Approved"
            : review.verdict === "reject"
              ? "Requested changes"
              : "Reviewed"}
          <p>{review.body}</p>
        </div>
      ))}
    </section>
  );
}

export default function Collaboration({ route, mirror }: { route: Route; mirror: Mirror }) {
  const { tab, id, repo } = route;
  const issue = tab === "issues";
  const Icon = issue ? CircleDot : GitPullRequest;
  const items = issue ? mirror.issues : mirror.patches;
  const base = "#/" + repo + "/" + tab;
  if (!items) return <p className="notice">This mirror has no Radicle collaboration records.</p>;
  const item = items.find((row) => row.id === id);
  if (id && !item) return <p className="notice">This record is outside the snapshot.</p>;
  return (
    <>
      <div className="section-bar">
        {id ? <a href={base}>← All {tab}</a> : <h2>{issue ? "Issues" : "Patches"}</h2>}
        <small>{mirror.demo ? "Local two-peer demo" : "Radicle snapshot"}</small>
      </div>
      {item ? (
        <article className="thread">
          <h2>{item.title}</h2>
          <p className="byline">
            {item.status} · <code>{item.id.slice(0, 8)}</code>
            {item.author && <span title={item.author}> · {identity(item.author)}</span>}
          </p>
          {item.comments?.map((comment, index) => (
            <div key={index} className="review">
              <strong title={comment.author}>{identity(comment.author)}</strong>
              <p className="post-text">{comment.body}</p>
            </div>
          ))}
          {item.revisions?.map((rev, index) => (
            <Changes key={index} revision={rev} />
          ))}
          {item.commit && (
            <a href={mirrorHref(repo, "files", item.commit)}>
              Browse merged commit {item.commit.slice(0, 8)}
            </a>
          )}
          {mirror.demo && (
            <p>
              <a
                href={
                  "#/" +
                  repo +
                  "/" +
                  (issue ? "patches" : "issues") +
                  "/" +
                  (issue ? mirror.patches : mirror.issues)?.[0]?.id
                }
              >
                {issue ? "View the merged patch" : "View the resolved issue"} →
              </a>
            </p>
          )}
        </article>
      ) : items.length ? (
        <ul className="topics">
          {items.map((row) => (
            <li key={row.id}>
              <a href={base + "/" + row.id}>
                <Icon size={18} />
                <span className="topic-text">
                  <strong>{row.title}</strong>
                  <small>
                    {row.status} · {row.id.slice(0, 8)}
                  </small>
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="notice">No {tab} in this snapshot.</p>
      )}
    </>
  );
}
