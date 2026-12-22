import { useEffect, useState } from "react";
import { Inbox, Radio } from "lucide-react";
import { mirrorHref } from "../project.ts";
import { useInboxes } from "./client.ts";
import { PatchRow } from "./panel.tsx";
import { threads, unread } from "./threads.ts";

function activity(rooms: ReturnType<typeof useInboxes>) {
  return rooms.flatMap(({ view, target }) =>
    threads(target, view.rows).map((thread) => ({
      thread,
      view,
      recent: thread.decision?.seen ?? thread.applications[0]?.seen ?? thread.seen,
      incoming: unread(thread, view.mine),
    })),
  );
}

export function InboxLink() {
  const rooms = useInboxes();
  if (!rooms.length) return null;
  const count = activity(rooms).filter((item) => item.incoming).length;
  const label = count ? "Patch inbox, " + count + " unread" : "Patch inbox";
  return (
    <a href="#/inbox" title={label} aria-label={label} className="icon inbox-link">
      <Inbox size={18} />
      {count > 0 && <span aria-hidden>{count > 99 ? "99+" : count}</span>}
    </a>
  );
}

export function Activity() {
  const rooms = useInboxes();
  const [filter, setFilter] = useState("All");
  useEffect(() => {
    document.title = "Patch inbox · GitCommons";
  }, []);
  const all = activity(rooms).sort((a, b) => b.recent - a.recent);
  const groups: Record<string, typeof all> = {
    All: all,
    Unread: all.filter((item) => item.incoming),
    Yours: all.filter(({ thread, view }) => thread.message.signer === view.mine),
  };
  const visible = groups[filter];
  return (
    <main className="workspace patch-activity">
      <h1>Patch inbox</h1>
      <p>
        Submissions and reviews saved in this browser. Select a project to manage its connection.
      </p>
      <div className="actions">
        {rooms.map(({ target, view }) => (
          <a key={target.id} className="subtle" href={mirrorHref(target.repo, "patches")}>
            <Radio size={15} />
            {target.repo} ·{" "}
            {view.error
              ? "Check sync"
              : !view.enabled
                ? "Paused"
                : view.anotherTab
                  ? "Syncing in another tab"
                  : view.peers
                    ? view.peers + (view.peers === 1 ? " peer" : " peers")
                    : "Waiting for peers"}
          </a>
        ))}
      </div>
      <div className="reader inbox">
        <div className="inbox-filters" role="group" aria-label="Filter patches">
          {Object.entries(groups).map(([name, items]) => (
            <button key={name} aria-pressed={filter === name} onClick={() => setFilter(name)}>
              {name} <span>{items.length}</span>
            </button>
          ))}
        </div>
        {visible.length ? (
          <ul className="topics patch-list">
            {visible.map(({ thread, view }) => (
              <PatchRow key={thread.message.id} thread={thread} view={view} showRepo />
            ))}
          </ul>
        ) : (
          <p className="inbox-empty">
            {filter === "Unread" ? (
              "You’re caught up."
            ) : filter === "Yours" ? (
              "Your submissions will appear here."
            ) : (
              <>
                No patches here yet. Open a <a href="#/">project</a> and choose Patches to submit or
                receive changes.
              </>
            )}
          </p>
        )}
      </div>
    </main>
  );
}
