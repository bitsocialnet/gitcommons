import { relays } from "../services.ts";
import { verify } from "../git/identity.ts";
import {
  MAX_MESSAGES,
  MAX_MESSAGE,
  readMessage,
  validId,
  type Target,
  type Message,
} from "./messages.ts";

type Endpoint = {
  target: Target;
  signal: AbortSignal;
  tracker?: string;
  // Return only committed records. A Git branch or private key is never sent.
  records: () => ReadonlyMap<string, Message>;
  receive: (m: Message) => Promise<void>;
  copied?: (ids: string[]) => Promise<void>;
  peers?: (count: number) => void;
  failure?: (error: unknown) => void;
};

// Exchange immutable, independently verified records. Either side may be a
// store-and-forward seeder. A late peer requests everything missing locally.
export async function openInbox(endpoint: Endpoint) {
  const { target, signal, tracker, records } = endpoint;
  if (target.origin) await verify(target.origin);
  const { joinRoom } = await import("@trystero-p2p/torrent");
  signal.throwIfAborted();
  const room = joinRoom(
    {
      appId: "gitcommons-patches-v1",
      password: target.origin?.key ?? target.id,
      identity: "none",
      maxReceiveBytes: MAX_MESSAGE + 4096,
      ...(tracker ? { relayConfig: { urls: [tracker] }, rtcConfig: { iceServers: [] } } : relays()),
    },
    target.id,
  );
  const list = room.makeAction<string, string>("inbox-list", { kind: "request" });
  const get = room.makeAction<string, string>("inbox-read", { kind: "request" });
  const changes = room.makeAction<string>("inbox-new");
  // The log is append-only. A count scoped to this connection is enough to
  // avoid polling for the same list of hundreds of IDs every few seconds.
  list.onRequest((count) => {
    if (signal.aborted || count === String(records().size)) return "";
    // Parents first. A signed decision is never itself a proposal.
    const ordered = [...records().values()].sort(
      (a, b) => Number(a.kind !== "patch") - Number(b.kind !== "patch"),
    );
    return JSON.stringify(ordered.slice(0, MAX_MESSAGES).map((m) => m.id));
  });
  get.onRequest((id) =>
    !signal.aborted && validId(id) ? JSON.stringify(records().get(id) ?? null) : "",
  );
  const busy = new Set<string>();
  const known = new Map<string, { ids: string[]; cursor: number }>();
  async function pull(peer: string) {
    if (signal.aborted || busy.has(peer)) return;
    busy.add(peer);
    try {
      const options = { target: peer, signal, timeoutMs: 10000 };
      let inventory = known.get(peer);
      const raw = await list.request(inventory ? String(inventory.ids.length) : "", options);
      if (signal.aborted || typeof raw !== "string" || raw.length > MAX_MESSAGES * 70) return;
      if (raw) {
        const ids: unknown = JSON.parse(raw);
        if (!Array.isArray(ids) || ids.length > MAX_MESSAGES || !ids.every(validId)) return;
        inventory = { ids: [...new Set<string>(ids)], cursor: 0 };
        known.set(peer, inventory);
      }
      if (!inventory) return;
      // A connected peer or a successful send alone does not mean it stored anything.
      await endpoint.copied?.(inventory.ids.filter((id) => records().has(id)));
      let budget = 24;
      // Continue past unavailable or invalid entries on the next poll.
      for (let n = 0; n < inventory.ids.length; n++) {
        if (signal.aborted || !budget || records().size >= MAX_MESSAGES) return;
        const id = inventory.ids[inventory.cursor];
        inventory.cursor = (inventory.cursor + 1) % inventory.ids.length;
        if (records().has(id)) continue;
        budget--;
        const text = await get.request(id, options);
        const m = await readMessage(target, text).catch(() => null);
        if (!m || m.id !== id || signal.aborted) continue;
        await endpoint.receive(m).catch((error) => {
          if (!signal.aborted) endpoint.failure?.(error);
        });
      }
    } catch {
      // A departing peer or a bad inventory cannot discard local records.
    } finally {
      busy.delete(peer);
    }
  }
  const refresh = () => {
    if (signal.aborted) return;
    const peers = Object.keys(room.getPeers());
    for (const id of known.keys()) if (!peers.includes(id)) known.delete(id);
    endpoint.peers?.(peers.length);
    for (const peer of peers) void pull(peer);
  };
  room.onPeerJoin(refresh);
  room.onPeerLeave(refresh);
  changes.onMessage((_, { peerId }) => void pull(peerId));
  const timer = setInterval(refresh, 4000);
  const leave = () => {
    clearInterval(timer);
    void room.leave().catch(() => {});
  };
  signal.addEventListener("abort", leave, { once: true });
  try {
    await room.ready;
    signal.throwIfAborted();
    refresh();
    return () => {
      if (!signal.aborted) void changes.send("").catch(() => {});
    };
  } catch (error) {
    if (!signal.aborted) leave();
    throw error;
  }
}
