import type { Config, Route, Mirror, Resource, Meta, Latest } from "./types.ts";
import React, { Component, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Code2,
  CircleDot,
  GitPullRequest,
  Download,
  Copy,
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  Github,
  Globe2,
  Files,
  History,
  MessagesSquare,
  Network,
  Search,
  X,
} from "lucide-react";
import { Settings, Theme } from "./settings.tsx";
import { openBugReport } from "./components/bug-report-button.ts";
import { Home, descriptions } from "./home.tsx";
import { AccountButton, PROFILE_ROUTE, SignInHost } from "./accounts/entry.tsx";
import { parseRadRoute, radHref, radLink } from "./radicle/route.ts";
import { parseRadicleInput } from "./radicle/api.ts";
import darkBrand from "../design/logo/gitcommons-logo-on-dark.svg";
import brand from "../design/logo/gitcommons-logo-on-light.svg";
import {
  examples,
  commitHref,
  isRepo,
  loadCommit,
  loadManifest,
  loadRepo,
  mirrors,
  projects,
  hasProject,
  publicProject,
  savedSnapshots,
  replicas,
  mirrorHref,
  parseRoute,
  seeditUrl,
} from "./project.ts";
import { isNamed, listRefs } from "./refs.ts";
import { later } from "./later.tsx";
import { Notice, useResource } from "./resource.tsx";
import { resume, useSession } from "./git/pins.ts";
import { hostRoute, parseHosted, parseHostRoute } from "./git/host.ts";
import { remember, snapshotKey } from "./git/library.ts";
import { PublicBar } from "./git/public-bar.tsx";
import { loadMirrorProject } from "./snapshot.ts";
import { MirrorBrowser, DownloadGit } from "./mirror.tsx";
import { typing } from "./find-file.tsx";
import { StarButton } from "./star-button.tsx";
import Readme from "./readme.tsx";
import Discussions from "./discussions.tsx";
import Collaboration from "./collaboration.tsx";
import { Review } from "./contribute.tsx";
import { Patches, Translation } from "./patches.tsx";
import { resumeInboxes } from "./inbox/client.ts";
import { useOpenCount } from "./inbox/panel.tsx";
import { PatchReview } from "./inbox/review.tsx";
import { InboxLink, Activity } from "./inbox/activity.tsx";
import "./style.css";
import "./inbox/inbox.css";

const Profile = later(() => import("./accounts/profile.tsx").then((m) => m.Profile), "This profile");
const PeerPage = later(() => import("./git/peer-page.tsx").then((m) => m.default), "The Git tools");
const Explore = later(() => import("./explore.tsx").then((m) => m.Explore), "Explore");
const Starred = later(() => import("./starred.tsx").then((m) => m.Starred), "Your starred repositories");
const radicle = () => import("./radicle/page.tsx");
const RadicleFind = later(() => radicle().then((m) => m.RadicleFind), "This page");
const RadicleRepo = later(() => radicle().then((m) => m.RadicleRepo), "This repository");
const projectHref = (repo: string, tab = hasProject(repo) ? "files" : "discussions") =>
  "#/" + repo + "/" + tab;
function displayName(name: string) {
  if (name === "gitcommons") return "GitCommons";
  return name === "seedit" ? "Seedit" : name;
}
function OpenRepo({ dialog }: { dialog: React.RefObject<HTMLDialogElement | null> }) {
  const [error, setError] = useState("");
  const open = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = String(new FormData(e.currentTarget).get("repository"));
    const radicle = parseRadicleInput(input);
    if (radicle) {
      location.hash = radicle.seed ? radHref(radicle.seed, radicle.rid) : radLink(radicle.rid);
      dialog.current?.close();
      return;
    }
    try {
      const hosted = parseHosted(input);
      if (hosted) {
        location.hash = hostRoute(hosted);
        dialog.current?.close();
        return;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid repository host.");
      return;
    }
    const value = input
      .trim()
      .replace(/^https:\/\/github\.com\//i, "")
      .replace(/\/$/, "")
      .replace(/\.git$/i, "");
    if (value.includes("#/receive/")) {
      location.hash = value.slice(value.indexOf("#/receive/"));
      dialog.current?.close();
      return;
    }
    if (!isRepo(value)) {
      setError("Enter owner/repo, a Radicle ID, a GitCommons invite or a host’s clone address.");
      return;
    }
    location.hash = projectHref(value.toLowerCase());
    dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      onClose={() => {
        setError("");
        dialog.current?.querySelector("form")?.reset();
      }}
      aria-labelledby="open-title"
    >
      <div className="dialog-title">
        <h2 id="open-title">Open a repository</h2>
        <button className="icon" aria-label="Close" onClick={() => dialog.current?.close()}>
          <X size={20} />
        </button>
      </div>
      <form onSubmit={open}>
        <label htmlFor="repo">Repository name, Radicle ID, invite or clone address</label>
        <div className="form-row">
          <input
            id="repo"
            name="repository"
            placeholder="owner/repo"
            required
            autoCapitalize="off"
            spellCheck="false"
          />
          <button className="primary">Open</button>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
      <div className="actions" onClick={() => dialog.current?.close()}>
        <a href="#/new">Create</a>
        <a href="#/import">Import bundle</a>
        <a href="#/join">Get from a peer</a>
        <a href="#/recover">Restore signing key</a>
        <a href="#/explore">Explore projects</a>
      </div>
      <h3 className="saved-heading">Repositories</h3>
      {[...new Set([...projects(), ...Object.keys(examples)])].map((repo) => (
        <a
          key={repo}
          className="example"
          href={projectHref(repo)}
          onClick={() => dialog.current?.close()}
        >
          <FolderGit2 size={18} />
          {repo}
          <span className="mirror-badge">
            {replicas.has(repo) || savedSnapshots.has(repo) ? "On device" : publicProject(repo) ? "Public" : mirrors.includes(repo) ? "Mirror" : "Community"}
          </span>
          <ChevronRight size={16} />
        </a>
      ))}
    </dialog>
  );
}
function Onboarding({ repo }: { repo: string }) {
  const link = location.origin + location.pathname + projectHref(repo, "discussions");
  return (
    <div className="onboard">
      <h2>Connect a discussion community</h2>
      {repo === "bitsocialnet/gitcommons" && (
        <p>
          GitCommons has no linked community yet. Try{" "}
          <a href={projectHref("bitsocialnet/5chan", "discussions")}>5chan Feedback</a> or{" "}
          <a href={projectHref("bitsocialnet/seedit", "discussions")}>AskSeedit</a> to read or join
          a live project discussion.
        </p>
      )}
      <p>
        Add <code>gitcommons.json</code> to the root of this repository’s default branch. Use the
        address of the Bitsocial community you want contributors to visit.
      </p>
      <pre>{JSON.stringify({ community: "your-project.bso" }, null, 2)}</pre>
      <p>Then add this link to your README.</p>
      <pre>{"[Discuss on GitCommons](" + link + ")"}</pre>
    </div>
  );
}
function RefCount({ mirror }: { mirror: Mirror }) {
  const { branches, tags } = listRefs(mirror);
  const count = (n: number, one: string, many: string) => n + " " + (n === 1 ? one : many);
  return (
    <>
      {count(branches.length, "branch", "branches")}
      {tags.length > 0 && " and " + count(tags.length, "tag", "tags")}
    </>
  );
}
function Clone({ mirror, repo }: { mirror: Mirror; repo: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const name = repo.split("/")[1] + ".bundle";
  const command = "git clone ./" + name;
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setFailed(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
    }
  }
  return (
    <section id="clone" className="clone">
      <h2>
        <GitBranch size={18} /> Clone without GitHub
      </h2>
      <DownloadGit repo={repo} head={mirror.head.sha} name={name}>
        <Download size={16} /> Download Git bundle
      </DownloadGit>
      {mirror.rid && !mirror.demo && (
        <p>
          <code>rad clone {mirror.rid}</code>
        </p>
      )}
      <p>
        Full history of{" "}
        {mirror.refs && mirror.refs.length > 1 ? (
          <RefCount mirror={mirror} />
        ) : (
          <code>{mirror.defaultBranch}</code>
        )}
        . Run in the download folder.
      </p>
      <div className="command">
        <code>{command}</code>
        <button onClick={copy} aria-label="Copy clone command">
          {copied ? "Copied" : <Copy size={15} />}
        </button>
      </div>
      {failed && <small role="status">Select the command to copy it manually.</small>}
    </section>
  );
}

type Details = { commit: Resource<Latest>; config?: Config | null; mirror?: Mirror };
function Feedback({ repo, config, sha }: { repo: string; config: Config; sha?: string }) {
  const records = Object.entries(config.resolutions ?? {})
    .filter(([, entry]) => !sha || entry.commit === sha || entry.releaseCommit === sha)
    .slice(0, 3);
  if (!records.length) return null;
  return (
    <section className="feedback">
      <h2>
        <MessagesSquare size={18} /> Shipped from feedback
      </h2>
      {records.map(([cid, { title, commit, release, releaseCommit }]) => (
        <div key={cid}>
          <a
            className="commit-message"
            href={mirrorHref(repo, "discussions") + "/" + config.community + "/" + cid}
          >
            {title || "Original request"}
          </a>
          <div className="commit-info">
            <a href={commitHref(repo, commit)}>View fix</a>
            <span>·</span>
            <a href={commitHref(repo, releaseCommit)}>Release {release}</a>
          </div>
        </div>
      ))}
    </section>
  );
}
function Sidebar({
  repo, meta, commit, config, mirror, sha,
}: Details & { repo: string; meta?: Meta; sha?: string }) {
  const c = commit.data;
  return (
    <aside>
      {mirror && <Clone repo={repo} mirror={mirror} />}
      {mirror?.snapshot && config?.resolutions && <Feedback repo={repo} config={config} sha={sha} />}
      {/* The Files tab and the commit count above already show a mirror's latest commit. */}
      {!mirror && <section>
        <h2>
          <GitCommitHorizontal size={19} /> {c?.cachedAt ? "Last known commit" : "Latest commit"}
        </h2>
        {c ? (
          <>
            <a className="commit-message" href={c.html_url}>
              {c.commit.message.split("\n")[0]}
            </a>
            <div className="commit-info">
              <a href={c.html_url}>
                <code>{c.sha.slice(0, 8)}</code>
              </a>
              <span>
                {new Date(c.commit.committer.date).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}
              </span>
            </div>
            <p className="commit-author">{c.commit.author.name}</p>
            {c.cachedAt && (
              <small className="cached">
                Checked {new Date(c.cachedAt).toLocaleDateString()}.{" "}
                {!commit.error && (
                  <button onClick={commit.retry} disabled={commit.loading}>
                    {commit.loading ? "Checking…" : "Check again"}
                  </button>
                )}
              </small>
            )}
          </>
        ) : (
          <Notice resource={commit} loading="Loading latest commit…" />
        )}
        {c && commit.error && <Notice resource={commit} />}
      </section>}
      {(!mirror?.replica || config) && (
        <section>
          <h2>
            <Network size={18} /> Project links
          </h2>
          {!mirror?.replica && (
            <a className="resource-link" href={"https://github.com/" + repo}>
              <Github size={16} /> Source on GitHub <ArrowUpRight size={14} />
            </a>
          )}
          {meta?.homepage && /^https?:\/\//i.test(meta.homepage) && (
            <a className="resource-link" href={meta.homepage}>
              <Globe2 size={16} /> Project website <ArrowUpRight size={14} />
            </a>
          )}
          {config && (
            <>
              <a className="resource-link" href={seeditUrl(config.community)}>
                <MessagesSquare size={16} /> Community on Seedit <ArrowUpRight size={14} />
              </a>
              <div className="address">
                <code>{config.community}</code>
                <small>
                  {config.offline
                    ? "Bundled example · GitHub unreachable"
                    : config.example
                      ? "Example community connection"
                      : "From this repository’s gitcommons.json"}
                </small>
              </div>
            </>
          )}
        </section>
      )}
    </aside>
  );
}
class ReaderBoundary extends Component<React.PropsWithChildren> {
  state = { error: false };
  static getDerivedStateFromError() {
    return { error: true };
  }
  render() {
    return this.state.error ? (
      <p role="alert" className="notice">
        The reader could not open.{" "}
        <button onClick={() => this.setState({ error: false })}>Retry reader</button>
      </p>
    ) : (
      this.props.children
    );
  }
}
const tabTitles = {
  files: "Files",
  issues: "Issues",
  patches: "Patches",
  history: "History",
  discussions: "Discussions",
  readme: "README",
};
function ProjectLayout({
  route,
  info,
  commit,
  config,
  mirror,
  children,
}: Details & { route: Route; info: Resource<Meta>; children: React.ReactNode }) {
  const { repo, tab } = route;
  const session = useSession(repo);
  const openPatches = useOpenCount(repo);
  const [owner, name] = repo.split("/");
  const meta = info.data;
  // Files and History stay on the branch or tag that is open.
  const at = isNamed(route.rev) ? route.rev : undefined;
  useEffect(() => {
    document.title = displayName(name) + " · " + tabTitles[tab] + " · GitCommons";
  }, [name, tab]);
  return (
    <main className="workspace">
      <header className="project-head">
        <div className="hero">
          <div className="hero-content">
            <a className="owner" href={mirror ? mirrorHref(repo) : "https://github.com/" + owner}>
              <FolderGit2 size={16} />
              {owner}
            </a>
            <h1>{displayName(meta?.name || name)}</h1>
            {meta?.description && <p>{meta.description}</p>}
            {info.error && tab !== "files" && tab !== "history" && <Notice resource={info} />}
          </div>
          {hasProject(repo) && <StarButton star={{ id: repo, name: repo, description: meta?.description }} />}
        </div>
        <div className="project-meta">
          {meta?.default_branch && (
            <span>
              <GitBranch size={15} />
              {meta.default_branch}
            </span>
          )}
          {meta?.language && (
            <span>
              <Code2 size={15} />
              {meta.language}
            </span>
          )}
          {meta?.license && (
            <span>
              {meta.license.spdx_id === "NOASSERTION" ? meta.license.name : meta.license.spdx_id}
            </span>
          )}
          {meta?.cachedAt && <small title={"Last checked " + meta.cachedAt}>Cached details</small>}
          {mirror && (
            <button
              className="mobile-clone"
              onClick={() => document.getElementById("clone")?.scrollIntoView({ block: "center" })}
            >
              <Download size={14} /> Clone
            </button>
          )}
          {mirror ? (
            <span className="source-label">
              <Network size={14} />{" "}
              {mirror.snapshot
                ? savedSnapshots.has(repo) ? "Saved offline" : "Public snapshot"
                : mirror.replica
                ? "Saved on device"
                : mirror.demo
                  ? "Local Radicle demo"
                  : mirror.rid
                    ? "Radicle snapshot"
                    : "Git mirror"}
            </span>
          ) : (
            <a href={"https://github.com/" + repo}>
              GitHub <ArrowUpRight size={14} />
            </a>
          )}
        </div>
      </header>
      {mirror?.snapshot && <PublicBar key={mirror.head.sha} snapshot={mirror.snapshot} />}
      {mirror?.replica && (
        <div className="peer-bar">
          <span>
            <GitBranch size={16} /> {mirror.replica.count}{" "}
            {mirror.replica.count === 1 ? "commit" : "commits"} ·{" "}
            <code>{mirror.head.sha.slice(0, 8)}</code>
            {mirror.replica.signature && (
              <>
                {" "}
                · {mirror.replica.publisher ? "Publisher" : "Following"} · v{mirror.replica.seq} ·{" "}
                <code title={mirror.replica.publicKey}>
                  {mirror.replica.publicKey.slice(0, 12)}
                </code>
              </>
            )}
          </span>
          {session && (
            <small role="status">
              {session.status} · {session.peers} connected{" "}
              {session.seed && session.seed.origin.seq > mirror.replica.seq && (
                <button className="subtle" onClick={() => location.reload()}>
                  Reload latest
                </button>
              )}
            </small>
          )}
          <div className="actions">
            {mirror.replica.publisher && (
              <a className="subtle" href={"#/backup/" + repo}>
                Back up signing key
              </a>
            )}
            <a className="primary" href={"#/seed/" + repo}>
              <Network size={16} /> Share with peers
            </a>
          </div>
        </div>
      )}
      {mirror?.demo && (
        <p className="offline demo-note">
          <strong>Peer demo</strong> · Two local Radicle peers opened an issue, reviewed a patch and
          merged it. <a href={projectHref(repo, "issues")}>See the issue →</a>
        </p>
      )}
      <div className="columns">
        <div className="reader">
          <nav className="tabs" aria-label="Project">
            {hasProject(repo) && (
              <>
                <a href={mirrorHref(repo, "files", at)} aria-current={tab === "files" ? "page" : undefined}>
                  <Files size={17} />
                  Files
                </a>
                <a
                  href={mirrorHref(repo, "history", at)}
                  aria-current={tab === "history" ? "page" : undefined}
                >
                  <History size={17} />
                  History
                </a>
              </>
            )}
            {mirror?.rid && (
              <>
                <a
                  href={projectHref(repo, "issues")}
                  aria-current={tab === "issues" ? "page" : undefined}
                >
                  <CircleDot size={16} /> Issues
                </a>
              </>
            )}
            {mirror && (
              <a
                href={projectHref(repo, "patches")}
                aria-current={tab === "patches" ? "page" : undefined}
              >
                <GitPullRequest size={16} /> <span>Patches</span>
                {openPatches > 0 && (
                  <small className="patch-count" aria-label={openPatches + " open patches"}>
                    {openPatches}
                  </small>
                )}
              </a>
            )}
            <a
              href={projectHref(repo, "discussions")}
              aria-current={tab === "discussions" ? "page" : undefined}
            >
              <MessagesSquare size={18} />
              Discussions
            </a>
            {/* A project with files shows its README below them. */}
            {!hasProject(repo) && (
              <a
                href={projectHref(repo, "readme")}
                aria-current={tab === "readme" ? "page" : undefined}
              >
                <BookOpen size={17} />
                README
              </a>
            )}
          </nav>
          <ReaderBoundary key={repo + "/" + tab + "/" + (route.cid || "")}>
            {children}
          </ReaderBoundary>
        </div>
        <Sidebar
          repo={repo}
          meta={meta}
          commit={commit}
          config={config}
          mirror={mirror}
          sha={route.tab === "history" ? route.id : undefined}
        />
      </div>
    </main>
  );
}
function RemoteProject({ route }: { route: Route }) {
  const { repo, tab } = route;
  const info = useResource(loadRepo, repo);
  const commit = useResource(loadCommit, repo);
  const manifest = useResource(loadManifest, repo);
  return (
    <ProjectLayout route={route} info={info} commit={commit} config={manifest.data}>
      {manifest.data?.offline && tab === "discussions" && (
        <p className="offline" role="status">
          Using the bundled community connection for {manifest.data.community}. GitHub is
          unreachable.
        </p>
      )}
      {tab === "readme" ? (
        <Readme repo={repo} branch={info.data?.default_branch} />
      ) : manifest.loading || manifest.error ? (
        <Notice resource={manifest} loading="Looking up the project community…" />
      ) : manifest.data ? (
        <Discussions repo={repo} config={manifest.data} route={route} />
      ) : (
        <Onboarding repo={repo} />
      )}
    </ProjectLayout>
  );
}
function LocalProject({ route }: { route: Route }) {
  const project = useResource(loadMirrorProject, route.repo);
  const [, rerender] = useState(0);
  useEffect(() => {
    function refreshed(event: Event) {
      const key = (event as CustomEvent).detail;
      if (key === snapshotKey(route.repo) || key === route.repo || route.tab === "patches")
        rerender((n) => n + 1);
    }
    window.addEventListener("gitcommons-saved", refreshed);
    window.addEventListener("gitcommons-refreshed", refreshed);
    return () => {
      window.removeEventListener("gitcommons-saved", refreshed);
      window.removeEventListener("gitcommons-refreshed", refreshed);
    };
  }, [route.repo, route.tab]);
  const mirror =
    replicas.get(route.repo) ||
    (publicProject(route.repo) && savedSnapshots.get(route.repo)) ||
    project.data;
  const current = mirror && mirror !== project.data ? { data: mirror, retry: project.retry, error: undefined } : project;
  const head = mirror?.head;
  const example = examples[route.repo];
  const config = mirror?.config || (example && { ...example, example: true });
  // AskSeedit is a general question forum, not a patch submission queue.
  const destination =
    mirror?.config?.community ??
    (route.repo === "bitsocialnet/5chan" ? example?.community : undefined);
  const info = {
    ...project,
    data: mirror && {
      name: mirror.name,
      description: mirror.description ?? (mirror.snapshot && descriptions[route.repo]),
      default_branch: mirror.defaultBranch,
    },
  };
  const commit = {
    ...project,
    data: head && {
      sha: head.sha,
      html_url: commitHref(route.repo, head.sha),
      commit: {
        message: head.subject,
        committer: { date: head.date },
        author: { name: head.author },
      },
    },
  };
  return (
    <ProjectLayout route={route} info={info} commit={commit} mirror={mirror} config={config}>
      {!mirror || project.error ? (
        <Notice resource={project} loading="Opening the published snapshot…" />
      ) : route.review ? (
        <PatchReview key={route.review} repo={route.repo} id={route.review} />
      ) : route.share ? (
        <Review key={route.share} repo={route.repo} token={route.share} />
      ) : route.language ? (
        <Translation
          key={route.language + mirror.head.sha}
          repo={route.repo}
          head={mirror.head.sha}
          language={route.language}
          community={destination}
        />
      ) : route.tab === "patches" && !route.id && (mirror.snapshot || mirror.replica?.signature) ? (
        <Patches repo={route.repo} head={mirror.head.sha} community={destination} />
      ) : route.tab === "issues" || route.tab === "patches" ? (
        <>
          {route.tab === "patches" && !route.id && (
            <p className="notice">
              To propose a patch, <a href={mirrorHref(route.repo)}>choose a text file</a> and select{" "}
              <strong>Edit file</strong>.{" "}
              {config && (
                <>
                  Community proposals appear in{" "}
                  <a href={projectHref(route.repo, "discussions")}>Discussions</a>.
                </>
              )}
            </p>
          )}
          <Collaboration route={route} mirror={mirror} />
        </>
      ) : route.tab === "readme" ? (
        <Readme repo={route.repo} mirror={mirror} />
      ) : route.tab === "discussions" ? (
        config ? (
          <Discussions repo={route.repo} config={config} route={route} />
        ) : (
          <Onboarding repo={route.repo} />
        )
      ) : (
        <MirrorBrowser community={destination} route={route} project={current} />
      )}
    </ProjectLayout>
  );
}
function Project({ route }: { route: Route }) {
  if (!mirrors.length && !hasProject(route.repo) && !examples[route.repo])
    return (
      <main className="peer-page">
        <h1>{route.repo} is not here yet</h1>
        <p>
          Nobody has published this repository on this site or saved it in this browser. If it is on
          GitHub, you can bring it over with its full history.
        </p>
        <div className="actions">
          <a className="primary" href={"#/import/" + route.repo}>
            Bring it from GitHub
          </a>
          <a className="subtle" href="#/join">
            Get from a peer
          </a>
          <a className="subtle" href="#/explore">
            Search Radicle
          </a>
        </div>
        <p>
          A name alone does not prove who published a copy. Use an invite or a source you trust.
        </p>
      </main>
    );
  return hasProject(route.repo) ? <LocalProject route={route} /> : <RemoteProject route={route} />;
}
const PROJECT_TAB = /^(?:files|history|commit|edit|issues|patches|readme|discussions)$/;
/**
 * Peer tools share prefixes with project links (#/<owner>/<name>/<tab>), so owners named receive,
 * import, seed or backup stay reachable: an invite body is never a tab name, and a tab name is read as a
 * repository to share only when that repository is saved here. GitHub repositories can be named after a
 * tab, so an import link gives way only to a project that exists.
 */
function isPeerPage(hash: string) {
  if (["#/new", "#/import", "#/join", "#/recover"].includes(hash)) return true;
  // The third segment is the tab slot of a project link: an invite body or a repository name here.
  const [, mode, second, third, ...rest] = hash.split("/");
  if (mode === "host") {
    try {
      return Boolean(parseHostRoute(hash));
    } catch {
      return true;
    }
  }
  if (mode === "receive") return hash.startsWith("#/receive/") && !PROJECT_TAB.test(third ?? "");
  if (mode === "import")
    return Boolean(
      second && third && !rest.length && !(PROJECT_TAB.test(third) && hasProject("import/" + second)),
    );
  if (mode !== "seed" && mode !== "backup") return false;
  return Boolean(
    second && third && !rest.length && (replicas.has(second + "/" + third) || !PROJECT_TAB.test(third)),
  );
}
const opening = <p className="notice">Opening…</p>;
function App() {
  const [hash, setHash] = useState(location.hash);
  const home = ["", "#", "#/"].includes(hash);
  const peerPage = isPeerPage(hash);
  const profile = PROFILE_ROUTE.exec(hash)?.[1];
  const rad = parseRadRoute(hash);
  // A #/rad/… hash that is not a Radicle page can still be a project such as rad/tools.
  const route = profile || rad ? null : parseRoute(hash);
  const dialog = useRef<HTMLDialogElement>(null);
  function openRepository() {
    dialog.current?.showModal();
    // showModal focuses the first control, which is Close.
    dialog.current?.querySelector("input")?.focus();
  }
  useEffect(() => {
    function press(event: KeyboardEvent) {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event.target)
      )
        return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      openRepository();
    }
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
  useEffect(() => {
    const navigate = () => {
      setHash(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  return (
    <>
      <header className="mast">
        <div>
          <a href="#/" className="brand" aria-label="GitCommons home">
            <img className="light-logo" src={brand} alt="GitCommons" />
            <img className="dark-logo" src={darkBrand} alt="GitCommons" />
          </a>
          <nav className="site-nav" aria-label="GitCommons">
            <a href="#/explore" aria-current={hash === "#/explore" ? "page" : undefined}>
              Explore
            </a>
            <a href="#/starred" aria-current={hash === "#/starred" ? "page" : undefined}>
              Starred
            </a>
          </nav>
          <div className="tools">
            <button
              className="open"
              aria-label="Open repository"
              title="Open repository (/)"
              onClick={openRepository}
            >
              <Search size={16} /> <span>Open repository</span>
            </button>
            <ReaderBoundary>
              <AccountButton />
            </ReaderBoundary>
            <InboxLink />
            <Theme />
            <ReaderBoundary>
              <Settings />
            </ReaderBoundary>
          </div>
        </div>
      </header>
      {document.documentElement.dataset.storageError && (
        <p role="alert" className="notice">
          Browser storage unavailable. Enable IndexedDB to save and share Git repositories.
        </p>
      )}
      {peerPage ? (
        <ReaderBoundary key={hash}>
          <PeerPage hash={hash} loading={<p className="notice">Opening Git tools…</p>} />
        </ReaderBoundary>
      ) : home ? (
        <Home open={openRepository} />
      ) : hash === "#/explore" || hash === "#/starred" ? (
        <ReaderBoundary key={hash}>
          {hash === "#/explore" ? <Explore loading={opening} /> : <Starred loading={opening} />}
        </ReaderBoundary>
      ) : hash === "#/inbox" ? (
        <Activity />
      ) : profile ? (
        <ReaderBoundary key={hash}>
          <Profile address={profile} loading={opening} />
        </ReaderBoundary>
      ) : rad ? (
        <ReaderBoundary key={rad.kind === "repo" ? rad.seed + rad.rid : hash}>
          {rad.kind === "repo" ? (
            <RadicleRepo route={rad} loading={opening} />
          ) : rad.kind === "find" ? (
            <RadicleFind rid={rad.rid} loading={opening} />
          ) : (
            <Explore
              key={hash}
              seed={/^#\/rad\/?$/.test(hash) ? undefined : rad.seed}
              loading={opening}
            />
          )}
        </ReaderBoundary>
      ) : route ? (
        <Project
          route={route}
          key={route.repo + (replicas.get(route.repo)?.replica?.digest ?? "")}
        />
      ) : (
        <main className="workspace onboard">
          <h1>Page not found</h1>
          <a href="#/">Open GitCommons</a>
        </main>
      )}
      <footer className="site-footer">
        <span>GitCommons</span>
        <button type="button" aria-haspopup="dialog" onClick={openBugReport}>
          Report a bug
        </button>
        <a href={publicProject("bitsocialnet/gitcommons") ? mirrorHref("bitsocialnet/gitcommons") : "https://github.com/bitsocialnet/gitcommons"}>
          Project source {!publicProject("bitsocialnet/gitcommons") && <ExternalLink size={12} />}
        </a>
      </footer>
      <OpenRepo dialog={dialog} />
      <ReaderBoundary>
        <SignInHost />
      </ReaderBoundary>
    </>
  );
}
remember()
  .then(() => {
    resumeInboxes();
    return resume();
  })
  .catch(() => {
    document.documentElement.dataset.storageError = "true";
  })
  .finally(() =>
    createRoot(document.getElementById("root")!).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    ),
  );
