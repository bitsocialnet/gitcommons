import type { Config } from "./types.ts";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  useCommunity,
  useFeed,
  useComment,
  useReplies,
  resolveReplySortType,
  getAvailableReplySortTypes,
  isFlatSortType,
} from "@bitsocial/bitsocial-react-hooks";
import {
  doesCommentMatchCommunityRef,
  doesReplyMatchParentCommunity,
} from "@bitsocial/bitsocial-react-hooks/dist/lib/community-ref.js";
import { fromPeer, isProjectPost, isProjectReply } from "./comments.ts";
import Composer from "./composer.tsx";
import { Thread, Topics } from "./thread-views.tsx";
import { seeditUrl } from "./project.ts";

type PeerProps = Pick<Config, "resolutions"> & { repo: string; address: string; cid?: string };
type FeedProps = PeerProps & {
  identifier: { name: string } | { publicKey: string };
  community: ReturnType<typeof useCommunity>;
};
function PeerTopics({ resolutions, repo, address, identifier, community }: FeedProps) {
  const communities = useMemo(() => [identifier], [identifier]);
  const feed = useFeed({ communities, sortType: "new", postsPerPage: 20 });
  const rows = feed.updatedFeed.length ? feed.updatedFeed : feed.feed;
  if (feed.communityKeysWithUnavailableSort.length)
    return (
      <p className="notice">
        This community does not publish a newest-first feed.{" "}
        <a href={seeditUrl(address)}>Open in Seedit</a>
      </p>
    );
  if (!rows.length && (community.firstLoadFailed || !community.updatedAt || feed.hasMore)) {
    return (
      <p role="status" className="notice">
        {community.firstLoadFailed
          ? "Waiting for a reachable community peer."
          : "Connecting to community peers…"}{" "}
        <a href={seeditUrl(address)} target="_blank" rel="noreferrer">
          Open in Seedit
        </a>
      </p>
    );
  }
  const posts = rows
    .filter((row) => doesCommentMatchCommunityRef(row, identifier, community))
    .map((row) => fromPeer(row, address))
    .filter((p) => isProjectPost(p, address) && !p.hidden);
  return (
    <Topics
      resolutions={resolutions}
      repo={repo}
      address={address}
      posts={posts}
      more={feed.hasMore ? feed.loadMore : null}
    />
  );
}
function PeerThread({
  resolutions,
  repo,
  address,
  identifier,
  community,
  cid,
}: FeedProps & { cid: string }) {
  const comment = useComment({ community: identifier, commentCid: cid });
  const belongs = comment.timestamp && doesCommentMatchCommunityRef(comment, identifier, community);
  const flatSort =
    resolveReplySortType(comment, "oldFlat") ??
    getAvailableReplySortTypes(comment).find(isFlatSortType);
  const sortType =
    flatSort ?? resolveReplySortType(comment, "old") ?? resolveReplySortType(comment);
  const result = useReplies({
    comment: belongs ? comment : undefined,
    sortType,
    flat: true,
    streamPage: true,
    validateOptimistically: false,
  });
  const [refreshError, setRefreshError] = useState("");
  const refresh = useCallback(async () => {
    setRefreshError("");
    try {
      await comment.refresh();
    } catch {
      setRefreshError("The thread could not refresh. Try again when a peer is reachable.");
    }
  }, [comment.refresh]);
  useEffect(() => {
    if (!comment.timestamp) return;
    const visible = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", visible);
    return () => window.removeEventListener("focus", visible);
  }, [comment.timestamp, refresh]);
  if (!comment.timestamp)
    return (
      <p role="status" className="notice">
        {refreshError ||
          (comment.state === "failed"
            ? "Peers could not load this thread."
            : "Loading thread from peers…")}{" "}
        <button onClick={refresh}>Refresh</button>
      </p>
    );
  const post = fromPeer(comment, address);
  if (!belongs && !community.updatedAt)
    return <p className="notice">Checking the thread’s community…</p>;
  if (!belongs || !isProjectPost(post, address, cid))
    return <p className="notice">This thread does not belong to this project community.</p>;
  const rows = result.updatedReplies.length ? result.updatedReplies : result.replies;
  const replies = rows
    .filter((row) => doesReplyMatchParentCommunity(row, comment, community))
    .map((row) => fromPeer(row, address))
    .filter((r) => isProjectReply(r, post));
  return (
    <>
      {refreshError && (
        <p className="notice" role="alert">
          {refreshError}
        </p>
      )}
      <Thread
        repo={repo}
        resolution={resolutions?.[post.cid]}
        composer={
          !post.hidden &&
          !post.locked && (
            <Composer repo={repo} address={address} parent={post.cid} refresh={refresh} />
          )
        }
        post={post}
        replies={replies}
        nestedPagesMissing={!flatSort && replies.some((reply) => reply.hasUnloadedReplies)}
        more={result.hasMore ? result.loadMore : null}
        refresh={refresh}
      />
    </>
  );
}
export default function PeerReader({ resolutions, repo, address, cid }: PeerProps) {
  const identifier = useMemo(
    () => (address.includes(".") ? { name: address } : { publicKey: address }),
    [address],
  );
  const community = useCommunity({ community: identifier });
  return cid ? (
    <PeerThread
      resolutions={resolutions}
      repo={repo}
      address={address}
      identifier={identifier}
      community={community}
      cid={cid}
    />
  ) : (
    <>
      <Composer repo={repo} address={address} />
      <PeerTopics
        resolutions={resolutions}
        repo={repo}
        address={address}
        identifier={identifier}
        community={community}
      />
    </>
  );
}
