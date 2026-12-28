import { useEffect, useState } from "react";
import { ArrowLeft, Download, GitMerge, MessageSquare } from "lucide-react";
import { PatchDiff } from "./diff.tsx";
import { EditableFile } from "../contribute.tsx";
import { getReplica } from "../git/library.ts";
import { setPinned, useSession } from "../git/pins.ts";
import { applyEdit, compareText, createPatch, editable, type Edit } from "../patch.ts";
import { commitHref, mirrorHref, publicProject, replicas } from "../project.ts";
import { Notice, useResource } from "../resource.tsx";
import { loadFiles } from "../snapshot.ts";
import { ReviewBranch } from "./branch.tsx";
import { changed, useInbox } from "./client.ts";
import { mark } from "./storage.ts";
import { ReviewActions } from "./decision.tsx";
import type { Submission, Target } from "./messages.ts";
import { Connection, delivery } from "./panel.tsx";
import { destination, forProject, reviewHref } from "./target.ts";
import { threads, status, unread, type Thread } from "./threads.ts";

async function loadChange(key: string, signal: AbortSignal) {
  const [edit, previous]: [Edit, Edit?] = JSON.parse(key);
  const file = await loadFiles(JSON.stringify([edit.repo, edit.sha, edit.path]), signal);
  if (!editable(file, edit.path) || file.oid !== edit.oid)
    throw new Error("The original file does not match this submission.");
  const diff = await createPatch(file.text, edit);
  let since: string | undefined;
  if (previous && previous.path === edit.path && previous.oid === edit.oid) {
    try {
      since = compareText(edit.path, applyEdit(file.text, previous), applyEdit(file.text, edit));
    } catch {
      // A missing or invalid earlier revision cannot block a valid new patch.
    }
  }
  return { diff, mode: file.mode, since };
}

function Change({ diff, edit, since }: { diff: string; edit: Edit; since?: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const blob = URL.createObjectURL(new Blob([diff], { type: "text/x-patch" }));
    setUrl(blob);
    return () => URL.revokeObjectURL(blob);
  }, [diff]);
  return (
    <>
      <PatchDiff diff={diff} path={edit.path} since={since} />
      <a className="patch-download" href={url} download={edit.path.split("/").at(-1) + ".patch"}>
        <Download size={15} />
        Download full patch
      </a>
    </>
  );
}

function Revision({ patch }: { patch: Submission }) {
  const { repo, path, oid } = patch.edit;
  const sha = publicProject(repo)?.head ?? replicas.get(repo)!.head.sha;
  const result = useResource(loadFiles, JSON.stringify([repo, sha, path]));
  if (!result.data || result.error)
    return <Notice resource={result} loading="Checking the current file…" />;
  const file = result.data;
  if (!editable(file, path)) return <p>This file is no longer editable.</p>;
  return (
    <>
      {file.oid !== oid && (
        <p>
          The file changed since your proposal. Start with the current version and use the diff
          above as a reference.
        </p>
      )}
      <EditableFile
        key={sha}
        base={{ repo, path, sha, oid: file.oid }}
        before={file.text}
        previous={patch}
      />
    </>
  );
}

function BranchSync({
  repo,
  publisher,
  present,
}: {
  repo: string;
  publisher: boolean;
  present: boolean;
}) {
  const session = useSession(repo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function toggle() {
    setBusy(true);
    setError("");
    try {
      await setPinned(repo, !session);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not sync this branch.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>
        {session
          ? session.status + " · " + session.peers + " connected"
          : publisher
            ? "Let contributors download the new commit from your branch."
            : present
              ? "This commit is on your device. You can help other contributors download it."
              : "This commit isn’t on your device yet. A peer with the updated branch needs to be online."}{" "}
        Branch sync shares the full repository with invited peers and resumes when you reopen
        GitCommons.
      </p>
      <button className="subtle" onClick={toggle} disabled={busy}>
        {session
          ? "Stop branch sync"
          : publisher || present
            ? "Seed updated branch"
            : "Sync and seed branch"}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
function Result({
  row,
  official,
  enabled,
  native = false,
}: {
  row: NonNullable<Thread["decision"]>;
  official: boolean;
  enabled: boolean;
  native?: boolean;
}) {
  const { commit, signer, note, destination: repo } = row.message;
  const branch = replicas.get(repo)?.replica;
  const local = branch?.publicKey === signer ? branch : undefined;
  const [present, setPresent] = useState(false);
  useEffect(() => {
    let active = true;
    if (local && commit)
      void getReplica(repo)
        .then((copy) => {
          if (active) setPresent(copy.roots.has(commit));
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [repo, commit, local]);
  const Icon = commit ? GitMerge : MessageSquare;
  return (
    <section className="inbox-reply">
      <h3>
        <Icon size={18} />
        {!official ? "Applied to an independent fork" : commit ? "Accepted" : "Changes requested"}
      </h3>
      <p>
        Signed by {official ? "maintainer " : "fork owner "}
        <code title={signer}>{signer.slice(0, 12)}</code>
        {row.local && <> · {delivery(row, enabled)}</>}
      </p>
      {note && <blockquote dir="auto">{note}</blockquote>}
      {commit && (
        <p>
          {repo} ·{" "}
          {present && local ? (
            <a href={commitHref(repo, commit)}>
              View commit <code>{commit.slice(0, 8)}</code>
            </a>
          ) : (
            <code title={commit}>{commit.slice(0, 8)}</code>
          )}
        </p>
      )}
      {commit && official && !native && (
        <p>Accepted on the GitCommons branch. The published snapshot and GitHub are unchanged.</p>
      )}
      {commit && local && native && (
        <BranchSync repo={repo} publisher={local.publisher} present={present} />
      )}
    </section>
  );
}

function Proposal({ target, thread }: { target: Target; thread: Thread }) {
  const view = useInbox(target.repo);
  const patch = thread.message;
  const { edit } = patch;
  const change = useResource(loadChange, JSON.stringify([edit, thread.previous?.edit]));
  const publisher = destination(target, view.fork);
  const mine = patch.signer === view.mine;
  const applied = thread.applications.some((r) => r.message.signer === publisher?.publicKey);
  const { decision, previous, revision } = thread;
  const reading = unread(thread, view.mine);
  const { id, repo } = target;
  useEffect(() => {
    if (!reading) return;
    const seen = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", seen);
      void mark(id, [reading], "opened")
        .then(() => changed(forProject(repo)!))
        .catch(() => {});
    };
    document.addEventListener("visibilitychange", seen);
    seen();
    return () => document.removeEventListener("visibilitychange", seen);
  }, [id, repo, reading]);
  return (
    <article className="proposal patch-detail">
      <div className="patch-byline">
        <span className="patch-state">{status(thread)}</span>
        <span>
          <bdi>{patch.name}</bdi>
          {mine ? " (you)" : ""} · <code title={patch.signer}>{patch.signer.slice(0, 12)}</code>
        </span>
        {previous && <a href={reviewHref(edit.repo, previous.id)}>Previous revision</a>}
      </div>
      <h2 dir="auto">{edit.title}</h2>
      <p>
        <a href={mirrorHref(edit.repo, "files", edit.sha, edit.path)}>
          {edit.path} at {edit.sha.slice(0, 8)}
        </a>{" "}
        · Signed submission <code title={patch.id}>{patch.id.slice(0, 8)}</code>
      </p>
      {!decision && thread.local && (
        <p role="status" className="patch-queue">
          <strong>{delivery(thread, view.enabled)}.</strong>{" "}
          {!thread.shared && view.enabled
            ? "Keep GitCommons open so another peer can receive your patch."
            : target.maintainer
              ? "Waiting for maintainer review."
              : "No designated maintainer yet. Peers can apply this patch to a fork."}
        </p>
      )}
      {decision && (
        <Result row={decision} official enabled={view.enabled} native={!!target.origin} />
      )}
      {revision && (
        <p>
          <a href={reviewHref(edit.repo, revision.id)}>View newer revision →</a>
        </p>
      )}
      {change.data ? (
        <Change diff={change.data.diff} edit={edit} since={change.data.since} />
      ) : (
        <Notice resource={change} loading="Verifying the original Git file…" />
      )}
      {decision?.message.kind === "changes" && mine && !revision && change.data && (
        <Revision patch={patch} />
      )}
      {!decision && !target.origin && (!target.maintainer || !publisher) && (
        <ReviewBranch target={target} />
      )}
      {!decision && publisher && !applied && !change.loading && (
        <ReviewActions
          key={publisher.signature}
          patch={patch}
          target={target}
          publisher={publisher}
          mode={change.data?.mode}
        />
      )}
      {thread.applications.map((row) => (
        <Result key={row.message.id} row={row} official={false} enabled={view.enabled} />
      ))}
    </article>
  );
}

export function PatchReview({ repo, id }: { repo: string; id: string }) {
  const { rows, enabled } = useInbox(repo);
  const target = forProject(repo)!;
  const thread = threads(target, rows).find((t) => t.message.id === id);
  return (
    <>
      <div className="inbox review-header">
        <a href={mirrorHref(repo, "patches")}>
          <ArrowLeft size={15} />
          All patches
        </a>
        <Connection target={target} />
      </div>
      {thread ? (
        <Proposal key={thread.message.id} target={target} thread={thread} />
      ) : (
        <p className="notice" role="status">
          {enabled
            ? "Waiting for a peer with this patch."
            : "This patch isn’t saved here. Connect to look for it."}
        </p>
      )}
    </>
  );
}
