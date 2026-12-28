import { useRef, useState, useEffect, type ReactNode } from "react";
import { Download, PencilLine, Link2 } from "lucide-react";
import {
  hasProject,
  isRepo,
  mirrorHref,
  publicProject,
  replicas,
  savedSnapshots,
} from "./project.ts";
import {
  change,
  createPatch,
  editable,
  readEdit,
  reviewHash,
  type Edit,
  type Base,
} from "./patch.ts";
import { getReplica, snapshotKey } from "./git/library.ts";
import { loadFiles } from "./snapshot.ts";
import { draftKey, otherDraft, readDraft, type Draft } from "./drafts.ts";
import { later } from "./later.tsx";
import { Notice, useResource } from "./resource.tsx";
import { Code } from "./code.tsx";
import { PatchDiff } from "./inbox/diff.tsx";
import { forProject } from "./inbox/target.ts";
import { SubmitPatch } from "./inbox/submit.tsx";
import type { Submission } from "./inbox/messages.ts";

const Composer = later(
  () => import("./composer.tsx").then((m) => m.default),
  "The form for posting this patch",
);
type Proposal = { edit: Edit; diff: string };
function LocalCommit({ edit }: { edit: Edit }) {
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const original = replicas.get(edit.repo)?.replica;
  const snapshot = publicProject(edit.repo);
  const fork = !!snapshot || Boolean(original?.signature && !original.publisher);
  const [name, setName] = useState("");
  async function save(author: string) {
    const ctrl = new AbortController();
    active.current = ctrl;
    try {
      setProgress(0);
      setError("");
      const [{ importBundle }, { commitEdit }] = await Promise.all([
        import("./git/import.ts"),
        import("./git/create.ts"),
      ]);
      const repo = fork ? name.trim().toLowerCase() : edit.repo;
      if (fork && (!isRepo(repo) || hasProject(repo)))
        throw new Error("Choose an unused owner/repository name for the fork.");
      const bundle = await commitEdit(
        await getReplica(snapshot ? snapshotKey(edit.repo) : edit.repo),
        edit,
        author,
      );
      // A fork must not overwrite a copy saved under its name while this commit was being built.
      const project = await importBundle(
        repo,
        bundle,
        setProgress,
        ctrl.signal,
        undefined,
        undefined,
        undefined,
        fork,
      );
      location.hash = mirrorHref(repo, "files", project.head.sha, edit.path);
    } catch (e) {
      setProgress(undefined);
      setError(e instanceof Error ? e.message : "Could not save this commit.");
    }
  }
  return (
    <details className="local-commit">
      <summary>{fork ? "Commit to a fork" : "Commit to local branch"}</summary>
      <p>
        {snapshot
          ? "Apply this patch to a new local branch under your own key. The public project and its upstream stay unchanged."
          : fork
            ? "Create a new repository identity. Your saved copy will keep following the original publisher."
            : "This browser signs the new branch tip. Peers can receive it when you seed."}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(String(new FormData(e.currentTarget).get("author")));
        }}
      >
        <label>
          Author name
          <input name="author" required maxLength={100} placeholder="Your name or pseudonym" />
        </label>
        {fork && (
          <label>
            Fork name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={140}
              placeholder="owner/new-project"
            />
          </label>
        )}
        {progress === undefined ? (
          <button className="primary">{fork ? "Save fork" : "Save local commit"}</button>
        ) : (
          <progress aria-label="Saving commit" value={progress} />
        )}
      </form>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
const reviewKey = (repo: string) => "gitcommons.reviews:" + repo;
export function keptReviews(repo: string): string[] {
  try {
    const values = JSON.parse(localStorage.getItem(reviewKey(repo)) || "[]");
    if (!Array.isArray(values)) return [];
    return values.slice(0, 30).filter((token) => {
      try {
        return typeof token === "string" && !!readEdit(repo, token);
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
}
export function Preview({
  proposal,
  author,
  community,
  submitted,
  previous,
}: {
  proposal: Proposal;
  author?: boolean;
  community?: string;
  submitted?: () => void;
  previous?: Submission;
}) {
  const { edit, diff } = proposal;
  const inbox = author && forProject(edit.repo);
  const Export = inbox ? "details" : "div";
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState("");
  const hash = reviewHash(edit);
  const link = hash && new URL(hash, location.href).href;
  const token = hash?.split("/").at(-1);
  const [kept, setKept] = useState(() => !!token && keptReviews(edit.repo).includes(token));
  const snapshot = publicProject(edit.repo);
  const current = snapshot?.head ?? replicas.get(edit.repo)?.head.sha;
  function toggle() {
    if (!token) return;
    try {
      const tokens = keptReviews(edit.repo).filter((item) => item !== token);
      if (!kept && tokens.length >= 30)
        return setStatus("Remove a saved patch before keeping another.");
      if (!kept) tokens.unshift(token);
      localStorage.setItem(reviewKey(edit.repo), JSON.stringify(tokens));
      setKept(!kept);
      setStatus(kept ? "Removed from this browser." : "Saved in Patches on this device.");
    } catch {
      setStatus("Unable to save this review. Keep the link instead.");
    }
  }
  useEffect(() => {
    const download = URL.createObjectURL(new Blob([diff], { type: "text/x-patch" }));
    setUrl(download);
    return () => URL.revokeObjectURL(download);
  }, [diff]);
  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setStatus("Review link copied. Send it to the maintainer to share your change.");
    } catch {
      setStatus("Select the link above and copy it manually.");
    }
  }
  return (
    <article className="proposal">
      <h2>{edit.title}</h2>
      <p>
        {author ? "Preview" : "Shared proposal · Unverified author"} ·{" "}
        <a href={mirrorHref(edit.repo, "files", edit.sha, edit.path)}>
          {edit.path} at {edit.sha.slice(0, 8)}
        </a>
      </p>
      <PatchDiff diff={diff} path={edit.path} />
      {inbox && (
        <SubmitPatch target={inbox} edit={edit} submitted={submitted} previous={previous} />
      )}
      {current && current !== edit.sha ? (
        <p>
          This change targets an earlier commit. Check the{" "}
          <a href={mirrorHref(edit.repo, "files", current, edit.path)}>current file</a> before
          applying it.
        </p>
      ) : current && (!snapshot || savedSnapshots.has(edit.repo)) ? (
        <LocalCommit edit={edit} />
      ) : snapshot && !author ? (
        <p>
          Use <strong>Save offline</strong> above to try this change in a local fork.
        </p>
      ) : null}
      <Export className="patch-export">
        {inbox && <summary>Download or share manually</summary>}
        <div className="actions">
          {url && (
            <a
              className={link && author ? "subtle" : "primary"}
              href={url}
              download={edit.path.split("/").at(-1) + ".patch"}
            >
              <Download size={15} /> Download patch
            </a>
          )}
          {link && (
            <button className={author ? "primary" : "subtle"} onClick={copy}>
              <Link2 size={16} /> Copy review link
            </button>
          )}
          {snapshot && link && (
            <button className="subtle" onClick={toggle}>
              {kept ? "Remove saved patch" : "Save for review"}
            </button>
          )}
        </div>
        {link ? (
          <>
            <input
              aria-label="Review link"
              readOnly
              value={link}
              onFocus={(e) => e.target.select()}
            />
            <p>
              {status && <span role="status">{status} </span>}Anyone with the link and the base
              commit can read the change.{" "}
              {["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) &&
                "This host is local. On another device, open the same repository and paste everything from # onward."}
            </p>
          </>
        ) : (
          <p>This change is too large for a review link. You can still download the patch.</p>
        )}
      </Export>
      {!author && (
        <p>
          Review the diff before applying it. From a clean checkout at{" "}
          <code>{edit.sha.slice(0, 8)}</code>, run <code>git apply --check &lt;patch-file&gt;</code>
          , then <code>git apply &lt;patch-file&gt;</code>.
        </p>
      )}
      {author &&
        (community && hash && hash.length < 8000 ? (
          <Composer
            loading={<p>Loading discussion tools…</p>}
            repo={edit.repo}
            address={community}
            patch={{
              title: "[Patch] " + edit.title,
              content:
                "Proposed change to " +
                edit.repo +
                " · " +
                edit.path +
                " at " +
                edit.sha +
                "\n\n" +
                hash,
            }}
          />
        ) : !inbox ? (
          <p>
            {!community
              ? "Nothing is published automatically."
              : "This patch is too large to post."}{" "}
            Share the link or patch directly with a maintainer.
          </p>
        ) : null)}
    </article>
  );
}
async function loadReview(key: string, signal: AbortSignal) {
  const [repo, token] = JSON.parse(key);
  const edit = readEdit(repo, token);
  const file = await loadFiles(JSON.stringify([repo, edit.sha, edit.path]), signal);
  if (!editable(file, edit.path) || file.oid !== edit.oid)
    throw new Error("This proposal does not match the original file.");
  return { edit, diff: await createPatch(file.text, edit) };
}
export function Review({ repo, token }: { repo: string; token: string }) {
  const result = useResource(loadReview, JSON.stringify([repo, token]));
  return result.data ? (
    <Preview proposal={result.data} />
  ) : (
    <Notice resource={result} loading="Checking the original Git blob…" />
  );
}
type Editable = {
  base: Base;
  before: string;
  community?: string;
  previous?: Submission;
  /** Start in the editor. */
  open?: boolean;
  /** Patches go to the default branch, so files from other branches and tags are only shown. */
  readOnly?: boolean;
  /** A rendered view of the file, shown first with a switch to its source. */
  children?: ReactNode;
};
/** A file someone can edit, along with any draft of it that started from another commit. */
export function EditableFile(props: Editable) {
  const { base, previous, open } = props;
  const [other, setOther] = useState(() => otherDraft(base, previous?.id));
  // An edit link should bring back unfinished work rather than hide it.
  const [resumed, setResumed] = useState(
    () => !!open && !!other && !readDraft(draftKey(base, previous?.id)),
  );
  const notice = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (resumed) notice.current?.scrollIntoView();
  }, [resumed]);
  const version = other && (
    <a href={mirrorHref(other.repo, "files", other.sha, other.path)}>{other.sha.slice(0, 8)}</a>
  );
  if (props.readOnly) return <Editor {...props} open={false} />;
  if (other && resumed)
    return (
      <>
        <p className="notice" ref={notice}>
          Your draft started from commit {version}, and this file has changed since. Your patch will
          be based on that commit.{" "}
          <button onClick={() => setResumed(false)}>Use the version on this page</button>
        </p>
        <DraftAt
          {...props}
          base={other}
          closed={() => {
            setOther(otherDraft(base, previous?.id));
            setResumed(false);
          }}
        />
      </>
    );
  return (
    <>
      {other && (
        <p className="notice">
          You have an unfinished draft of this file from commit {version}.{" "}
          <button onClick={() => setResumed(true)}>Continue it</button>
        </p>
      )}
      <Editor {...props} />
    </>
  );
}
function DraftAt(props: Editable & { closed: () => void }) {
  const { repo, sha, path, oid } = props.base;
  const result = useResource(loadFiles, JSON.stringify([repo, sha, path]));
  const file = result.data;
  if (!file || result.error)
    return <Notice resource={result} loading="Reading the version your draft started from…" />;
  if (!editable(file, path) || file.oid !== oid)
    return <p className="notice">The version your draft started from is no longer available.</p>;
  return <Editor {...props} before={file.text} open />;
}
function Editor({
  base,
  before,
  community,
  previous,
  open = false,
  readOnly,
  children,
  closed,
}: Editable & { closed?: () => void }) {
  const [code, setCode] = useState(false);
  const key = draftKey(base, previous?.id);
  const [draft, setDraft] = useState(() => readDraft(key));
  const [editing, setEditing] = useState(open);
  const [preview, setPreview] = useState<Proposal>();
  const [storageError, setStorageError] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Discarding a draft invalidates any preview still being generated from it.
  const request = useRef(0);
  const editor = useRef<HTMLElement>(null);
  // An edit link is about the file, so skip past the project heading.
  useEffect(() => {
    if (open && !closed) editor.current?.scrollIntoView();
  }, [open, closed]);
  const original = before.replaceAll("\r\n", "\n");
  const prior = previous?.edit;
  const proposed =
    prior && prior.oid === base.oid
      ? (before.slice(0, prior.start) + prior.insert + before.slice(prior.end)).replaceAll(
          "\r\n",
          "\n",
        )
      : original;
  const { title, body } = draft ?? {
    title: prior?.title ?? ("Update " + base.path.split("/").at(-1)).slice(0, 100),
    body: proposed,
  };
  function update(value?: Draft) {
    setDraft(value);
    setError("");
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  function leave() {
    setEditing(false);
    closed?.();
  }
  async function propose() {
    const id = ++request.current;
    setBusy(true);
    try {
      const edit = change(
        base,
        before,
        before.includes("\r\n") ? body.replaceAll("\n", "\r\n") : body,
        title,
      );
      const proposal = { edit, diff: await createPatch(before, edit) };
      if (id === request.current) setPreview(proposal);
    } catch (e) {
      if (id === request.current)
        setError(e instanceof Error ? e.message : "Could not create this patch.");
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  if (!editing)
    return (
      <>
        {(!readOnly || children) && (
          <div className="edit-start">
            {!previous && children && (
              <div className="view-switch" role="group" aria-label="View">
                {(["Preview", "Code"] as const).map((name) => (
                  <button
                    key={name}
                    aria-pressed={(name === "Code") === code}
                    onClick={() => setCode(name === "Code")}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
            {!readOnly && (
              <button className="primary" onClick={() => setEditing(true)}>
                <PencilLine size={15} />
                {draft ? "Resume edit" : previous ? "Revise patch" : "Edit file"}
              </button>
            )}
          </div>
        )}
        {!previous && (children && !code ? children : <Code text={before} path={base.path} />)}
      </>
    );
  if (preview)
    return (
      <>
        <div className="edit-start">
          <button className="subtle" onClick={() => setPreview(undefined)}>
            ← Back to edit
          </button>
        </div>
        <Preview
          proposal={preview}
          author
          community={community}
          previous={previous}
          submitted={() => {
            // A different tab may have continued editing since this preview.
            if (JSON.stringify(readDraft(key)) === JSON.stringify(draft)) update();
          }}
        />
      </>
    );
  return (
    <section className="editor" ref={editor}>
      <div className="actions">
        <strong>Edit file</strong>
        <small>
          {storageError
            ? "Local storage unavailable. Keep this tab open."
            : draft
              ? "Draft saved on this device"
              : "Only you can see this draft."}
        </small>
      </div>
      <textarea
        aria-label="File contents"
        value={body}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        wrap="off"
        onChange={(e) => update({ title, body: e.target.value })}
      />
      <label>
        Patch title
        <input
          value={title}
          maxLength={100}
          onChange={(e) => update({ title: e.target.value, body })}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button
          className="primary"
          disabled={
            busy ||
            body === original ||
            !title.trim() ||
            (prior && body === proposed && title.trim() === prior.title)
          }
          onClick={propose}
        >
          Preview changes
        </button>
        <button className="subtle" onClick={leave}>
          Close
        </button>
        {draft && (
          <button
            onClick={() => {
              if (confirm("Discard the saved changes to " + base.path + "?")) {
                request.current++;
                setBusy(false);
                setPreview(undefined);
                update();
                leave();
              }
            }}
          >
            Discard draft
          </button>
        )}
      </div>
    </section>
  );
}
