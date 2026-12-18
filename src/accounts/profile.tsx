import { useMemo, useState } from "react";
import { useAccount, useCommunity, useFeed } from "@bitsocial/bitsocial-react-hooks";
import { ExternalLink, UserRound } from "lucide-react";
import { isSignedInAccount, readForgeHosting, toError } from "./forge.ts";
import { createProfile } from "./session.ts";
import { openSignIn, accountsAvailable } from "./sign-in.tsx";

export const PROFILE_ROUTE = /^#\/u\/(12D3KooW[1-9A-HJ-NP-Za-km-z]{44})$/;
const seeditProfile = (address: string) => "https://seedit.app/#/u/" + encodeURIComponent(address);

function OwnProfile() {
  const account = useAccount();
  const hosting = readForgeHosting(account);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  if (!isSignedInAccount(account))
    return (
      <div className="profile-status">
        <p>
          This is your device's account. Log in or sign up to host its profile and use it on
          Seedit, GitCommons and other Bitsocial apps.
        </p>
        {accountsAvailable() && (
          <button className="primary" onClick={() => openSignIn("signup")}>
            Create a Bitsocial account
          </button>
        )}
      </div>
    );
  return (
    <div className="profile-status">
      <dl>
        <dt>Email</dt>
        <dd>{hosting.signedIn?.email}</dd>
        <dt>Account service</dt>
        <dd>{hosting.signedIn?.service.host}</dd>
        <dt>Profile node</dt>
        <dd>
          {hosting.profile
            ? "Hosted on " + new URL(hosting.profile.forgeRpcUrl).host
            : "Not created yet"}
        </dd>
      </dl>
      {/* With accounts off a saved session can still open this page, whatever its service offers. */}
      {!hosting.profile && !accountsAvailable() && (
        <p>Bitsocial accounts are turned off in this build, so a profile cannot be created here.</p>
      )}
      {!hosting.profile && accountsAvailable() && !hosting.signedIn?.service.node && (
        <p>
          This account service does not host profiles. Log in with a service that does, such as the
          default one, to create your profile.
        </p>
      )}
      {!hosting.profile && hosting.signedIn?.service.node && accountsAvailable() && (
        <>
          <p>
            Your profile is a Bitsocial community anchored at your account key. The account service
            runs it so people can follow you while your browser is closed. Your key signs it here and
            never leaves this device.
          </p>
          <button
            className="primary"
            disabled={state.busy}
            onClick={() => {
              setState({ busy: true });
              createProfile(account.id).then(
                () => setState({}),
                (error: unknown) => setState({ error: toError(error).message }),
              );
            }}
          >
            {state.busy ? "Creating profile…" : "Create profile"}
          </button>
          {state.error && <p role="alert">Profile not created: {state.error}</p>}
        </>
      )}
    </div>
  );
}

export function Profile({ address }: { address: string }) {
  const account = useAccount();
  const own = account?.signer?.address === address;
  const identifier = useMemo(() => ({ publicKey: address }), [address]);
  const communities = useMemo(() => [identifier], [identifier]);
  const community = useCommunity({ community: identifier });
  const feed = useFeed({ communities, sortType: "new", postsPerPage: 20 });
  const rows = feed.updatedFeed.length ? feed.updatedFeed : feed.feed;
  const name: string =
    (own && account?.author?.displayName?.trim()) || community.title?.trim() || "Bitsocial profile";
  return (
    <main className="peer-page profile-page">
      <header className="profile-head">
        <span className="avatar large" aria-hidden="true">
          {name === "Bitsocial profile" ? <UserRound size={28} /> : [...name][0]?.toUpperCase()}
        </span>
        <div>
          <h1>{name}</h1>
          <code className="profile-address">{address}</code>
        </div>
      </header>
      {own && <OwnProfile />}
      {community.description && <p className="profile-bio">{community.description}</p>}
      <section aria-labelledby="profile-posts">
        <h2 id="profile-posts">Posts</h2>
        {rows.length ? (
          <ul className="profile-posts">
            {rows.map((post) => (
              <li key={post.cid}>
                <a href={"https://seedit.app/#/s/" + address + "/comments/" + post.cid} target="_blank" rel="noreferrer">
                  {post.title || post.content?.slice(0, 140) || "Untitled post"}
                </a>
                {post.timestamp && <time dateTime={new Date(post.timestamp * 1000).toISOString()}>{new Date(post.timestamp * 1000).toLocaleDateString()}</time>}
              </li>
            ))}
          </ul>
        ) : feed.communityKeysWithUnavailableSort.length ? (
          <p className="notice">This profile does not publish a newest-first feed. Open it in Seedit to read its posts.</p>
        ) : (
          <p role="status" className="notice">
            {community.firstLoadFailed
              ? "No reachable peer is serving this profile right now."
              : community.updatedAt
                ? "No posts yet."
                : "Looking for this profile on the network…"}
          </p>
        )}
        {feed.hasMore && rows.length > 0 && (
          <button className="subtle" onClick={() => void feed.loadMore()}>
            Load more
          </button>
        )}
      </section>
      <p>
        <a href={seeditProfile(address)} target="_blank" rel="noreferrer">
          Open this profile in Seedit <ExternalLink size={13} />
        </a>
      </p>
    </main>
  );
}
