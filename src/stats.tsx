import { useEffect, useState } from "react";
import { useAccount, usePkcRpcSettings } from "@bitsocial/bitsocial-react-hooks";
import { RefreshCw } from "lucide-react";
import { replicas } from "./project.ts";
import { gitTraffic } from "./network.ts";
import useP2PStats from "./p2p/use-p2p-stats.ts";
import { getP2PRuntimeMode } from "./p2p/p2p-runtime.ts";
import { getApproximateCountryCode } from "./p2p/peer-geo.ts";
import {
  SEEDER_REPO_URL,
  formatCount,
  formatPeerTransferBytes,
  type AccountShape,
  type ConnectedPeersStatRow,
  type StatRow,
} from "./p2p/p2p-stats.ts";
import PeerWorldMap, { CountryFlag } from "./p2p/peer-world-map.tsx";
import PeerListLoading from "./p2p/peer-list-loading.tsx";
import styles from "./p2p/stats-panel.module.css";

function bytes(value: number) {
  if (value < 1024) return value + " B";
  return value >= 1048576 ? (value / 1048576).toFixed(1) + " MiB" : (value / 1024).toFixed(1) + " KiB";
}

/** The Git counters are module state that WebRTC transfers update; poll them while the panel is open. */
function GitStats() {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 2000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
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
      <small>
        Repository data this tab exchanged over WebRTC since the page loaded. It stays at zero until you
        share a repository or fetch one from a peer.
      </small>
    </>
  );
}

function StatValue({ row }: { row: Exclude<StatRow, ConnectedPeersStatRow> }) {
  if (row.type === "nodeEndpoint")
    return (
      <span className={styles.flagged}>
        <CountryFlag countryCode={row.countryCode} />
        <code>{row.ip}</code>
      </span>
    );
  if (row.name === "Mode" && row.value === "Leeching")
    return (
      <>
        Leeching ·{" "}
        <a href={SEEDER_REPO_URL} target="_blank" rel="noreferrer">
          want to seed?
        </a>
      </>
    );
  return <>{row.value}</>;
}

function ConnectedPeers({ row, updatedAt, connecting }: { row: ConnectedPeersStatRow; updatedAt?: string; connecting: boolean }) {
  return (
    <>
      <h3>{row.name}</h3>
      {connecting ? (
        <PeerListLoading />
      ) : (
        <>
          <p>
            {formatCount(row.peerCount, "peer")}, {formatCount(row.connectionCount, "connection")}
            {updatedAt && " · Updated " + updatedAt}
          </p>
          <PeerWorldMap peers={row.mapEntries ?? row.entries} />
          <ul>
            {row.entries.length === 0 && <li>No active peer addresses</li>}
            {row.entries.map((entry) => (
              <li key={entry.id}>
                <strong>{entry.transport}</strong>
                {entry.transferStats && (
                  <span>
                    {" "}
                    · Received {formatPeerTransferBytes(entry.transferStats.downloadedBytes)} · Sent{" "}
                    {formatPeerTransferBytes(entry.transferStats.uploadedBytes)}
                  </span>
                )}
                {entry.role && <span> · {entry.role === "leecher" ? "Leeching" : "Seeding"}</span>}
                <code title={entry.peerId}>{entry.peerId}</code>
                <span className={styles.flagged}>
                  <CountryFlag countryCode={entry.countryCode ?? getApproximateCountryCode(entry.address)} />
                  <code title={entry.address}>{entry.address}</code>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** Bitsocial's P2P client: the same rows, map and peer list as Seedit and 5chan. */
function BitsocialStats() {
  const account = useAccount() as AccountShape | undefined;
  const rpc = usePkcRpcSettings();
  const mode = getP2PRuntimeMode(account?.pkc?.clients);
  const { connecting, error, loading, rows, updatedAt } = useP2PStats({ account, mode, rpcState: rpc?.state });
  const updated = updatedAt ? new Date(updatedAt).toLocaleTimeString() : undefined;
  if (!mode) return <p role="status">Stats appear once the Bitsocial client starts.</p>;
  const statRows = rows.filter((row): row is Exclude<StatRow, ConnectedPeersStatRow> => row.type !== "connectedPeers");
  const peerRows = rows.filter((row): row is ConnectedPeersStatRow => row.type === "connectedPeers");
  return (
    <>
      <dl>
        {statRows.map((row) => (
          <div key={row.name} className={styles.row}>
            <dt>{row.name}</dt>
            <dd>
              <StatValue row={row} />
            </dd>
          </div>
        ))}
      </dl>
      {loading && <p role="status">Loading P2P stats…</p>}
      {error && <p role="alert">{error}</p>}
      {peerRows.map((row) => (
        <ConnectedPeers key={row.name} row={row} updatedAt={updated} connecting={connecting} />
      ))}
    </>
  );
}

export default function Stats() {
  const [refresh, setRefresh] = useState(0);
  return (
    <section className="stats">
      <div className="section-bar">
        <h3>P2P stats</h3>
        <button className="subtle" onClick={() => setRefresh((n) => n + 1)}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>
      <GitStats />
      <h3>Bitsocial discussions</h3>
      <BitsocialStats key={refresh} />
      <small>
        The browser node connects to peers when it loads a community, so this panel loads the Discussions
        communities of the example projects. Map locations come from public GeoIP lookups of peer addresses,
        with an offline country estimate when a lookup fails.
      </small>
    </section>
  );
}
