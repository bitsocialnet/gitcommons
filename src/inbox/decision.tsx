import { useState } from "react";
import { GitMerge, MessageSquare } from "lucide-react";
import type { Origin } from "../git/identity.ts";
import { getReplica, state } from "../git/library.ts";
import { loadFiles } from "../snapshot.ts";
import { editable } from "../patch.ts";
import { mirrorHref } from "../project.ts";
import { useResource } from "../resource.tsx";
import { changed, useInbox } from "./client.ts";
import { decide, type Submission, type Target } from "./messages.ts";
import { storeMessage } from "./storage.ts";

async function checkBase(key: string, signal: AbortSignal) {
  const [repo, head, path, base] = JSON.parse(key);
  const copy = await getReplica(repo);
  signal.throwIfAborted();
  if (!copy.roots.has(base))
    throw new Error(
      "The base commit is missing from this branch. Update the branch before accepting.",
    );
  return loadFiles(JSON.stringify([repo, head, path]), signal);
}

export function ReviewActions({
  target,
  patch,
  publisher,
  mode,
}: {
  target: Target;
  patch: Submission;
  publisher: Origin;
  mode?: string;
}) {
  const { enabled } = useInbox(target.repo);
  const { edit } = patch;
  const current = useResource(
    checkBase,
    JSON.stringify([publisher.repo, publisher.head, edit.path, edit.sha]),
  );
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState("");
  const busy = progress !== undefined;
  const canAccept = !!(
    mode &&
    current.data &&
    !current.error &&
    editable(current.data, edit.path) &&
    current.data.oid === edit.oid &&
    current.data.mode === mode
  );
  const official = !!target.maintainer;
  async function review(accept: boolean) {
    setProgress(0);
    setError("");
    try {
      if (accept) {
        const { acceptPatch } = await import("../git/import.ts");
        // An explicit commit continues if the reviewer navigates away.
        await acceptPatch(
          publisher.repo,
          { target, patch, expected: publisher.signature, committer: name, note },
          setProgress,
          new AbortController().signal,
        );
      } else {
        const { copy, owner, vault } = await state(publisher.repo);
        const active = copy?.project.replica;
        if (!active?.publisher || !owner || active.signature !== publisher.signature)
          throw new Error("The publisher changed. Reload before reviewing.");
        const decision = await decide(
          target,
          active,
          owner,
          patch.id,
          note,
          "",
          vault?.certificate,
        );
        await storeMessage(target, decision, true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The review could not be saved.");
      setConfirming(false);
    } finally {
      await changed(target);
      setProgress(undefined);
    }
  }
  return (
    <section className="inbox-decision">
      <h3>{official ? "Maintainer review" : "Review for your fork"}</h3>
      <p>
        {official ? "Target" : "Independent fork"} ·{" "}
        <a href={mirrorHref(publisher.repo)}>{publisher.repo}</a>
        {" / "}
        <code>{publisher.branch}</code> at <code>{publisher.head.slice(0, 8)}</code>
      </p>
      {current.loading ? (
        <p>Checking the current file…</p>
      ) : !canAccept ? (
        <p role="alert">
          {!mode
            ? "The original file could not be verified."
            : (current.error ??
              "The file or its permissions have changed. This patch cannot be applied safely.")}{" "}
          <a href={mirrorHref(publisher.repo, "files", publisher.head, edit.path)}>
            View current file
          </a>
        </p>
      ) : (
        edit.sha !== publisher.head && (
          <p>The branch advanced. The file and its permissions are unchanged.</p>
        )
      )}
      <label>
        Review note {official ? "(required to request changes)" : "(optional)"}
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          disabled={busy}
          rows={3}
          placeholder={
            official
              ? "Explain what you’d like changed, or leave a note with the commit."
              : "Leave a note for the contributor."
          }
        />
      </label>
      <p>
        {enabled
          ? official
            ? "Inbox peers can read the note. Each signed decision closes this revision."
            : "Inbox peers can read the note. Applying to your fork leaves the patch open."
          : "Sync is paused. Your decision will stay on this device until you reconnect."}
      </p>
      {confirming && (
        <>
          <p>
            This commits the full patch by <bdi>{patch.name}</bdi> on{" "}
            <strong>{publisher.repo}</strong> and signs the updated branch and decision.
            {!target.origin && " The public snapshot and GitHub stay unchanged."}
          </p>
          <label>
            Committer name
            <input
              required
              maxLength={100}
              value={name}
              placeholder="Your name or pseudonym"
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              autoFocus
            />
          </label>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {busy ? (
        <progress aria-label="Saving review" value={progress} />
      ) : (
        <div className="actions">
          {confirming ? (
            <>
              <button
                className="primary"
                disabled={!canAccept || !name.trim()}
                onClick={() => void review(true)}
              >
                <GitMerge size={16} />
                {official ? "Accept and commit" : "Commit to my fork"}
              </button>
              <button className="subtle" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <button className="primary" disabled={!canAccept} onClick={() => setConfirming(true)}>
                <GitMerge size={16} />
                {official ? "Accept patch" : "Apply to my fork"}
              </button>
              {official && (
                <button
                  className="subtle"
                  disabled={!note.trim()}
                  onClick={() => void review(false)}
                >
                  <MessageSquare size={16} />
                  Request changes
                </button>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
