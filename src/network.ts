type Connection = {
  remotePeer: { toString(): string };
  remoteAddr: { toString(): string };
  direction: string;
  streams?: unknown[];
  status?: string;
};
export type BrowserNode = EventTarget & {
  peerId: { toString(): string };
  getConnections(): Connection[];
  getPeers(): { toString(): string }[];
  services?: { pubsub?: { getTopics?: () => string[] } };
};
type Totals = { bytesReceived?: number; bytesSent?: number };
type Broker = {
  bitswap?: { peerWantLists?: { ledgerMap?: { entries: () => Iterable<[unknown, Totals]> } } };
};
type Runtime = { libp2p?: BrowserNode; blockBrokers?: Broker[] };
type Clients = {
  libp2pJsClients?: Record<string, { _helia?: Runtime }>;
  pkcRpcClients?: Record<string, unknown>;
  ipfsGateways?: Record<string, unknown>;
};

export function browserRuntime(clients?: Clients) {
  const local = Object.values(clients?.libp2pJsClients ?? {})[0];
  if (local) return { mode: "Browser libp2p", runtime: local._helia };
  if (Object.keys(clients?.pkcRpcClients ?? {}).length) return { mode: "Remote node" };
  if (Object.keys(clients?.ipfsGateways ?? {}).length) return { mode: "IPFS gateways" };
  return { mode: "Starting…" };
}
export function transport(address: string) {
  const transports = [
    ["webtransport", "WebTransport"],
    ["webrtc-direct", "WebRTC direct"],
    ["webrtc", "WebRTC"],
    ["wss", "Secure WebSocket"],
    ["ws", "WebSocket"],
    ["quic-v1", "QUIC"],
    ["tcp", "TCP"],
    ["udp", "UDP"],
  ];
  const parts = address.split("/");
  const label = transports.find(([key]) => parts.includes(key))?.[1] || "Other";
  return label + (parts.includes("p2p-circuit") ? " via relay" : "");
}

// Helia's Bitswap ledgers belong to individual peers. Leave missing counters unknown.
function ledgerTotals(brokers: Broker[] = []) {
  const totals: Totals = {};
  const peers = new Map<string, Totals>();
  for (const broker of brokers) {
    const ledgers = broker.bitswap?.peerWantLists?.ledgerMap;
    for (const [id, stats] of ledgers?.entries?.() ?? []) {
      const peer = peers.get(String(id)) ?? {};
      for (const key of ["bytesSent", "bytesReceived"] as const) {
        const value = stats[key];
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
        peer[key] = (peer[key] ?? 0) + value;
        totals[key] = (totals[key] ?? 0) + value;
      }
      peers.set(String(id), peer);
    }
  }
  return { totals, peers };
}

export function readStats(runtime?: Runtime) {
  const node = runtime?.libp2p;
  if (!node?.peerId) return;
  const counters = ledgerTotals(runtime?.blockBrokers);
  const connections = node
    .getConnections()
    .filter((c) => !c.status || c.status === "open")
    .map((c) => ({
      id: c.remotePeer.toString(),
      ...counters.peers.get(c.remotePeer.toString()),
      direction: c.direction,
      transport: transport(c.remoteAddr.toString()),
      streams: c.streams?.length,
    }));
  const peers = new Set([
    ...node.getPeers().map((p) => p.toString()),
    ...connections.map((c) => c.id),
  ]);
  return {
    id: node.peerId.toString(),
    connections,
    peers: peers.size,
    topics: node.services?.pubsub?.getTopics?.().length,
    ...counters.totals,
  };
}

export const gitTraffic = { peers: 0, received: 0, served: 0 };
