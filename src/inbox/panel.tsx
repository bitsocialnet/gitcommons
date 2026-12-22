import { useState } from "react";
import { GitMerge, GitPullRequest, MessageSquare, Radio } from "lucide-react";
import { connect, useInbox, type View } from "./client.ts";
import { ReviewBranch } from "./branch.tsx";
import type { Target, Row } from "./messages.ts";
import { forProject, reviewHref } from "./target.ts";
import { threads, status, unread, type Thread } from "./threads.ts";
import { Privacy } from "./submit.tsx";

export function useOpenCount(repo: string) {
  const { rows } = useInbox(repo);
  const target = forProject(repo);
  return target ? threads(target, rows).filter((thread) => !thread.decision).length : 0;
}

export function delivery(row: Row, enabled: boolean) {
  if (row.shared) return "A peer has a copy";
  if (!enabled) return "Saved here · Sync paused";
  return "Queued on this device";
}

export function Connection({ target }: { target: Target }) {
  const { enabled, peers, error, anotherTab } = useInbox(target.repo);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function toggle() {
    setBusy(true);
    setProblem("");
    try {
      await connect(target, !enabled);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : "Could not change sync settings.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="inbox-head">
        <h2>Patch inbox</h2>
        <div className="actions">
          {enabled && (
            <small role="status">
              <Radio size={16} />
              {anotherTab
                ? "Syncing in another tab"
                : peers
                  ? peers + (peers === 1 ? " peer" : " peers")
                  : "Waiting for peers"}
            </small>
          )}
          <button className="subtle" disabled={busy} onClick={toggle}>
            {busy ? "Saving…" : enabled ? "Disconnect" : "Connect inbox"}
          </button>
        </div>
      </div>
      {!enabled && <Privacy target={target} />}
      {(problem || error) && <p role="alert">{problem || error}</p>}
    </>
  );
}

export function PatchRow({
  thread,
  view,
  showRepo = false,
}: {
  thread: Thread;
  view: View;
  showRepo?: boolean;
}) {
  const { id, edit, signer, name } = thread.message;
  const { mine, enabled } = view;
  const Icon =
    thread.decision?.message.kind === "accept"
      ? GitMerge
      : thread.decision
        ? MessageSquare
        : GitPullRequest;
  const text = thread.decision ? status(thread) : thread.local ? delivery(thread, enabled) : "Open";
  return (
    <li>
      <a href={reviewHref(edit.repo, id)}>
        <Icon size={18} className="topic-icon" />
        <span className="topic-text">
          <strong>
            {unread(thread, mine) && <span className="unread">New</span>}
            <bdi>{edit.title}</bdi>
          </strong>
          <small>
            <bdi>{name}</bdi>
            {signer === mine ? " (you)" : ""} · {showRepo && <>{edit.repo} · </>}
            <bdi>{edit.path}</bdi> · <code>{edit.sha.slice(0, 8)}</code>
          </small>
        </span>
        <span className="patch-state">{text}</span>
      </a>
    </li>
  );
}

export function Inbox({ repo }: { repo: string }) {
  const view = useInbox(repo);
  const { rows, mine, enabled } = view;
  const [filter, setFilter] = useState("Open");
  const target = forProject(repo)!;
  const all = threads(target, rows);
  const open = all.filter((p) => !p.decision);
  const reviewed = all.filter((p) => p.decision);
  const yours = all.filter((p) => p.message.signer === mine);
  const groups: Record<string, typeof all> = { Open: open, Reviewed: reviewed, Yours: yours };
  const visible = groups[filter];
  return (
    <section className="inbox">
      <Connection target={target} />
      <ReviewBranch target={target} />
      <div className="inbox-filters" role="group" aria-label="Filter patches">
        {Object.entries(groups).map(([key, list]) => (
          <button key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>
            {key} <span>{list.length}</span>
          </button>
        ))}
      </div>
      {visible.length ? (
        <ul className="topics patch-list">
          {visible.map((thread) => (
            <PatchRow key={thread.message.id} thread={thread} view={view} />
          ))}
        </ul>
      ) : (
        <p className="inbox-empty">
          {filter === "Yours"
            ? "Patches submitted from this browser will appear here."
            : filter === "Reviewed"
              ? "Maintainer decisions will appear here."
              : !enabled
                ? "Connect to receive patches and replies automatically while GitCommons is open."
                : reviewed.length
                  ? "No open patches on this device."
                  : "Listening for patches. You can keep browsing other projects."}
        </p>
      )}
    </section>
  );
}
