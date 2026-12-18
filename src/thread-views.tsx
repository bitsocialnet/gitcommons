import type { Config, Resolution as Release } from "./types.ts";
import React from "react";
import { ArrowUpRight, MessageCircle, MessagesSquare, RefreshCw } from "lucide-react";
import { safeLink } from "./comments.ts";
import { mirrorHref, hasProject, seeditUrl } from "./project.ts";

import type { Post } from "./comments.ts";
const date = (seconds: number) =>
  seconds
    ? new Date(seconds * 1000).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";
const authorName = (value?: string | null) =>
  !value
    ? "Anonymous"
    : /^12D3KooW/.test(value)
      ? value.slice(0, 8) + "…" + value.slice(-5)
      : value;
const discussionTitle = (post: Post) =>
  post.title || post.content?.slice(0, 110) || "Untitled discussion";

export function Topics({
  resolutions,
  repo,
  address,
  posts,
  more,
  nextLabel = "More discussions",
}: Pick<Config, "resolutions"> & {
  repo: string;
  address: string;
  posts: Post[];
  more: (() => void) | null;
  nextLabel?: string;
}) {
  return (
    <>
      {posts.length ? (
        <ul className="topics">
          {posts.map((post) => (
            <li key={post.cid}>
              <a href={"#/" + repo + "/discussions/" + address + "/" + post.cid}>
                <MessageCircle size={19} className="topic-icon" />
                <span className="topic-text">
                  <strong>{discussionTitle(post)}</strong>
                  <small>
                    {authorName(post.author)} <span>·</span> {date(post.timestamp)}
                    {resolutions?.[post.cid] && (
                      <strong className="shipped">
                        {" "}
                        · Shipped in {resolutions[post.cid].release}
                      </strong>
                    )}
                  </small>
                </span>
                <span className="replies-count" aria-label={(post.replyCount || 0) + " replies"}>
                  <MessagesSquare size={15} />
                  {post.replyCount || 0}
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p className="notice">No discussions here yet.</p>
      )}
      {more && (
        <button className="more" onClick={more}>
          {nextLabel}
        </button>
      )}
    </>
  );
}
function Body({ comment, repo }: { comment: Post; repo: string }) {
  const link = comment.content?.split("\n").at(-1);
  const patch =
    hasProject(repo) &&
    link?.startsWith("#/" + repo + "/patches/share/") &&
    /^[A-Za-z0-9_-]{1,32000}$/.test(link.slice(("#/" + repo + "/patches/share/").length));
  const href = safeLink(comment.link);
  return (
    <>
      {comment.hidden ? (
        <p className="muted">This contribution is unavailable.</p>
      ) : (
        <>
          {patch ? (
            <>
              <p className="post-text">{comment.content?.slice(0, -link!.length)}</p>
              <a href={link} className="primary">
                Review patch
              </a>
            </>
          ) : (
            comment.content && <p className="post-text">{comment.content}</p>
          )}
          {href && (
            <a className="body-link" href={href} target="_blank" rel="noreferrer">
              {href}
            </a>
          )}
        </>
      )}
    </>
  );
}
function Resolution({ repo, resolution }: { repo: string; resolution: Release }) {
  const { commit, release, releaseCommit } = resolution;
  const link = (sha: string) =>
    hasProject(repo)
      ? mirrorHref(repo, "history", sha)
      : "https://github.com/" + repo + "/commit/" + sha;
  return (
    <div className="resolution">
      <strong>
        Shipped in <a href={link(releaseCommit)}>{release}</a>
      </strong>
      <a href={link(commit)}>
        Implementation · <code>{commit.slice(0, 8)}</code> →
      </a>
    </div>
  );
}

export function Thread({
  repo,
  resolution,
  composer,
  post,
  replies,
  more,
  refresh,
  nestedPagesMissing,
}: {
  repo: string;
  resolution?: Release;
  composer: React.ReactNode;
  post: Post;
  replies: Post[];
  more: (() => void) | null;
  refresh: () => void;
  nestedPagesMissing: boolean;
}) {
  return (
    <article className="thread">
      <h2>{discussionTitle(post)}</h2>
      <p className="byline">
        {authorName(post.author)} <span>·</span> {date(post.timestamp)}
      </p>
      <Body repo={repo} comment={post} />
      {resolution && !post.hidden && <Resolution repo={repo} resolution={resolution} />}
      <div className="thread-actions">
        {!post.hidden && (
          <a
            className="subtle"
            href={seeditUrl(post.community, post.cid)}
            target="_blank"
            rel="noreferrer"
          >
            {post.locked ? "Open in Seedit" : "Reply in Seedit"} <ArrowUpRight size={15} />
          </a>
        )}
        {refresh && (
          <button className="subtle" onClick={refresh}>
            <RefreshCw size={14} /> Refresh
          </button>
        )}
      </div>
      {composer}
      <h3>Replies</h3>
      {replies.length ? (
        <ol className="reply-list">
          {replies.map((reply) => (
            <li key={reply.cid}>
              <div className="byline">
                <strong>{authorName(reply.author)}</strong> <span>·</span> {date(reply.timestamp)}
                {reply.depth > 1 && <small> · Nested reply</small>}
              </div>
              <Body repo={repo} comment={reply} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">
          {post.replyCount > 0 ? "Waiting for replies from this source." : "No replies yet."}
        </p>
      )}
      {nestedPagesMissing && (
        <p className="notice">
          Some nested replies are on separate pages.{" "}
          <a href={seeditUrl(post.community, post.cid)} target="_blank" rel="noreferrer">
            View the full thread in Seedit
          </a>
        </p>
      )}
      {more && (
        <button className="more" onClick={more}>
          Load more replies
        </button>
      )}
    </article>
  );
}
