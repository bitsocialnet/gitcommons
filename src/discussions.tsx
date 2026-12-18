import type { Route, Config } from "./types.ts";
import React, { lazy, Suspense } from "react";
import { ArrowLeft } from "lucide-react";
import { seeditUrl } from "./project.ts";

const PeerReader = lazy(() => import("./peers.tsx"));

export default function Discussions({
  repo,
  config,
  route,
}: {
  repo: string;
  config: Config;
  route: Route;
}) {
  const { community } = config;
  if (route.address && route.address !== community)
    return (
      <p className="notice">
        This repository now links to a different community.{" "}
        <a href={seeditUrl(route.address, route.cid)}>Open the original thread in Seedit.</a>
      </p>
    );
  return (
    <>
      <div className="section-bar">
        {route.cid ? (
          <a className="back" href={"#/" + repo + "/discussions"}>
            <ArrowLeft size={16} /> Discussions
          </a>
        ) : (
          <h2 className="community-name" title={community}>
            {community}
          </h2>
        )}
        <small>Via Bitsocial peers</small>
      </div>
      <Suspense fallback={<p className="notice">Opening the peer reader…</p>}>
        <PeerReader
          resolutions={config.resolutions}
          key={route.cid || community}
          repo={repo}
          address={community}
          cid={route.cid}
        />
      </Suspense>
    </>
  );
}
