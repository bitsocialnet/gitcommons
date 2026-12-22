import { useState } from "react";
import { createTwoFilesPatch } from "diff";
import { Diff } from "./collaboration.tsx";
import { commitHref, mirrorHref } from "./project.ts";
import { Notice, useResource } from "./resource.tsx";
import { fileAt, loadHistory } from "./snapshot.ts";

type Comparison = { repo: string; sha: string; base?: string; path: string };

async function compare(key: string, signal: AbortSignal) {
  const { repo, sha, base, path }: Comparison = JSON.parse(key);
  const [before, after] = await Promise.all([
    fileAt(repo, base ?? null, path, signal),
    fileAt(repo, sha, path, signal),
  ]);
  const label = !before ? "Added" : !after ? "Deleted" : "Modified";
  const mode =
    before && after && before.mode !== after.mode ? before.mode + " → " + after.mode : "";
  const content = (file: typeof before) =>
    !file ? "" : file.type === "commit" ? "Subproject commit " + file.oid + "\n" : file.text;
  const a = content(before),
    b = content(after);
  if (a === undefined || b === undefined)
    return { label, mode, message: "Binary file or larger than 1 MiB." };
  if (a === b) return { label, mode, message: "No text changes." };
  const diff = createTwoFilesPatch(
    before ? "a/" + path : "/dev/null",
    after ? "b/" + path : "/dev/null",
    a,
    b,
    "",
    "",
    { timeout: 600, maxEditLength: 5000 },
  );
  return diff
    ? { label, mode, diff: diff.slice(diff.indexOf("@@ ")) }
    : { label, mode, message: "Change too large to display." };
}

function FileChange(props: Comparison) {
  const { repo, sha, base, path } = props;
  const result = useResource(compare, JSON.stringify(props));
  if (!result.data || result.error) return <Notice resource={result} loading="Comparing files…" />;
  const { label, mode, message, diff } = result.data;
  return (
    <div className="changes">
      <div className="revision">
        <strong>{label}</strong> {mode}
        {base && label !== "Added" && <a href={mirrorHref(repo, "files", base, path)}>Before</a>}
        {label !== "Deleted" && <a href={mirrorHref(repo, "files", sha, path)}>After</a>}
      </div>
      {diff ? <Diff diff={diff} /> : <p className="notice">{message}</p>}
    </div>
  );
}

function FileComparison({ expanded, ...props }: Comparison & { expanded: boolean }) {
  const [open, setOpen] = useState(expanded);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{props.path}</summary>
      {open && <FileChange {...props} />}
    </details>
  );
}

export function CommitPage({ repo, head, sha }: { repo: string; head: string; sha: string }) {
  const [parent, setParent] = useState(0);
  const [limit, setLimit] = useState(50);
  const result = useResource(loadHistory, JSON.stringify([repo, head, sha, "", 1]));
  const commit = result.data?.commits[0];
  if (!commit || result.error) return <Notice resource={result} loading="Reading commit…" />;
  const paths = new Set(commit.changes[parent]);
  // Changes include parent directory IDs for path history.
  for (const name of commit.changes[parent]) {
    const cut = name.lastIndexOf("/");
    if (cut >= 0) paths.delete(name.slice(0, cut));
  }
  const files = [...paths].sort();
  const base = commit.parents[parent];
  return (
    <article className="commit-view">
      <div className="code-heading">
        <h2>{commit.subject || "Untitled commit"}</h2>
        <span>
          {commit.author} · {new Date(commit.date).toLocaleDateString()}
        </span>
        <a href={mirrorHref(repo, "files", sha)}>Browse files at {sha.slice(0, 8)}</a>
      </div>
      <div className="revision">
        {files.length} changed {files.length === 1 ? "file" : "files"}
        {commit.parents.length > 1 ? (
          <label>
            Compare with{" "}
            <select
              value={parent}
              onChange={(event) => {
                setParent(Number(event.target.value));
                setLimit(50);
              }}
            >
              {commit.parents.map((id, i) => (
                <option key={id} value={i}>
                  Parent {i + 1} · {id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        ) : base ? (
          <a href={commitHref(repo, base)}>Parent {base.slice(0, 8)}</a>
        ) : (
          "Initial commit"
        )}
      </div>
      {files.slice(0, limit).map((path, i) => (
        <FileComparison
          key={base + "/" + path}
          repo={repo}
          sha={sha}
          base={base}
          path={path}
          expanded={i === 0}
        />
      ))}
      {files.length > limit && (
        <button className="more" onClick={() => setLimit(limit + 50)}>
          Show more files
        </button>
      )}
    </article>
  );
}
