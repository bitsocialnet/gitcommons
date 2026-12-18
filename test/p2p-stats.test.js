// The pure checks from Seedit's src/lib/p2p-stats.test.ts, for the copy in src/p2p.
import test from "node:test";
import assert from "node:assert/strict";
import {
  formatBytes,
  getConnectedPeersRowFromRecords,
  getTransferStatsFromMetricSnapshot,
  getTransportLabel,
  isLikelyPublicIp,
  mergeTransferSnapshots,
} from "../src/p2p/p2p-stats.ts";
import { getP2PRuntimeMode } from "../src/p2p/p2p-runtime.ts";

test("formats byte magnitudes and falls back for non-numeric input", () => {
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1024), "1.00 KB");
  assert.equal(formatBytes(1536), "1.50 KB");
  assert.equal(formatBytes(10 * 1024 * 1024), "10.0 MB");
  assert.equal(formatBytes("not-a-number"), "not-a-number");
  assert.equal(formatBytes(undefined), "unknown");
  assert.equal(formatBytes(null), "0 B");
});

test("prefers primary transfer totals and backfills from the fallback", () => {
  const merged = mergeTransferSnapshots(
    { peers: new Map([["peerA", { downloadedBytes: 10 }]]), totals: { downloadedBytes: 100 } },
    {
      peers: new Map([
        ["peerA", { uploadedBytes: 5 }],
        ["peerB", { downloadedBytes: 7 }],
      ]),
      totals: { downloadedBytes: 50, uploadedBytes: 30 },
    },
  );
  assert.deepEqual(merged.totals, { downloadedBytes: 100, uploadedBytes: 30 });
  assert.deepEqual(merged.peers.get("peerA"), { downloadedBytes: 10, uploadedBytes: 5 });
  assert.deepEqual(merged.peers.get("peerB"), { downloadedBytes: 7 });
});

test("normalizes peer records from heterogeneous field names", () => {
  const row = getConnectedPeersRowFromRecords({
    peers: [
      { remotePeer: "peerA", remoteAddr: "/ip4/1.2.3.4/tcp/4001/p2p/peerA", direction: "inbound" },
      { peerId: "peerB", multiaddr: "/ip4/5.6.7.8/udp/4001/quic" },
    ],
  });
  assert.equal(row.type, "connectedPeers");
  assert.equal(row.entries.length, 2);
  assert.equal(row.entries[0].peerId, "peerA");
  assert.equal(row.entries[0].transport, "TCP");
  assert.equal(row.entries[0].direction, "inbound");
  assert.equal(row.entries[1].transport, "QUIC");
  assert.equal(row.peerCount, 2);
  assert.equal(row.connectionCount, 2);
});

test("labels transports from multiaddr fragments", () => {
  assert.equal(getTransportLabel("/ip4/1.2.3.4/tcp/4001"), "TCP");
  assert.equal(getTransportLabel("/ip4/1.2.3.4/udp/4001/quic-v1"), "QUIC");
  assert.equal(getTransportLabel("/dns4/example.com/tcp/443/wss"), "Secure WebSocket");
  assert.equal(getTransportLabel("/ip4/1.2.3.4/udp/4001/webrtc-direct"), "WebRTC direct");
  assert.equal(getTransportLabel("/ip4/1.2.3.4/tcp/4001/p2p-circuit/p2p/peer"), "TCP through relay");
  assert.equal(getTransportLabel("/ip4/1.2.3.4/onion3/abc"), "Unknown transport");
});

test("treats only routable addresses as public", () => {
  for (const ip of ["8.8.8.8", "2001:4860:4860::8888"]) assert.equal(isLikelyPublicIp(ip), true, ip);
  for (const ip of ["192.168.1.1", "10.0.0.1", "127.0.0.1", "::1", "fe80::1", "", "not-an-ip"])
    assert.equal(isLikelyPublicIp(ip), false, ip);
});

test("reads transfer totals from metric snapshots and never throws on bad input", () => {
  assert.deepEqual(getTransferStatsFromMetricSnapshot({ bytesReceived: 1000, bytesSent: 500 }).totals, {
    downloadedBytes: 1000,
    uploadedBytes: 500,
  });
  const circular = {};
  circular.self = circular;
  for (const value of [undefined, null, "nonsense", 42, circular])
    assert.doesNotThrow(() => getTransferStatsFromMetricSnapshot(value));
  assert.deepEqual(getTransferStatsFromMetricSnapshot(undefined).totals, {});
});

test("picks the runtime mode from the account's pkc clients", () => {
  assert.equal(getP2PRuntimeMode({ libp2pJsClients: { main: {} } }), "browser-libp2p");
  assert.equal(getP2PRuntimeMode({ pkcRpcClients: { "ws://localhost:9138": {} } }), "full-node-rpc");
  assert.equal(getP2PRuntimeMode({}), null);
  assert.equal(getP2PRuntimeMode(undefined), null);
});
