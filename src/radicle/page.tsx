import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import {
  ArrowUpRight,
  ChevronRight,
  CircleDot,
  Copy,
  Download,
  FileText,
  Files,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  History,
  Network,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import { Notice, useResource } from "../resource.tsx";
import { Diff } from "../collaboration.tsx";
import { isRepo, mirrors, replicas } from "../project.ts";
import { importBundle } from "../git/import.ts";
import { followHeadingLink } from "../readme.tsx";
import {
  DEFAULT_SEED,
  RadicleError,
  SEEDS,
  authorName,
  exploreDirectory,
  isRid,
  isSeedHost,
  isSha,
  parseRadicleInput,
  radicle,
  shortDid,
  unifiedDiff,
  type RadAuthor,
  type RadIssue,
  type RadPatch,
  type RadRepo,
  type RadRevision,
} from "./api.ts";
import { fetchRadicleBranch } from "./clone.ts";
import { radHref, radPathHref, resolveRepoPath, type RadRoute, type RadTab } from "./route.ts";

type RepoRoute = Extract<RadRoute, { kind: "repo" }>;
const day = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const explorerUrl = (seed: string, rid: string) => `https://radicle.network/nodes/${seed}/${rid}`;

/** Markdown from a seed, sanitized. Relative links resolve from `path` in the repository at `sha`. */
function Markdown({ text, seed, rid, sha, path = "" }: { text: string; seed: string; rid: string; sha?: string; path?: string }) {
  const html = useMemo(() => {
    const fragment = DOMPurify.sanitize(marked.parse(text, { async: false }) as string, {
      RETURN_DOM_FRAGMENT: true,
      FORBID_TAGS: ["style", "form", "input", "button", "iframe", "svg", "math"],
      ALLOWED_ATTR: ["href", "src", "alt", "title", "width", "height", "open"],
    });
    for (const el of fragment.querySelectorAll("a[href], img[src]")) {
      const image = el.tagName === "IMG";
      const attr = image ? "src" : "href";
      const ref = el.getAttribute(attr) ?? "";
      try {
        // In-page heading links stay as written; followHeadingLink keeps them off the router.
        if (ref.startsWith("#")) continue;
        const absolute = /^[a-z][a-z0-9+.-]*:/i.test(ref);
        if (absolute) {
          const url = new URL(ref);
          if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error();
          if (!image) el.setAttribute("rel", "noreferrer");
          continue;
        }
        if (!sha) throw new Error();
        const target = resolveRepoPath(ref, path);
        el.setAttribute(attr, image ? radicle.rawUrl(seed, rid, sha, target) : radPathHref(seed, rid, target));
      } catch {
        el.removeAttribute(attr);
      }
      if (image) el.setAttribute("loading", "lazy");
    }
    const div = document.createElement("div");
    div.append(fragment);
    return div.innerHTML;
  }, [text, seed, rid, sha, path]);
  return <div className="readme rad-markdown" onClick={followHeadingLink} dangerouslySetInnerHTML={{ __html: html }} />;
}

function Author({ author }: { author?: RadAuthor }) {
  return <strong title={author?.id}>{authorName(author)}</strong>;
}

function CopyCommand({ command, label }: { command: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="command">
      <code>{command}</code>
      <button
        aria-label={label}
        onClick={() =>
          navigator.clipboard.writeText(command).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            },
            () => {},
          )
        }
      >
        {copied ? "Copied" : <Copy size={15} />}
      </button>
    </div>
  );
}

function SeedPicker({ seed, rid }: { seed: string; rid?: string }) {
  const options = SEEDS.includes(seed) ? SEEDS : [seed, ...SEEDS];
  return (
    <label className="seed-picker">
      <Network size={14} aria-hidden /> Seed
      <select value={seed} onChange={(event) => (location.hash = radHref(event.target.value, rid))}>
        {options.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
    </label>
  );
}

const loadDirectory = (key: string, signal: AbortSignal) => exploreDirectory(JSON.parse(key), signal);

export function RadicleExplore({ seed: selected }: { seed?: string }) {
  const [query, setQuery] = useState("");
  const [directory, setDirectory] = useState({ seed: selected, query: "", page: 0 });
  const { query: submitted, page } = directory;
  const [error, setError] = useState("");
  const result = useResource(loadDirectory, JSON.stringify(directory));
  const seed = result.data?.seed ?? directory.seed ?? DEFAULT_SEED;
  const setPage = (page: number) => setDirectory({ seed, query: "", page });
  useEffect(() => {
    document.title = "Radicle · GitCommons";
  }, []);
  function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseRadicleInput(query);
    if (parsed) {
      location.hash = radHref(parsed.seed ?? seed, parsed.rid);
      return;
    }
    if (query.trim().startsWith("rad:")) return setError("That is not a valid Radicle ID.");
    setError("");
    setDirectory({ seed, query: query.trim(), page: 0 });
  }
  return (
    <main className="workspace rad-explore">
      <header className="rad-explore-head">
        <div>
          <p className="eyebrow">Radicle network</p>
          <h1>Browse Radicle repositories</h1>
          <p>
            Read code, issues and patches straight from Radicle seed nodes, then copy any repository
            into GitCommons with its full history. Nothing passes through a GitCommons server.
          </p>
        </div>
        <SeedPicker seed={seed} />
      </header>
      <form className="rad-search" onSubmit={submit} role="search">
        <label htmlFor="rad-query" className="visually-hidden">
          Search repositories or open a Radicle ID
        </label>
        <Search size={17} aria-hidden />
        <input
          id="rad-query"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by name, or paste rad:z… or a radicle.network link"
          autoCapitalize="off"
          spellCheck={false}
        />
        <button className="primary">{parseRadicleInput(query) ? "Open" : "Search"}</button>
      </form>
      {error && <p role="alert" className="notice">{error}</p>}
      {!directory.seed && result.data && seed !== DEFAULT_SEED && (
        <p role="status" className="notice">
          {DEFAULT_SEED} was unavailable. Showing repositories from {seed}.
        </p>
      )}
      {!result.data || result.loading || result.error ? (
        <Notice resource={result} loading={directory.seed ? "Asking " + seed + "…" : "Finding a public Radicle seed…"} />
      ) : result.data.rows.length ? (
        <>
          <ul className="topics rad-repos">
            {result.data.rows.map((repo) => (
              <li key={repo.rid}>
                <a href={radHref(seed, repo.rid)}>
                  <Folder size={18} aria-hidden />
                  <span className="topic-text">
                    <strong>{repo.name}</strong>
                    <small>
                      {repo.description || "No description"} · <code>{repo.rid.slice(0, 14)}…</code>
                    </small>
                  </span>
                  <span className="rad-counts">
                    {repo.issues.open ? <span><CircleDot size={14} /> {repo.issues.open}</span> : null}
                    {repo.patches.open ? <span><GitPullRequest size={14} /> {repo.patches.open}</span> : null}
                    {repo.seeding ? <span title="Seeding nodes"><Network size={14} /> {repo.seeding}</span> : null}
                  </span>
                </a>
              </li>
            ))}
          </ul>
          {!submitted && (
            <nav className="code-pages" aria-label="Repository pages">
              {page > 0 && <button className="subtle" onClick={() => setPage(page - 1)}>Newer</button>}
              {result.data.rows.length === 30 && <button className="subtle" onClick={() => setPage(page + 1)}>Older</button>}
            </nav>
          )}
        </>
      ) : (
        <>
          <p className="notice">
            {submitted ? "No repositories match on " + seed + "." : page ? "No more repositories." : "This seed lists no repositories."}
          </p>
          {!submitted && page > 0 && (
            <nav className="code-pages" aria-label="Repository pages">
              <button className="subtle" onClick={() => setPage(page - 1)}>Newer</button>
            </nav>
          )}
        </>
      )}
    </main>
  );
}

function RadFiles({ route, repo }: { route: RepoRoute; repo: RadRepo }) {
  const { seed, rid, path } = route;
  const head = repo.head!;
  const load = useCallback(
    async (key: string, signal: AbortSignal) => {
      const p = key.slice(head.length + 1);
      try {
        return { tree: await radicle.tree(seed, rid, head, p, signal) };
      } catch (error) {
        // Only an HTTP answer can mean the path is a file. Rate limits, network errors and aborts stand.
        if (!p || !(error instanceof RadicleError) || error.status === 0 || error.status === 429) throw error;
        return { blob: await radicle.blob(seed, rid, head, p, signal) };
      }
    },
    [seed, rid, head],
  );
  const result = useResource(load, head + ":" + path);
  const readme = useResource(
    useCallback((key: string, signal: AbortSignal) => radicle.readme(seed, rid, key, signal), [seed, rid]),
    path ? "" : head,
  );
  const parts = path ? path.split("/") : [];
  return (
    <>
      <div className="code-heading">
        <nav className="file-path" aria-label="File path">
          <a href={radHref(seed, rid)}>{repo.name}</a>
          {parts.map((part, i) => (
            <React.Fragment key={i}>
              <ChevronRight size={14} aria-hidden />
              {i === parts.length - 1 ? (
                <strong aria-current="page">{part}</strong>
              ) : (
                <a href={radPathHref(seed, rid, parts.slice(0, i + 1).join("/"))}>{part}</a>
              )}
            </React.Fragment>
          ))}
        </nav>
        <a className="code-link" href={radHref(seed, rid, "history")}>
          <History size={15} /> Commit history
        </a>
      </div>
      {!result.data || result.loading || result.error ? (
        <Notice resource={result} loading="Reading from the seed…" />
      ) : result.data.tree ? (
        <ul className="file-list">
          {[...result.data.tree.entries]
            .sort((a, b) => Number(b.kind === "tree") - Number(a.kind === "tree") || a.name.localeCompare(b.name))
            .map((entry) => (
              <li key={entry.name}>
                <a href={radPathHref(seed, rid, entry.path)}>
                  {entry.kind === "tree" ? <Folder size={17} aria-hidden /> : <FileText size={17} aria-hidden />}
                  <span>{entry.name}</span>
                  {entry.kind === "tree" && <ChevronRight className="file-detail" size={14} aria-hidden />}
                </a>
              </li>
            ))}
        </ul>
      ) : result.data.blob?.binary || typeof result.data.blob?.content !== "string" ? (
        <p className="notice">
          Binary file. <a href={radicle.rawUrl(seed, rid, head, path)}>Download</a>
        </p>
      ) : (
        <>
          <div className="blob-meta">
            <span>File</span>
            <a className="code-link" href={radicle.rawUrl(seed, rid, head, path)} download={parts.at(-1)}>
              <Download size={14} /> Raw
            </a>
          </div>
          {/\.(md|markdown)$/i.test(path) ? (
            <Markdown text={result.data.blob.content} seed={seed} rid={rid} sha={head} path={path} />
          ) : (
            <pre className="blob-source" tabIndex={0} aria-label="File content">
              <code>{result.data.blob.content}</code>
            </pre>
          )}
        </>
      )}
      {!path && readme.data?.content && (
        <section className="rad-readme" aria-label="README">
          <h2>
            <FileText size={17} /> {readme.data.name}
          </h2>
          <Markdown text={readme.data.content} seed={seed} rid={rid} sha={head} path={readme.data.path} />
        </section>
      )}
    </>
  );
}

function RadHistory({ route, repo }: { route: RepoRoute; repo: RadRepo }) {
  const { seed, rid } = route;
  const [page, setPage] = useState(0);
  const load = useCallback(
    (key: string, signal: AbortSignal) => radicle.commits(seed, rid, repo.head!, Number(key), signal),
    [seed, rid, repo.head],
  );
  const result = useResource(load, String(page));
  return !result.data || result.loading || result.error ? (
    <Notice resource={result} loading="Reading history…" />
  ) : (
    <>
      <ol className="history-list">
        {result.data.map((c) => (
          <li key={c.id}>
            <GitCommitHorizontal size={18} aria-hidden />
            <a href={explorerUrl(seed, rid) + "/commits/" + c.id} target="_blank" rel="noreferrer">
              <strong>{c.summary || "Untitled commit"}</strong>
              <small>
                {c.author.name} · <time dateTime={new Date(c.committer.time * 1000).toISOString()}>{day(c.committer.time)}</time>
              </small>
              <code>{c.id.slice(0, 8)}</code>
            </a>
          </li>
        ))}
      </ol>
      <nav aria-label="History pages" className="code-pages">
        {page > 0 && <button className="subtle" onClick={() => setPage(page - 1)}>Newer</button>}
        {result.data.length === 30 && <button className="subtle" onClick={() => setPage(page + 1)}>Older</button>}
      </nav>
    </>
  );
}

const STATUSES = { issues: ["open", "closed"], patches: ["open", "draft", "merged", "archived"] } as const;

function RadList({ route, repo }: { route: RepoRoute; repo: RadRepo }) {
  const { seed, rid } = route;
  const issues = route.tab === "issues";
  const [status, setStatus] = useState<string>("open");
  const [page, setPage] = useState(0);
  const load = useCallback(
    async (key: string, signal: AbortSignal) => {
      const [s, p] = key.split(":");
      return issues ? radicle.issues(seed, rid, s, Number(p), signal) : radicle.patches(seed, rid, s, Number(p), signal);
    },
    [seed, rid, issues],
  );
  const result = useResource(load, status + ":" + page);
  const counts = issues ? repo.issues : repo.patches;
  const Icon = issues ? CircleDot : GitPullRequest;
  return (
    <>
      <div className="section-bar rad-filter" role="tablist" aria-label="Status">
        {STATUSES[route.tab as "issues" | "patches"].map((s) => (
          <button
            key={s}
            role="tab"
            aria-selected={status === s}
            className={status === s ? "active" : ""}
            onClick={() => {
              setStatus(s);
              setPage(0);
            }}
          >
            {s[0].toUpperCase() + s.slice(1)} <small>{counts[s] ?? 0}</small>
          </button>
        ))}
      </div>
      {!result.data || result.loading || result.error ? (
        <Notice resource={result} loading={"Loading " + route.tab + "…"} />
      ) : result.data.length ? (
        <>
          <ul className="topics">
            {result.data.map((row) => {
              const opened = "discussion" in row ? row.discussion[0]?.timestamp : row.revisions[0]?.timestamp;
              return (
                <li key={row.id}>
                  <a href={radHref(seed, rid, route.tab, row.id)}>
                    <Icon size={18} aria-hidden />
                    <span className="topic-text">
                      <strong>{row.title}</strong>
                      <small>
                        {authorName(row.author)}
                        {opened ? " · " + day(opened) : ""} · <code>{row.id.slice(0, 7)}</code>
                        {row.labels.length ? " · " + row.labels.join(", ") : ""}
                      </small>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
          <nav aria-label="Pages" className="code-pages">
            {page > 0 && <button className="subtle" onClick={() => setPage(page - 1)}>Newer</button>}
            {result.data.length === 30 && <button className="subtle" onClick={() => setPage(page + 1)}>Older</button>}
          </nav>
        </>
      ) : (
        <>
          <p className="notice">
            No {page ? "more " : ""}
            {status} {route.tab}.
          </p>
          {page > 0 && (
            <nav aria-label="Pages" className="code-pages">
              <button className="subtle" onClick={() => setPage(page - 1)}>Newer</button>
            </nav>
          )}
        </>
      )}
    </>
  );
}

function RevisionDiff({ seed, rid, revision }: { seed: string; rid: string; revision: RadRevision }) {
  const [open, setOpen] = useState(false);
  const result = useResource(
    useCallback(
      (key: string, signal: AbortSignal) => (key ? radicle.diff(seed, rid, revision.base, revision.oid, signal) : new Promise<never>(() => {})),
      [seed, rid, revision.base, revision.oid],
    ),
    open ? revision.oid : "",
  );
  return (
    <details className="rad-diff" onToggle={(event) => setOpen((event.target as HTMLDetailsElement).open)}>
      <summary>
        Changes <code>{revision.base.slice(0, 7)}</code>…<code>{revision.oid.slice(0, 7)}</code>
        {result.data?.stats && (
          <small>
            {" "}
            · {result.data.stats.filesChanged} files · +{result.data.stats.insertions} −{result.data.stats.deletions}
          </small>
        )}
      </summary>
      {open && (!result.data || result.error ? <Notice resource={result} loading="Loading the diff…" /> : <Diff diff={unifiedDiff(result.data)} />)}
    </details>
  );
}

function PatchView({ seed, rid, patch }: { seed: string; rid: string; patch: RadPatch }) {
  return (
    <>
      {patch.revisions.map((revision, index) => (
        <section className="changes" key={revision.id}>
          <h3>
            {index === 0 ? "Opened" : "Revision " + (index + 1)} by <Author author={revision.author} /> ·{" "}
            <time dateTime={new Date(revision.timestamp * 1000).toISOString()}>{day(revision.timestamp)}</time>
          </h3>
          {revision.description && <Markdown text={revision.description} seed={seed} rid={rid} />}
          <RevisionDiff seed={seed} rid={rid} revision={revision} />
          {revision.reviews.map((review) => (
            <div className="review" key={review.id}>
              <Author author={review.author} /> ·{" "}
              {review.verdict === "accept" ? "Accepted" : review.verdict === "reject" ? "Rejected" : "Reviewed"}
              {review.summary && <Markdown text={review.summary} seed={seed} rid={rid} />}
            </div>
          ))}
          {revision.discussions.map((comment) => (
            <div className="review" key={comment.id}>
              <Author author={comment.author} /> · {day(comment.timestamp)}
              <Markdown text={comment.body} seed={seed} rid={rid} />
            </div>
          ))}
        </section>
      ))}
      {patch.merges.map((merge) => (
        <p className="byline" key={merge.commit}>
          Merged by <Author author={merge.author} /> as <code>{merge.commit.slice(0, 8)}</code> · {day(merge.timestamp)}
        </p>
      ))}
    </>
  );
}

function RadRecord({ route }: { route: RepoRoute }) {
  const { seed, rid, id, tab } = route;
  const issues = tab === "issues";
  const load = useCallback(
    async (key: string, signal: AbortSignal): Promise<RadIssue | RadPatch> => {
      const record = await (issues ? radicle.issue(seed, rid, key, signal) : radicle.patch(seed, rid, key, signal));
      if (record.id !== key) throw new RadicleError(0, seed + " answered with a different record. Try another seed.");
      return record;
    },
    [seed, rid, issues],
  );
  const result = useResource(load, id!);
  const record = result.data;
  return (
    <>
      <div className="section-bar">
        <a href={radHref(seed, rid, tab)}>← All {tab}</a>
        <a href={explorerUrl(seed, rid) + "/" + tab + "/" + id} target="_blank" rel="noreferrer">
          On radicle.network <ArrowUpRight size={13} />
        </a>
      </div>
      {!record || result.error ? (
        <Notice resource={result} loading="Loading…" />
      ) : (
        <article className="thread">
          <h2>{record.title}</h2>
          <p className="byline">
            <span className={"rad-status " + record.state.status}>{record.state.status}</span> · <Author author={record.author} /> ·{" "}
            <code>{record.id.slice(0, 8)}</code>
            {record.labels.length > 0 && " · " + record.labels.join(", ")}
          </p>
          {"discussion" in record
            ? record.discussion.map((comment, index) => (
                <div className="review" key={comment.id}>
                  <Author author={comment.author} /> · {index === 0 ? "opened " : ""}
                  {day(comment.timestamp)}
                  <Markdown text={comment.body} seed={seed} rid={rid} />
                </div>
              ))
            : <PatchView seed={seed} rid={rid} patch={record} />}
          <ContributeNote rid={rid} tab={tab} id={id} />
        </article>
      )}
    </>
  );
}

function ContributeNote({ rid, tab, id }: { rid: string; tab: RadTab; id?: string }) {
  // The command goes into a shell, so build it only from identifiers the route validated.
  if (!isRid(rid) || (id !== undefined && !isSha(id))) return null;
  const command =
    tab === "issues"
      ? id
        ? `rad issue comment ${id.slice(0, 7)}`
        : "rad issue open"
      : id
        ? `rad patch review ${id.slice(0, 7)}`
        : "git push rad HEAD:refs/patches";
  return (
    <aside className="rad-contribute">
      <p>
        Commenting, reviewing and opening patches publish signed objects to the Radicle network, which
        needs a Radicle node. Run this in a checkout of <code>{rid.slice(0, 12)}…</code>:
      </p>
      <CopyCommand command={command} label="Copy Radicle command" />
    </aside>
  );
}

function CopyToGitCommons({ seed, rid, repo }: { seed: string; rid: string; repo: RadRepo }) {
  const suggested = ("radicle/" + repo.name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "")).slice(0, 100);
  const [name, setName] = useState(suggested);
  const [state, setState] = useState<{ busy?: string; error?: string }>({});
  const target = name.trim().toLowerCase();
  const existing = replicas.has(target);
  const active = useRef<AbortController | undefined>(undefined);
  // Leaving the repository or switching seeds unmounts the form: stop its copy and its redirect.
  useEffect(() => () => active.current?.abort(), []);
  async function copy(event: React.FormEvent) {
    event.preventDefault();
    if (!isRepo(target) || mirrors.includes(target)) return setState({ error: "Choose an owner/name for the copy." });
    if (existing) return setState({ error: "You already have a repository with this name. Choose another." });
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    const update = (next: { busy?: string; error?: string }) => {
      if (!signal.aborted) setState(next);
    };
    try {
      update({ busy: "Downloading from " + seed + "…" });
      const { bundle } = await fetchRadicleBranch(seed, rid, repo.defaultBranch, repo.head, {
        signal,
        onBytes: (bytes) => update({ busy: "Downloading · " + (bytes / 1048576).toFixed(1) + " MiB" }),
      });
      // Create only: a copy saved under this name during the download is never overwritten.
      await importBundle(
        target,
        bundle,
        (n) => update({ busy: "Verifying every object · " + Math.round(n * 100) + "%" }),
        signal,
        undefined,
        undefined,
        undefined,
        true,
      );
      if (!signal.aborted) location.hash = "#/" + target + "/files";
    } catch (error) {
      update({ error: error instanceof Error ? error.message : String(error) });
    }
  }
  return (
    <form className="rad-copy" onSubmit={(event) => void copy(event)}>
      <label htmlFor="rad-copy-name">Copy into GitCommons as</label>
      <div className="form-row">
        <input
          id="rad-copy-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          readOnly={Boolean(state.busy)}
          autoCapitalize="off"
          spellCheck={false}
        />
        <button className="primary" disabled={Boolean(state.busy) || !repo.head}>
          <Download size={15} /> Copy
        </button>
      </div>
      <small>
        Full history of <code>{repo.defaultBranch}</code>, kept on this device. Your browser checks every
        Git object but trusts {seed} for which history is canonical, then signs the copy with a new key
        on this device. You can share it with peers or edit it.
      </small>
      {state.busy && <small role="status">{state.busy}</small>}
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  );
}

function RadSidebar({ seed, rid, repo }: { seed: string; rid: string; repo: RadRepo }) {
  // Clone commands go into a shell, so build them only from the validated route seed and RID.
  const commands = isSeedHost(seed) && isRid(rid);
  return (
    <aside>
      <section className="clone">
        <h2>
          <GitBranch size={18} /> Get the code
        </h2>
        <CopyToGitCommons seed={seed} rid={rid} repo={repo} />
        {commands && (
          <>
            <p>With Radicle installed</p>
            <CopyCommand command={"rad clone " + rid} label="Copy rad clone command" />
            <p>With Git only</p>
            <CopyCommand command={`git clone https://${seed}/${rid.slice(4)}.git`} label="Copy git clone command" />
          </>
        )}
      </section>
      <section>
        <h2>
          <ShieldCheck size={18} /> Delegates
        </h2>
        <p className="rad-threshold">
          {repo.threshold ?? 1} of {repo.delegates.length} must sign the canonical branch.
        </p>
        <ul className="rad-delegates">
          {repo.delegates.map((d) => (
            <li key={d.id} title={d.id}>
              <Users size={14} aria-hidden /> {d.alias ?? shortDid(d.id)} <code>{shortDid(d.id)}</code>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>
          <Network size={18} /> Network
        </h2>
        <p>
          {repo.seeding ? repo.seeding + " nodes seed this repository. " : ""}Read from <strong>{seed}</strong>.
        </p>
        <SeedPicker seed={seed} rid={rid} />
        <p>
          <a href={explorerUrl(seed, rid)} target="_blank" rel="noreferrer">
            Open on radicle.network <ArrowUpRight size={13} />
          </a>
        </p>
      </section>
    </aside>
  );
}

export function RadicleRepo({ route }: { route: RepoRoute }) {
  const { seed, rid, tab } = route;
  const info = useResource(
    useCallback(
      async (key: string, signal: AbortSignal) => {
        const repo = await radicle.repo(seed, key, signal);
        if (repo.rid !== key) throw new RadicleError(0, seed + " answered with a different repository. Try another seed.");
        return repo;
      },
      [seed],
    ),
    rid,
  );
  const repo = info.data;
  useEffect(() => {
    if (repo) document.title = repo.name + " · Radicle · GitCommons";
  }, [repo]);
  if (!repo)
    return (
      <main className="workspace">
        <Notice resource={info} loading={"Asking " + seed + " for " + rid + "…"} />
        {info.error && (
          <p className="notice">
            <SeedPicker seed={seed} rid={rid} />
          </p>
        )}
      </main>
    );
  const tabs: [RadTab, string, React.ReactNode, number?][] = [
    ["files", "Files", <Files size={17} key="f" />],
    ["history", "History", <History size={17} key="h" />],
    ["issues", "Issues", <CircleDot size={16} key="i" />, repo.issues.open],
    ["patches", "Patches", <GitPullRequest size={16} key="p" />, repo.patches.open],
  ];
  return (
    <main className="workspace">
      <header className="project-head">
        <div className="hero rad-hero">
          <div className="hero-content">
            <a className="owner" href={radHref(seed)}>
              <Network size={16} /> Radicle
            </a>
            <h1>{repo.name}</h1>
            {repo.description && <p>{repo.description}</p>}
          </div>
        </div>
        <div className="project-meta">
          <span>
            <GitBranch size={15} /> {repo.defaultBranch}
          </span>
          {repo.head && (
            <span>
              <GitCommitHorizontal size={15} /> <code>{repo.head.slice(0, 8)}</code>
            </span>
          )}
          <span title={rid}>
            <code>{rid}</code>
          </span>
          <span className="source-label">
            <Network size={14} /> Live from {seed}
          </span>
        </div>
      </header>
      <div className="columns">
        <div className="reader">
          <nav className="tabs" aria-label="Repository">
            {tabs.map(([key, label, icon, count]) => (
              <a key={key} href={radHref(seed, rid, key)} aria-current={tab === key ? "page" : undefined}>
                {icon} {label}
                {count ? <small className="tab-count">{count}</small> : null}
              </a>
            ))}
          </nav>
          {!repo.head && (tab === "files" || tab === "history") ? (
            <p className="notice">This seed did not report the canonical head. Try another seed.</p>
          ) : tab === "files" ? (
            <RadFiles route={route} repo={repo} />
          ) : tab === "history" ? (
            <RadHistory route={route} repo={repo} />
          ) : route.id ? (
            <RadRecord route={route} />
          ) : (
            <>
              <RadList key={tab} route={route} repo={repo} />
              <ContributeNote rid={rid} tab={tab} />
            </>
          )}
        </div>
        <RadSidebar seed={seed} rid={rid} repo={repo} />
      </div>
    </main>
  );
}
