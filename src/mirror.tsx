import type { Mirror, Route, Resource, FileEntry, Commit } from "./types.ts";
import React, { useState } from "react";
import {
  ChevronRight,
  Download,
  FileText,
  Folder,
  GitCommitHorizontal,
  History,
  Link2,
} from "lucide-react";
import { commitHref, mirrorHref, publicProject, replicas, savedSnapshots } from "./project.ts";
import { CommitPage } from "./commit.tsx";
import { bundlePath } from "./git/public.ts";
import { Notice, useResource } from "./resource.tsx";

import { blobUrl, findReadme, localBlob, mirrorBase, loadFiles, loadHistory } from "./snapshot.ts";
import { Code } from "./code.tsx";
import { FindFile } from "./find-file.tsx";
import Readme, { Markdown } from "./readme.tsx";

import { editable } from "./patch.ts";
import { EditableFile } from "./contribute.tsx";
export function DownloadGit({
  repo,
  oid,
  head,
  name,
  text,
  children,
}: {
  repo: string;
  oid?: string;
  head?: string;
  name: string;
  text?: string;
  children: React.ReactNode;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [requested, setRequested] = useState(false);
  const origin = publicProject(repo);
  const local = replicas.has(repo) || !!(origin && (oid || savedSnapshots.has(repo)));
  const deferred = !!(origin && oid && text === undefined && !savedSnapshots.has(repo));
  React.useEffect(() => {
    if (!local || (deferred && !requested)) return;
    let active = true,
      link = "";
    const controller = new AbortController();
    const file =
      text === undefined
        ? localBlob(repo, oid, controller.signal)
        : Promise.resolve(new Blob([text], { type: "application/octet-stream" }));
    file
      .then((blob) => {
        if (active) {
          link = URL.createObjectURL(blob);
          setError("");
          setUrl(link);
          if (deferred) {
            const download = document.createElement("a");
            download.href = link;
            download.download = name;
            download.click();
          }
        }
      })
      .catch((e) => {
        if (active) {
          setError(e.message);
          setRequested(false);
        }
      });
    return () => {
      active = false;
      controller.abort();
      if (link) URL.revokeObjectURL(link);
    };
  }, [repo, oid, head, local, text, deferred, requested, name]);
  if (deferred && !url)
    return (
      <>
        {error && <span role="alert">{error}</span>}
        <button
          className="code-link"
          disabled={requested}
          onClick={() => {
            setError("");
            setRequested(true);
          }}
        >
          {requested ? "Downloading…" : children}
        </button>
      </>
    );
  if (error) return <span role="alert">{error}</span>;
  const href = local
    ? url
    : origin
      ? bundlePath(origin)
      : oid
        ? blobUrl(repo, oid)
        : mirrorBase(repo) + head + ".bundle";
  return (
    <a className={oid ? "code-link" : "subtle"} href={href || undefined} download={name}>
      {children}
    </a>
  );
}
type FileProps = { repo: string; path: string; sha: string };
function Breadcrumbs({ repo, path, sha }: FileProps) {
  const parts = path ? path.split("/") : [];
  return (
    <nav className="file-path" aria-label="File path">
      <a href={mirrorHref(repo, "files", sha)}>
        {repo === "bitsocialnet/gitcommons" ? "GitCommons" : repo.split("/")[1]}
      </a>
      {parts.map((part, i) => (
        <React.Fragment key={i}>
          <ChevronRight size={14} aria-hidden />
          {i === parts.length - 1 ? (
            <strong aria-current="page">{part}</strong>
          ) : (
            <a href={mirrorHref(repo, "files", sha, parts.slice(0, i + 1).join("/"))}>{part}</a>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

function sizeLabel(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MiB";
}
function FileTree({ repo, entries, sha, path }: FileProps & { entries: FileEntry[] }) {
  const sorted = [...entries].sort(
    (a, b) => Number(b.type === "tree") - Number(a.type === "tree") || a.name.localeCompare(b.name),
  );
  return (
    <ul className="file-list">
      {sorted.map((entry) => {
        const Icon = entry.type === "tree" ? Folder : entry.mode === "120000" ? Link2 : FileText;
        return (
          <li key={entry.name}>
            <a href={mirrorHref(repo, "files", sha, [path, entry.name].filter(Boolean).join("/"))}>
              <Icon size={17} aria-hidden />
              <span>{entry.name}</span>
              {entry.type === "tree" ? (
                <ChevronRight className="file-detail" size={14} aria-hidden />
              ) : (
                <small className="file-detail">
                  {entry.size === null ? "Submodule" : sizeLabel(entry.size)}
                </small>
              )}
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function Files({
  repo,
  path,
  sha,
  mirror,
  community,
  edit,
}: FileProps & { mirror: Mirror; community?: string; edit?: boolean }) {
  const latest = mirror.head;
  const current = sha === latest.sha;
  const result = useResource(loadFiles, JSON.stringify([repo, sha, path]));
  return (
    <>
      <div className="code-heading">
        <Breadcrumbs repo={repo} path={path} sha={sha} />
        <FindFile repo={repo} sha={sha} />
        {/* The History tab already lists the whole branch. */}
        {(path || !current) && (
          <a className="code-link" href={mirrorHref(repo, "history", sha, path)}>
            <History size={15} />
            {path ? "Path history" : "Commit history"}
          </a>
        )}
      </div>
      <div className="revision">
        <GitCommitHorizontal size={15} />
        {current && !path ? (
          <>
            <a className="revision-subject" title={latest.subject} href={commitHref(repo, sha)}>
              {latest.subject || "Untitled commit"}
            </a>
            <span className="revision-by">
              {latest.author} ·{" "}
              <time dateTime={latest.date}>
                {new Date(latest.date).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                })}
              </time>
            </span>
          </>
        ) : (
          <>
            <span>{current ? "Latest commit" : "Historical commit"}</span>
            <a title={sha} href={commitHref(repo, sha)}>
              <code>{sha.slice(0, 8)}</code>
            </a>
          </>
        )}
        {!current && (
          <a className="latest-link" href={mirrorHref(repo, "files")}>
            Latest files
          </a>
        )}
      </div>
      {!result.data || result.error || result.loading ? (
        <Notice resource={result} loading="Reading Git object…" />
      ) : result.data.type === "tree" ? (
        <>
          <FileTree repo={repo} entries={result.data.entries} sha={sha} path={path} />
          {current && !path && findReadme(result.data.entries) && (
            <section className="rad-readme" aria-label="README">
              <h2>
                <FileText size={17} /> {findReadme(result.data.entries)!.name}
              </h2>
              {/* A copy saved from a peer replaces a README the site could not load. */}
              <Readme key={String(savedSnapshots.has(repo))} repo={repo} mirror={mirror} />
            </section>
          )}
        </>
      ) : result.data.type === "commit" ? (
        <p className="notice">
          Submodule at <code>{result.data.oid}</code>.
        </p>
      ) : (
        <>
          <div className="blob-meta">
            <span>
              {result.data.mode === "120000" ? "Symbolic link" : "File"} ·{" "}
              {sizeLabel(result.data.size ?? 0)}
            </span>
            <DownloadGit
              key={result.data.oid}
              repo={repo}
              oid={result.data.oid}
              text={result.data.text}
              name={path.split("/").at(-1)!}
            >
              <Download size={14} /> Download
            </DownloadGit>
          </div>
          {editable(result.data, path) ? (
            <EditableFile
              key={(edit ? "edit:" : "") + sha + "/" + path}
              open={edit}
              before={result.data.text}
              community={community}
              base={{ repo, sha, path, oid: result.data.oid }}
            >
              {/\.(?:md|markdown)$/i.test(path) && (
                <Markdown repo={repo} mirror={mirror} path={path} markdown={result.data.text} />
              )}
            </EditableFile>
          ) : typeof result.data.text === "string" ? (
            <Code text={result.data.text} path={path} />
          ) : (
            <p className="notice">Download this file to view its contents.</p>
          )}
        </>
      )}
    </>
  );
}
function ChangedFiles({ repo, commit }: { repo: string; commit: Commit }) {
  const paths = [...new Set(commit.changes.flat())].sort();
  const directories = new Set(
    paths.filter((name) => name.includes("/")).map((name) => name.slice(0, name.lastIndexOf("/"))),
  );
  const files = paths.filter((name) => !directories.has(name));
  if (!files.length) return null;
  return (
    <details className="changed-files" open={files.length <= 12}>
      <summary>
        {files.length} changed {files.length === 1 ? "file" : "files"}
      </summary>
      {files.map((name) =>
        commit.deleted?.includes(name) ? (
          <span key={name}>{name} · deleted</span>
        ) : (
          <a key={name} href={mirrorHref(repo, "files", commit.sha, name)}>
            {name}
          </a>
        ),
      )}
    </details>
  );
}

function Commits({ repo, path, sha, head }: FileProps & { head: string }) {
  const [page, setPage] = useState(1);
  const result = useResource(loadHistory, JSON.stringify([repo, head, sha, path, page]));
  return (
    <>
      <div className="code-heading">
        <h2>{path ? "Path history" : "Commit history"}</h2>
        <a className="code-link" href={mirrorHref(repo, "files", sha, path)}>
          <Folder size={15} /> Browse files
        </a>
      </div>
      <div className="revision">
        {path && <span>{path} · </span>}From <code title={sha}>{sha.slice(0, 8)}</code>
      </div>
      {!result.data || result.error || result.loading ? (
        <Notice resource={result} loading="Reading commit history…" />
      ) : (
        <>
          {result.data.commits.length ? (
            <ol className="history-list">
              {result.data.commits.map((c) => {
                const deleted = path && c.deleted?.includes(path);
                return (
                  <li key={c.sha}>
                    <GitCommitHorizontal size={18} aria-hidden />
                    <a href={commitHref(repo, c.sha)}>
                      <strong>{c.subject || "Untitled commit"}</strong>
                      <small>
                        {c.author} ·{" "}
                        <time dateTime={c.date}>
                          {new Date(c.date).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </time>
                        {deleted && " · Path deleted"}
                      </small>
                      <code>{c.sha.slice(0, 8)}</code>
                    </a>
                    <a
                      className="browse-revision"
                      href={mirrorHref(repo, "files", c.sha, deleted ? "" : path)}
                    >
                      <Folder size={15} /> {path && !deleted ? "View path" : "Files"}
                    </a>
                    {sha !== head && c.sha === sha && !path && (
                      <ChangedFiles repo={repo} commit={c} />
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="notice">No commits for this path.</p>
          )}
          {(page > 1 || result.data.hasMore) && (
            <nav aria-label="History pages" className="code-pages">
              {page > 1 && <button onClick={() => setPage(page - 1)}>Previous page</button>}
              {result.data.hasMore && <button onClick={() => setPage(page + 1)}>Next page</button>}
            </nav>
          )}
        </>
      )}
    </>
  );
}
export function MirrorBrowser({
  route,
  project,
  community,
}: {
  route: Route;
  community?: string;
  project: Resource<Mirror>;
}) {
  if (!project.data || project.error)
    return <Notice resource={project} loading="Opening the published snapshot…" />;
  const repo = route.repo;
  const head = project.data.head.sha;
  if (route.tab === "history" && route.id)
    return <CommitPage repo={repo} key={route.id} head={head} sha={route.id} />;
  const sha = route.rev && route.rev !== "HEAD" ? route.rev : head;
  return route.tab === "history" ? (
    <Commits
      repo={repo}
      head={head}
      key={sha + "/" + route.path}
      path={route.path || ""}
      sha={sha}
    />
  ) : (
    <Files
      community={community}
      repo={repo}
      path={route.path || ""}
      sha={sha}
      edit={route.edit}
      mirror={project.data}
    />
  );
}
