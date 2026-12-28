import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Search, X } from "lucide-react";
import { mirrorHref } from "./project.ts";
import { matchPaths } from "./paths.ts";
import { loadPaths } from "./snapshot.ts";
import { Notice, useResource } from "./resource.tsx";

export const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

function Results({
  repo,
  sha,
  at,
  query,
  close,
}: {
  repo: string;
  sha: string;
  at: string;
  query: string;
  close: () => void;
}) {
  const result = useResource(loadPaths, JSON.stringify([repo, sha]));
  const found = useMemo(() => matchPaths(result.data ?? [], query), [result.data, query]);
  if (!result.data || result.error) return <Notice resource={result} loading="Listing files…" />;
  return found.length ? (
    <ul className="file-list find-results">
      {found.map((path) => (
        <li key={path}>
          <a href={mirrorHref(repo, "files", at, path)} onClick={close}>
            <FileText size={16} aria-hidden />
            <span>{path}</span>
          </a>
        </li>
      ))}
    </ul>
  ) : (
    <p role="status" className="notice">
      No file name matches “{query}”.
    </p>
  );
}

/** Jump to any file of a revision by name. Press T, as on GitHub. */
export function FindFile({ repo, sha, at = sha }: { repo: string; sha: string; at?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const show = () => {
    setOpen(true);
    if (!dialog.current?.open) dialog.current?.showModal();
    // showModal focuses the first control, which is Close.
    dialog.current?.querySelector("input")?.focus();
  };
  const close = () => dialog.current?.close();
  useEffect(() => {
    function press(event: KeyboardEvent) {
      if (
        event.key !== "t" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        typing(event.target)
      )
        return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      show();
    }
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
  function move(event: React.KeyboardEvent) {
    const links = [
      ...(dialog.current?.querySelectorAll<HTMLAnchorElement>(".find-results a") ?? []),
    ];
    if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      links[0]?.click();
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const next =
      links.indexOf(document.activeElement as HTMLAnchorElement) +
      (event.key === "ArrowDown" ? 1 : -1);
    if (next < 0) dialog.current?.querySelector("input")?.focus();
    else links[Math.min(next, links.length - 1)]?.focus();
  }
  return (
    <>
      <button className="code-link find-file" onClick={show} title="Go to file (T)">
        <Search size={15} /> Go to file
      </button>
      <dialog
        ref={dialog}
        className="find-dialog"
        aria-labelledby="find-title"
        onKeyDown={move}
        onClose={() => {
          setOpen(false);
          setQuery("");
        }}
      >
        <div className="dialog-title">
          <h2 id="find-title">Go to file</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X size={20} />
          </button>
        </div>
        <input
          type="search"
          aria-label="File name"
          placeholder="Type part of a name or path"
          autoCapitalize="off"
          spellCheck={false}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {open && <Results repo={repo} sha={sha} at={at} query={query} close={close} />}
      </dialog>
    </>
  );
}
