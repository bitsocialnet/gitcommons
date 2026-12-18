import test from "node:test";
import assert from "node:assert/strict";
import { browserRuntime, readStats, transport } from "../src/network.ts";
test("a remote node or gateway does not claim browser peers", () => {
  assert.equal(browserRuntime({ pkcRpcClients: { remote: {} } }).mode, "Remote node");
  assert.equal(browserRuntime({ ipfsGateways: { gateway: {} } }).mode, "IPFS gateways");
  assert.equal(readStats(undefined), undefined);
  assert.equal(transport("/ip4/127.0.0.1/tcp/4001/ws/p2p-circuit"), "WebSocket via relay");
});
test("the browser counts unique open peers, distinguishes connections and leaves missing data unknown", () => {
  const peer = {
    remotePeer: "peer",
    remoteAddr: "/dns4/test/tcp/443/wss",
    direction: "outbound",
    streams: [{}],
  };
  const libp2p = {
    peerId: "local",
    getPeers: () => ["peer"],
    getConnections: () => [peer, peer, { ...peer, remotePeer: "closed", status: "closed" }],
  };
  const runtime = { libp2p };
  const node = browserRuntime({ libp2pJsClients: { local: { _helia: runtime } } });
  assert.equal(node.mode, "Browser libp2p");
  const stats = readStats(node.runtime);
  assert.equal(stats.peers, 1);
  assert.equal(stats.connections.length, 2);
  assert.equal(stats.connections[0].streams, 1);
  assert.equal(stats.bytesSent, undefined);
  const ledger = { bytesSent: 0, bytesReceived: 101 };
  const blockBrokers = [{ bitswap: { peerWantLists: { ledgerMap: new Map([["peer", ledger]]) } } }];
  assert.equal(readStats({ ...runtime, blockBrokers }).connections[0].bytesReceived, 101);
  assert.equal(readStats({ ...runtime, blockBrokers }).bytesSent, 0);
  assert.equal(readStats({ ...runtime, blockBrokers }).bytesReceived, 101);
});
