import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, GitCommitHorizontal, Radio } from "lucide-react";
import type { Mirror } from "../types.ts";
import { catalog, mirrorHref, savedSnapshots } from "../project.ts";
import { getReplica, snapshotKey } from "./library.ts";
import { readBundle } from "./public.ts";
import { setPinned, useSession } from "./pins.ts";
import { descriptor, type Origin } from "./identity.ts";
import { gitTraffic } from "../network.ts";
import { seedFile } from "./sync.ts";

function size(bytes: number) {
  return (bytes / 1048576).toFixed(1) + " MiB";
}

async function fromPeer(
  origin: Origin,
  signal: AbortSignal,
  report: (peers: number, received: number) => void,
) {
  const { openSwarm } = await import("./transfer.ts");
  const controller = new AbortController();
  const joined = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(120000)]);
  let connected = 0;
  try {
    return await new Promise<Blob>((resolve, reject) => {
      joined.throwIfAborted();
      joined.addEventListener(
        "abort",
        () => reject(new Error("No copy received. Try Save offline instead.")),
        { once: true },
      );
      void openSwarm({
        anchor: origin,
        local: () => undefined,
        serve: false,
        follow: true,
        signal: joined,
        progress: (down, _up, peers, current) => {
          if (joined.aborted) return;
          gitTraffic.received += down;
          gitTraffic.peers += peers - connected;
          connected = peers;
          report(peers, current ?? 0);
        },
        received: async (bundle, tip) => {
          if (descriptor(tip) === descriptor(origin)) resolve(bundle);
        },
      }).catch(reject);
    });
  } finally {
    controller.abort();
    gitTraffic.peers -= connected;
  }
}

export function PublicBar({ snapshot }: { snapshot: NonNullable<Mirror["snapshot"]> }) {
  const { origin, count } = snapshot;
  const { repo } = origin;
  const key = snapshotKey(repo);
  const saved = savedSnapshots.has(repo);
  const session = useSession(key);
  const next = catalog[repo];
  const update = saved && next && next.signature !== origin.signature;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (error) {
      if (!active.current?.signal.aborted)
        setError(error instanceof Error ? error.message : "Could not save the project.");
    } finally {
      active.current = null;
      setStatus("");
      setBusy(false);
    }
  }
  function save(peers: boolean) {
    void run(async () => {
      const controller = new AbortController();
      active.current = controller;
      const { signal } = controller;
      const target = update ? next : origin;
      setStatus(peers ? "Looking for peers…" : "Downloading…");
      const file = peers
        ? await fromPeer(target, signal, (n, current) =>
            setStatus(n + " connected · " + size(current) + " received"),
          )
        : await readBundle(target, AbortSignal.any([signal, AbortSignal.timeout(180000)]), (n) =>
            setStatus("Downloading · " + Math.floor(n * 100) + "%"),
          );
      signal.throwIfAborted();
      setStatus("Checking Git history…");
      const { keepSnapshot } = await import("./import.ts");
      await keepSnapshot(
        target,
        file,
        (n) => setStatus("Checking Git history · " + Math.floor(n * 100) + "%"),
        signal,
      );
    });
  }
  async function downloadSeed() {
    const copy = await getReplica(key);
    const url = URL.createObjectURL(seedFile({ origin, bundle: copy.bundle }));
    const link = document.createElement("a");
    link.href = url;
    link.download = repo.replace("/", "-") + ".gcseed";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  return (
    <div className="public-bar">
      <div className="snapshot-summary">
        <a href={mirrorHref(repo, "history")}>
          <GitCommitHorizontal size={17} /> {count.toLocaleString()}{" "}
          {count === 1 ? "commit" : "commits"}
        </a>
        <code title={origin.head}>{origin.head.slice(0, 8)}</code>
        {saved && (
          <span>
            <CheckCircle2 size={15} /> Verified offline copy
          </span>
        )}
        {session && (
          <span role="status">
            <Radio size={15} /> {session.status} · {session.peers} connected ·{" "}
            {size(session.served)} served
          </span>
        )}
      </div>
      <div className="actions">
        {busy ? (
          <>
            <small role="status">{status}</small>
            {active.current && (
              <button className="subtle" onClick={() => active.current?.abort()}>
                Cancel
              </button>
            )}
          </>
        ) : (
          <>
            {(!saved || update) && (
              <button className="primary" onClick={() => save(false)}>
                <Download size={15} /> {update ? "Update copy" : "Save offline"} ·{" "}
                {size((update ? next : origin).size)}
              </button>
            )}
            {session && (
              <button className="subtle" onClick={() => void run(() => setPinned(key, false))}>
                Stop seeding
              </button>
            )}
          </>
        )}
      </div>
      {update && (
        <small>
          {next.head === origin.head ? (
            "A new snapshot of the same commit is available. Update to join its peer group."
          ) : (
            <>
              This site offers a different revision, <code>{next.head.slice(0, 8)}</code>. Only a
              fast-forward can replace your saved copy.
            </>
          )}
        </small>
      )}
      <details>
        <summary>{saved ? "Share this snapshot" : "Get from peers"}</summary>
        <p>
          Peers can see your network address. Discovery uses public trackers and STUN. Only this
          public snapshot is shared.
        </p>
        {saved ? (
          <>
            <p>
              Keep seeding while GitCommons is open and resume on your next visit. Others can open
              this project and choose Get from peers.
            </p>
            <div className="actions">
              {!session && (
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => void run(() => setPinned(key, true))}
                >
                  Start seeding
                </button>
              )}
              <button className="subtle" disabled={busy} onClick={() => void run(downloadSeed)}>
                Download seeder file
              </button>
            </div>
            <p>To serve this revision with the browser closed, run in a GitCommons checkout</p>
            <pre>
              yarn seed --store ~/gc/{repo}/{origin.head.slice(0, 8)} ~/Downloads/
              {repo.replace("/", "-")}.gcseed
            </pre>
          </>
        ) : (
          <button className="subtle" disabled={busy} onClick={() => save(true)}>
            Connect to peers · {size(origin.size)}
          </button>
        )}
        <p>
          This site selected the Git revision. Its snapshot key verifies transfers of this copy and
          does not identify a maintainer.
        </p>
        <p>
          Bundle SHA-256 <code>{origin.digest}</code>
        </p>
      </details>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
