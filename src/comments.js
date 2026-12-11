import { isCid } from "./project.js";

function hasUnloadedReplies(row) {
  const pages = Object.values(row.replies?.pages ?? {});
  return (
    Object.keys(row.replies?.pageCids ?? {}).length > 0 ||
    pages.some((page) => page?.nextCid) ||
    (pages.length === 0 && row.replyCount > 0)
  );
}

export function fromPeer(row, address) {
  const hidden = !!(row.deleted || row.removed || row.pendingApproval);
  return {
    cid: row.cid,
    community: address,
    root: row.postCid || row.cid,
    depth: row.depth,
    title: hidden ? "Unavailable discussion" : row.title,
    content: hidden ? null : row.content,
    link: hidden ? null : row.link,
    hidden,
    locked: !!row.locked,
    author: hidden ? null : row.author?.displayName || row.author?.address,
    timestamp: row.timestamp,
    replyCount: row.replyCount,
    hasUnloadedReplies: row.depth > 0 && hasUnloadedReplies(row),
  };
}
export function isProjectPost(post, address, cid = post.cid) {
  return (
    isCid(cid) &&
    post.cid === cid &&
    post.community === address &&
    post.depth === 0 &&
    post.root === cid
  );
}
export const isProjectReply = (reply, post) =>
  isCid(reply.cid) &&
  reply.depth > 0 &&
  reply.root === post.cid &&
  reply.community === post.community;

export function safeLink(href) {
  try {
    const url = new URL(href);
    if (["https:", "http:"].includes(url.protocol)) return url.href;
  } catch {
    /* Text posts may have no link. */
  }
}
