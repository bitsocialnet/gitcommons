import React, { Component, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  BookOpen,
  ChevronRight,
  Code2,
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
import brand from "../design/logo/gitcommons-logo-on-light.svg";
import tree from "../design/logo/gitcommons-mark-on-dark.svg";
import {
  defaultRepo,
  examples,
  isRepo,
  loadCommit,
  loadManifest,
  loadRepo,
  mirrorRepo,
  mirrorHref,
  parseRoute,
  seeditUrl,
} from "./project.js";
import { Notice, useResource } from "./resource.jsx";
import { loadMirrorProject } from "./snapshot.js";
import { MirrorBrowser } from "./mirror.jsx";
import Readme from "./readme.jsx";
import Discussions from "./discussions.jsx";
import "./style.css";

const projectHref = (repo, tab = repo === mirrorRepo ? "files" : "discussions") =>
  "#/" + repo + "/" + tab;
function displayName(name) {
  if (name === "gitcommons") return "GitCommons";
  return name === "seedit" ? "Seedit" : name;
}
function OpenRepo({ dialog }) {
  const [error, setError] = useState("");
  const open = (e) => {
    e.preventDefault();
    const value = new FormData(e.currentTarget)
      .get("repository")
      .trim()
      .replace(/^https:\/\/github\.com\//i, "")
      .replace(/\/$/, "");
    if (!isRepo(value)) {
      setError("Enter a GitHub repository as owner/repo.");
      return;
    }
    location.hash = projectHref(value.toLowerCase());
    dialog.current.close();
  };
  return (
    <dialog ref={dialog} onClose={() => setError("")} aria-labelledby="open-title">
      <div className="dialog-title">
        <h2 id="open-title">Open a repository</h2>
        <button className="icon" aria-label="Close" onClick={() => dialog.current.close()}>
          <X size={20} />
        </button>
      </div>
      <form onSubmit={open}>
        <label htmlFor="repo">GitHub repository</label>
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
      <h3>Example projects</h3>
      {[mirrorRepo, ...Object.keys(examples)].map((repo) => (
        <a
          key={repo}
          className="example"
          href={projectHref(repo)}
          onClick={() => dialog.current.close()}
        >
          <FolderGit2 size={18} />
          {repo}
          <ChevronRight size={16} />
        </a>
      ))}
    </dialog>
  );
}
function Onboarding({ repo }) {
  const link = location.origin + location.pathname + projectHref(repo, "discussions");
  return (
    <div className="onboard">
      <h2>Connect a discussion community</h2>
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
function Sidebar({ repo, meta, commit, config, mirror }) {
  const c = commit.data;
  return (
    <aside>
      <section>
        <h2>
          <GitCommitHorizontal size={19} />{" "}
          {mirror ? "Mirror head" : c?.cachedAt ? "Last known commit" : "Latest commit"}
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
      </section>
      <section>
        <h2>
          <Network size={18} /> Project links
        </h2>
        <a className="resource-link" href={"https://github.com/" + repo}>
          <Github size={16} /> Source on GitHub <ArrowUpRight size={14} />
        </a>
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
                {config.example
                  ? "Example community connection"
                  : "From this repository’s gitcommons.json"}
              </small>
            </div>
          </>
        )}
      </section>
    </aside>
  );
}
class ReaderBoundary extends Component {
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
  history: "History",
  discussions: "Discussions",
  readme: "README",
};
function ProjectLayout({ route, info, commit, config, mirror, children }) {
  const { repo, tab } = route;
  const [owner, name] = repo.split("/");
  const meta = info.data;
  useEffect(() => {
    document.title = displayName(name) + " · " + tabTitles[tab] + " · GitCommons";
  }, [name, tab]);
  return (
    <main className="workspace">
      <header className="project-head">
        <div className="hero">
          <img className="tree" alt="" src={tree} />
          <div className="hero-content">
            <a className="owner" href={mirror ? mirrorHref() : "https://github.com/" + owner}>
              <FolderGit2 size={16} />
              {owner}
            </a>
            <h1>{displayName(meta?.name || name)}</h1>
            {meta?.description && <p>{meta.description}</p>}
            {info.error && tab !== "files" && tab !== "history" && <Notice resource={info} />}
          </div>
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
          {meta?.cachedAt && (
            <small title={"GitHub rate limit reached. Checked " + meta.cachedAt}>
              Cached details
            </small>
          )}
          {mirror ? (
            <span className="source-label">
              <Network size={14} /> Radicle snapshot
            </span>
          ) : (
            <a href={"https://github.com/" + repo}>
              GitHub <ArrowUpRight size={14} />
            </a>
          )}
        </div>
      </header>
      <div className="columns">
        <div className="reader">
          <nav className="tabs" aria-label="Project">
            {repo === mirrorRepo && (
              <>
                <a href={mirrorHref()} aria-current={tab === "files" ? "page" : undefined}>
                  <Files size={17} />
                  Files
                </a>
                <a
                  href={mirrorHref("history")}
                  aria-current={tab === "history" ? "page" : undefined}
                >
                  <History size={17} />
                  History
                </a>
              </>
            )}
            <a
              href={projectHref(repo, "discussions")}
              aria-current={tab === "discussions" ? "page" : undefined}
            >
              <MessagesSquare size={18} />
              Discussions
            </a>
            <a
              href={projectHref(repo, "readme")}
              aria-current={tab === "readme" ? "page" : undefined}
            >
              <BookOpen size={17} />
              README
            </a>
          </nav>
          <ReaderBoundary key={repo + "/" + tab + "/" + (route.cid || "")}>
            {children}
          </ReaderBoundary>
        </div>
        <Sidebar repo={repo} meta={meta} commit={commit} config={config} mirror={mirror} />
      </div>
    </main>
  );
}
function RemoteProject({ route }) {
  const { repo, tab } = route;
  const info = useResource(loadRepo, repo);
  const commit = useResource(loadCommit, repo);
  const manifest = useResource(loadManifest, repo);
  return (
    <ProjectLayout route={route} info={info} commit={commit} config={manifest.data}>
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
function LocalProject({ route }) {
  const project = useResource(loadMirrorProject, route.repo);
  const mirror = project.data;
  const head = mirror?.head;
  const info = {
    ...project,
    data: mirror && {
      name: mirror.name,
      description: mirror.description,
      default_branch: mirror.defaultBranch,
    },
  };
  const commit = {
    ...project,
    data: head && {
      sha: head.sha,
      html_url: mirrorHref("files", head.sha),
      commit: {
        message: head.subject,
        committer: { date: head.date },
        author: { name: head.author },
      },
    },
  };
  return (
    <ProjectLayout route={route} info={info} commit={commit} mirror={mirror}>
      <MirrorBrowser route={route} project={project} />
    </ProjectLayout>
  );
}
function Project({ route }) {
  return route.tab === "files" || route.tab === "history" ? (
    <LocalProject route={route} />
  ) : (
    <RemoteProject route={route} />
  );
}
function App() {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  const dialog = useRef();
  useEffect(() => {
    const navigate = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  return (
    <>
      <header className="mast">
        <div>
          <a href={projectHref(defaultRepo)} aria-label="GitCommons home">
            <img src={brand} alt="GitCommons" />
          </a>
          <button className="open" onClick={() => dialog.current.showModal()}>
            <Search size={16} /> Open repository
          </button>
        </div>
      </header>
      {route ? (
        <Project route={route} key={route.repo} />
      ) : (
        <main className="workspace onboard">
          <h1>Page not found</h1>
          <a href={projectHref(defaultRepo)}>Open GitCommons</a>
        </main>
      )}
      <footer>
        <span>GitCommons</span>
        <a href="https://github.com/bitsocialnet/gitcommons">
          Project source <ExternalLink size={12} />
        </a>
      </footer>
      <OpenRepo dialog={dialog} />
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
