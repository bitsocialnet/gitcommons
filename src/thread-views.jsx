import React from "react";
import { ArrowUpRight, MessageCircle, MessagesSquare, RefreshCw } from "lucide-react";
import { safeLink } from "./comments.js";
import { seeditUrl } from "./project.js";

const date = (seconds) =>
  seconds
    ? new Date(seconds * 1000).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "";
const authorName = (value) =>
  !value
    ? "Anonymous"
    : /^12D3KooW/.test(value)
      ? value.slice(0, 8) + "…" + value.slice(-5)
      : value;
const discussionTitle = (post) =>
  post.title || post.content?.slice(0, 110) || "Untitled discussion";

export function Topics({ repo, address, posts, more, nextLabel = "More discussions" }) {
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
function Body({ comment }) {
  const href = safeLink(comment.link);
  return (
    <>
      {comment.hidden ? (
        <p className="muted">This contribution is unavailable.</p>
      ) : (
        <>
          {comment.content && <p className="post-text">{comment.content}</p>}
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
export function Thread({ post, replies, more, refresh, nestedPagesMissing }) {
  return (
    <article className="thread">
      <h2>{discussionTitle(post)}</h2>
      <p className="byline">
        {authorName(post.author)} <span>·</span> {date(post.timestamp)}
      </p>
      <Body comment={post} />
      <div className="thread-actions">
        {!post.hidden && (
          <a
            className="primary"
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
      <h3>Replies</h3>
      {replies.length ? (
        <ol className="reply-list">
          {replies.map((reply) => (
            <li key={reply.cid}>
              <div className="byline">
                <strong>{authorName(reply.author)}</strong> <span>·</span> {date(reply.timestamp)}
                {reply.depth > 1 && <small> · Nested reply</small>}
              </div>
              <Body comment={reply} />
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
