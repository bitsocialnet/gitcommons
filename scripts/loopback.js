import { WebSocketServer } from "ws";
import { once } from "node:events";

export async function loopback(allow, announced = () => {}) {
  // A loopback rendezvous only forwards WebTorrent connection offers and answers.
  // Chrome and the standalone process still negotiate real WebRTC data channels.
  const tracker = new WebSocketServer({
    port: 0,
    host: "127.0.0.1",
    maxPayload: 1048576,
    verifyClient: ({ origin }) => allow(origin),
  });
  await once(tracker, "listening");
  const local = "ws://127.0.0.1:" + tracker.address().port + "/";
  const rooms = new Map();

  tracker.on("connection", (socket) => {
    socket.on("message", (raw) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (!message) return;
      const { info_hash, peer_id, to_peer_id, offers, answer, offer_id } = message;
      if (!info_hash || !peer_id) return;
      announced();
      if (!rooms.has(info_hash)) rooms.set(info_hash, new Map());
      const room = rooms.get(info_hash);
      room.set(peer_id, socket);
      if (answer) {
        room
          .get(to_peer_id)
          ?.send(
            JSON.stringify({
              action: "announce",
              info_hash,
              peer_id,
              to_peer_id,
              answer,
              offer_id,
            }),
          );
      } else if (offers?.length) {
        for (const [other, peer] of room)
          if (other !== peer_id)
            peer.send(JSON.stringify({ action: "announce", info_hash, peer_id, ...offers[0] }));
      }
    });
    socket.on("close", () => {
      for (const room of rooms.values())
        for (const [id, s] of room) if (s === socket) room.delete(id);
    });
  });
  return { tracker, local };
}
