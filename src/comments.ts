import { isCid } from "./project.ts";

import type { Comment } from "@bitsocial/bitsocial-react-hooks";
export type Post = {
  cid: string;
  community: string;
  root: string;
  depth: number;
  title?: string;
  content?: string | null;
  link?: string | null;
  hidden: boolean;
  locked: boolean;
  author?: string | null;
  timestamp: number;
  replyCount: number;
  hasUnloadedReplies: boolean;
};
function hasUnloadedReplies(row: Comment) {
  const pages: { nextCid?: string }[] = Object.values(row.replies?.pages ?? {});
  return (
    Object.keys(row.replies?.pageCids ?? {}).length > 0 ||
    pages.some((page) => page?.nextCid) ||
    (pages.length === 0 && row.replyCount > 0)
  );
}

export function fromPeer(row: Comment, address: string): Post {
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
export function isProjectPost(post: Post, address: string, cid = post.cid) {
  return (
    isCid(cid) &&
    post.cid === cid &&
    post.community === address &&
    post.depth === 0 &&
    post.root === cid
  );
}
export const isProjectReply = (reply: Post, post: Post) =>
  isCid(reply.cid) &&
  reply.depth > 0 &&
  reply.root === post.cid &&
  reply.community === post.community;

export function safeLink(href?: string | null) {
  if (!href) return;
  try {
    const url = new URL(href);
    if (["https:", "http:"].includes(url.protocol)) return url.href;
  } catch {
    /* Text posts may have no link. */
  }
}
