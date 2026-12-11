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
import { mirrorHref } from "./project.js";
import { Notice, useResource } from "./resource.jsx";

function api(endpoint, sha, path, page) {
  const url = new URL("api/mirror/" + endpoint, document.baseURI);
  if (sha) url.searchParams.set("rev", sha);
  if (path) url.searchParams.set("path", path);
  if (page > 1) url.searchParams.set("page", page);
  return url.href;
}
async function loadJson(url, signal) {
  const response = await fetch(url, { signal, credentials: "omit" });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(
      "The Files and History reader needs a local GitCommons server with a verified Radicle mirror.",
    );
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not read the local mirror.");
  return data;
}
export const loadMirrorProject = (_, signal) => loadJson(api("project"), signal);

function Breadcrumbs({ path, sha }) {
  const parts = path ? path.split("/") : [];
  return (
    <nav className="file-path" aria-label="File path">
      <a href={mirrorHref("files", sha)}>GitCommons</a>
      {parts.map((part, i) => (
        <React.Fragment key={i}>
          <ChevronRight size={14} aria-hidden />
          {i === parts.length - 1 ? (
            <strong aria-current="page">{part}</strong>
          ) : (
            <a href={mirrorHref("files", sha, parts.slice(0, i + 1).join("/"))}>{part}</a>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

function sizeLabel(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MiB";
}
function FileTree({ entries, sha, path }) {
  const sorted = [...entries].sort(
    (a, b) => Number(b.type === "tree") - Number(a.type === "tree") || a.name.localeCompare(b.name),
  );
  return (
    <ul className="file-list">
      {sorted.map((entry) => {
        const Icon = entry.type === "tree" ? Folder : entry.mode === "120000" ? Link2 : FileText;
        return (
          <li key={entry.name}>
            <a href={mirrorHref("files", sha, [path, entry.name].filter(Boolean).join("/"))}>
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

function Files({ path, sha, head }) {
  const result = useResource(loadJson, api("files", sha, path));
  return (
    <>
      <div className="code-heading">
        <Breadcrumbs path={path} sha={sha} />
        <a className="code-link" href={mirrorHref("history", sha, path)}>
          <History size={15} />
          {path ? "Path history" : "Commit history"}
        </a>
      </div>
      <div className="revision">
        <GitCommitHorizontal size={15} />
        <span>{sha === head ? "Mirror head" : "Historical commit"}</span>
        <a title={sha} href={mirrorHref("files", sha, path)}>
          <code>{sha.slice(0, 8)}</code>
        </a>
        {sha !== head && (
          <a className="latest-link" href={mirrorHref("files")}>
            Latest files
          </a>
        )}
      </div>
      {result.error || result.loading ? (
        <Notice resource={result} loading="Reading Git object…" />
      ) : result.data.type === "tree" ? (
        <FileTree entries={result.data.entries} sha={sha} path={path} />
      ) : result.data.type === "commit" ? (
        <p className="notice">
          Submodule at <code>{result.data.oid}</code>.
        </p>
      ) : (
        <>
          <div className="blob-meta">
            <span>
              {result.data.mode === "120000" ? "Symbolic link" : "File"} ·{" "}
              {sizeLabel(result.data.size)}
            </span>
            <a className="code-link" href={api("download", sha, path)} download>
              <Download size={14} /> Download
            </a>
          </div>
          {typeof result.data.text === "string" ? (
            <pre className="blob-source" tabIndex={0} aria-label="File content">
              <code>{result.data.text}</code>
            </pre>
          ) : (
            <p className="notice">Download this file to view its contents.</p>
          )}
        </>
      )}
    </>
  );
}
function Commits({ path, sha }) {
  const [page, setPage] = useState(1);
  const result = useResource(loadJson, api("history", sha, path, page));
  return (
    <>
      <div className="code-heading">
        <h2>{path ? "Path history" : "Commit history"}</h2>
        <a className="code-link" href={mirrorHref("files", sha, path)}>
          <Folder size={15} /> Browse files
        </a>
      </div>
      <div className="revision">
        {path && <span>{path} · </span>}From <code title={sha}>{sha.slice(0, 8)}</code>
      </div>
      {result.error || result.loading ? (
        <Notice resource={result} loading="Reading commit history…" />
      ) : (
        <>
          {result.data.commits.length ? (
            <ol className="history-list">
              {result.data.commits.map((c) => (
                <li key={c.sha}>
                  <GitCommitHorizontal size={18} aria-hidden />
                  <a href={mirrorHref("files", c.sha, path)}>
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
                    </small>
                    <code>{c.sha.slice(0, 8)}</code>
                  </a>
                </li>
              ))}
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
export function MirrorBrowser({ route, project }) {
  if (!project.data || project.error)
    return <Notice resource={project} loading="Opening the local Radicle mirror…" />;
  const head = project.data.head.sha;
  const sha = route.rev && route.rev !== "HEAD" ? route.rev : head;
  return route.tab === "history" ? (
    <Commits key={sha + "/" + route.path} path={route.path} sha={sha} />
  ) : (
    <Files path={route.path} sha={sha} head={head} />
  );
}
