import { useEffect, useState } from "react";
import { replicas } from "./project.ts";
import { gitTraffic } from "./network.ts";
import { useAccount } from "@bitsocial/bitsocial-react-hooks";
import { RefreshCw } from "lucide-react";
import { browserRuntime, readStats, type BrowserNode } from "./network.ts";

function bytes(value?: number) {
  if (value === undefined) return "Unavailable";
  if (value < 1024) return value + " B";
  return value >= 1048576
    ? (value / 1048576).toFixed(1) + " MiB"
    : (value / 1024).toFixed(1) + " KiB";
}
export default function Stats() {
  const account = useAccount();
  const [stats, setStats] = useState<ReturnType<typeof readStats>>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const clients = account?.pkc?.clients;
  const mode = browserRuntime(clients).mode;
  useEffect(() => {
    let watched: BrowserNode | undefined;
    const events = ["peer:connect", "peer:disconnect", "connection:open", "connection:close"];
    function update() {
      try {
        const { runtime } = browserRuntime(clients);
        if (watched !== runtime?.libp2p) {
          for (const event of events) watched?.removeEventListener(event, update);
          watched = runtime?.libp2p;
          for (const event of events) watched?.addEventListener(event, update);
        }
        setStats(readStats(runtime));
        setError("");
      } catch {
        setError("Connection details are temporarily unavailable.");
      }
    }
    update();
    const timer = setInterval(update, 2500);
    const timeout = setTimeout(() => {
      if (!watched) setError("No local libp2p node is currently available.");
    }, 15000);
    return () => {
      clearInterval(timer);
      clearTimeout(timeout);
      for (const event of events) watched?.removeEventListener(event, update);
    };
  }, [clients, refresh]);
  return (
    <section className="stats">
      <div className="section-bar">
        <h3>P2P stats</h3>
        <button className="subtle" onClick={() => setRefresh((n) => n + 1)}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>
      <h3>Git · WebRTC</h3>
      <dl>
        <dt>Local copies</dt>
        <dd>{replicas.size}</dd>
        <dt>Git peers</dt>
        <dd>{gitTraffic.peers}</dd>
        <dt>Received</dt>
        <dd>{bytes(gitTraffic.received)}</dd>
        <dt>Served</dt>
        <dd>{bytes(gitTraffic.served)}</dd>
      </dl>
      <small>Bundle data for this tab since the last page load.</small>
      <h3>Bitsocial discussions</h3>
      <dl>
        <dt>Mode</dt>
        <dd>{mode}</dd>
        {stats && (
          <>
            <dt>Peer ID</dt>
            <dd>
              <code>{stats.id}</code>
            </dd>
            <dt>Connected peers</dt>
            <dd>{stats.peers}</dd>
            <dt>Open connections</dt>
            <dd>{stats.connections.length}</dd>
            <dt>Data received</dt>
            <dd>{bytes(stats.bytesReceived)}</dd>
            <dt>Data sent</dt>
            <dd>{bytes(stats.bytesSent)}</dd>
            {stats.topics !== undefined && (
              <>
                <dt>Subscribed topics</dt>
                <dd>{stats.topics}</dd>
              </>
            )}
          </>
        )}
      </dl>
      {error ? (
        <p role="alert">{error}</p>
      ) : !stats ? (
        <p role="status">Connecting to the local node…</p>
      ) : !stats.connections.length ? (
        <p>No connected peers yet. Opening a discussion can start discovery.</p>
      ) : (
        <ul>
          {stats.connections.map((row, i) => (
            <li key={row.id + i}>
              <strong>{row.transport}</strong> · {row.direction}
              {row.streams !== undefined ? " · " + row.streams + " streams" : ""}
              <code>{row.id}</code>
              {(row.bytesReceived !== undefined || row.bytesSent !== undefined) && (
                <span>
                  Received {bytes(row.bytesReceived)} · Sent {bytes(row.bytesSent)}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <small>
        Transfer totals reflect available Bitswap counters. These stats use no external location
        service.
      </small>
    </section>
  );
}
