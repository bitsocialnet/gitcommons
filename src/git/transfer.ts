import { relays } from "../services.ts";
import { descriptor, parseDescriptor, compatible, verify, type Origin } from "./identity.ts";
import { deltaPlan, missingBytes, type Seed } from "./sync.ts";
import { check } from "./pack.ts";

export type Invite = Origin & { offer?: string };
export function invitePath(invite: Invite) {
  const body = encode(String.fromCharCode(...new TextEncoder().encode(descriptor(invite))));
  return "#/receive/v2/" + body + (invite.offer ? "/" + invite.offer : "");
}
export function parseInvite(link: string): Invite {
  const hash = link.trim().split("#").at(-1) ?? "";
  const match = /^\/receive\/v2\/([a-zA-Z0-9_-]{1,11000})(?:\/([a-zA-Z0-9_-]{1,24000}))?$/.exec(
    hash,
  );
  check(match, "Expected a signed v2 invite. Ask the seeder for a fresh link.");
  const bytes = Uint8Array.from(atob(match[1].replaceAll("-", "+").replaceAll("_", "/")), (c) =>
    c.charCodeAt(0),
  );
  return {
    ...parseDescriptor(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    offer: match[2],
  };
}
type Receive = (file: Blob, origin: Origin, wireBytes: number) => Promise<void>;
export type Transfer = {
  invite: Invite;
  bundle?: Blob;
  base?: Seed;
  expected?: (bytes: number) => void;
  signal: AbortSignal;
  status: (text: string) => void;
  // bytes counts all traffic. current is the size of the download in progress.
  progress: (bytes: number, peers: number, current?: number) => void;
  received: Receive;
  fail: (reason: string) => void;
};
const chunkSize = 256 * 1024;
type Swarm = {
  anchor: Origin;
  local: () => Seed | undefined;
  serve: boolean;
  follow: boolean;
  signal: AbortSignal;
  progress: (received: number, served: number, peers: number, current?: number) => void;
  received: Receive;
  tracker?: string;
  upToDate?: () => void;
  expected?: (bytes: number) => void;
};

// A room follows one identity across revisions. Discovery exchanges offers only.
// A peer must verify a signed tip before requesting any Git records.
export async function openSwarm(s: Swarm) {
  const anchor = await verify(s.anchor);
  const { joinRoom } = await import("@trystero-p2p/torrent");
  const { signal } = s;
  signal.throwIfAborted();
  const room = joinRoom(
    {
      appId: "gitcommons-v2",
      password: anchor.key,
      identity: "none",
      maxReceiveBytes: chunkSize * 2,
      ...(s.tracker
        ? { relayConfig: { urls: [s.tracker] }, rtcConfig: { iceServers: [] } }
        : relays()),
    },
    anchor.publicKey + "-" + anchor.key,
  );
  const heads = room.makeAction<string, string>("git-head", { kind: "request" });
  const chunks = room.makeAction<string, Uint8Array>("git-pack", { kind: "request" });
  const ids = () => Object.keys(room.getPeers());
  const traffic = (down = 0, up = 0, current?: number) =>
    s.progress(down, up, ids().length, current);
  heads.onRequest(() => {
    const seed = s.local();
    return s.serve && seed && !signal.aborted ? descriptor(seed.origin) : "";
  });
  chunks.onRequest(async (request) => {
    const seed = s.local();
    check(
      s.serve && seed && !signal.aborted && typeof request === "string" && request.length < 160,
    );
    const [hash, reuse, offset] = JSON.parse(request);
    check(
      seed.origin.digest === hash &&
        Number.isSafeInteger(offset) &&
        offset >= 0 &&
        offset % chunkSize === 0,
    );
    const wire = await missingBytes(seed.bundle, reuse);
    check(offset < wire.size);
    const data = new Uint8Array(await wire.slice(offset, offset + chunkSize).arrayBuffer());
    traffic(0, data.length);
    return data;
  });
  let busy = false;
  // Keep received chunks when a peer leaves mid-transfer. A different peer
  // offering the same signed digest can supply the remainder.
  let partial: { digest: string; reuse: number; offset: number; parts: BlobPart[] } | undefined;
  async function poll() {
    if (!s.follow || busy || signal.aborted) return;
    busy = true;
    try {
      for (const target of ids()) {
        if (signal.aborted) return;
        const options = { target, timeoutMs: 15000, signal };
        try {
          const text = await heads.request("", options);
          if (!text) continue;
          const next = await verify(parseDescriptor(text));
          compatible(anchor, next);
          const base = s.local();
          if (base) compatible(base.origin, next);
          if (base?.origin.seq === next.seq) {
            s.upToDate?.();
            continue;
          }
          const plan = await deltaPlan(base, next);
          const length = next.size - plan.reuse;
          s.expected?.(length);
          if (!partial || partial.digest !== next.digest || partial.reuse !== plan.reuse)
            partial = { digest: next.digest, reuse: plan.reuse, parts: [], offset: 0 };
          traffic(0, 0, partial.offset);
          while (partial.offset < length) {
            signal.throwIfAborted();
            const data = await chunks.request(
              JSON.stringify([next.digest, plan.reuse, partial.offset]),
              options,
            );
            check(
              data instanceof Uint8Array &&
                data.length === Math.min(chunkSize, length - partial.offset),
            );
            partial.parts.push(new Uint8Array(data));
            partial.offset += data.length;
            traffic(data.length, 0, partial.offset);
          }
          const wire = new Blob(partial.parts);
          partial = undefined;
          const bundle = await plan.restore(wire);
          signal.throwIfAborted();
          await s.received(bundle, next, wire.size);
        } catch {
          // Stale, unavailable or invalid peers cannot replace our last copy.
          // Continue with other peers and retry on the next announcement.
        }
      }
    } finally {
      busy = false;
    }
  }
  const timer = setInterval(poll, 5000);
  signal.addEventListener(
    "abort",
    () => {
      clearInterval(timer);
      partial = undefined;
      void room.leave().catch(() => {});
    },
    { once: true },
  );
  room.onPeerJoin(() => {
    traffic();
    void poll();
  });
  room.onPeerLeave(() => {
    if (!signal.aborted) traffic();
  });
  await room.ready;
}

export async function discover(t: Transfer) {
  const { bundle, invite } = t;
  let total = 0;
  t.status(bundle ? "Seeding while this page stays open." : "Looking for a seeder…");
  await openSwarm({
    anchor: invite,
    local: () => (bundle ? { origin: invite, bundle } : t.base),
    serve: !!bundle,
    follow: !bundle,
    signal: t.signal,
    received: t.received,
    expected: t.expected,
    upToDate: () => t.status("This peer has the same revision. Listening for updates…"),
    progress: (down, up, peers, current) => t.progress((total += down + up), peers, current),
  });
}
function encode(sdp: string) {
  return btoa(sdp).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
function decode(code: string) {
  check(/^[A-Za-z0-9_-]{1,24000}$/.test(code), "Invalid pairing code.");
  const sdp = atob(code.replaceAll("-", "+").replaceAll("_", "/"));
  check(
    sdp.startsWith("v=0") && sdp.includes("m=application ") && !/^m=(?!application )/m.test(sdp),
    "Expected a WebRTC data channel.",
  );
  return sdp;
}
async function describe(pc: RTCPeerConnection) {
  await pc.setLocalDescription();
  if (pc.iceGatheringState !== "complete") {
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 4000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === "complete") {
          clearTimeout(timer);
          resolve();
        }
      };
    });
  }
  const sdp = pc.localDescription?.sdp;
  check(
    sdp?.includes("a=candidate:"),
    "No direct network route available. Try automatic discovery.",
  );
  return encode(sdp!);
}

// One-time manual pairing has no external discovery, STUN, TURN or room service.
export async function pair(t: Transfer) {
  const { signal, invite, bundle } = t;
  await verify(invite);
  const plan = await deltaPlan(t.base, invite);
  const expected = invite.size - plan.reuse;
  if (!bundle) t.expected?.(expected);
  signal.throwIfAborted();
  const pc = new RTCPeerConnection({ iceServers: [] });
  let done = false;
  // Expire an unanswered invite, and a transfer that stops making progress.
  let timeout: ReturnType<typeof setTimeout> | undefined;
  function idle() {
    clearTimeout(timeout);
    if (done || signal.aborted) return;
    timeout = setTimeout(() => {
      if (done || signal.aborted) return;
      done = true;
      t.fail(
        pc.connectionState === "connected"
          ? "Transfer stalled. Create a new direct invite."
          : "Pairing expired. Create a new direct invite.",
      );
      pc.close();
    }, 180000);
  }
  idle();
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timeout);
      pc.close();
    },
    { once: true },
  );
  const fail = () => {
    if (!signal.aborted && !done)
      t.fail("Direct connection failed. Try a fresh invite on the same network.");
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") fail();
  };
  function attach(channel: RTCDataChannel) {
    if (channel.label !== "gitcommons-v2") {
      channel.close();
      return;
    }
    let total = 0;
    channel.binaryType = "arraybuffer";
    channel.onclose = () => {
      if (done) t.progress(total, 0);
      else fail();
    };
    channel.onerror = fail;
    const pieces: BlobPart[] = [];
    let wire: Blob | undefined;
    let requested = false;
    channel.onmessage = async ({ data }) => {
      if (done || signal.aborted) return;
      idle();
      try {
        if (bundle) {
          if (data === "complete" && wire && total === wire.size) {
            done = true;
            clearTimeout(timeout);
            t.status("Sent. The recipient is verifying the Git history.");
            return;
          }
          check(!requested && typeof data === "string" && /^get [0-9]{1,10}$/.test(data));
          requested = true;
          wire = await missingBytes(bundle, Number(data.slice(4)));
          await send();
          return;
        }
        if (data === "end") {
          check(total === expected);
          done = true;
          clearTimeout(timeout);
          channel.send("complete");
          const restored = await plan.restore(new Blob(pieces));
          pieces.length = 0;
          signal.throwIfAborted();
          await t.received(restored, invite, total);
          return;
        }
        check(
          data instanceof ArrayBuffer &&
            data.byteLength > 0 &&
            data.byteLength <= 16384 &&
            total + data.byteLength <= expected,
        );
        pieces.push(data);
        total += data.byteLength;
        if (total % chunkSize === 0 || total === expected) t.progress(total, 1, total);
      } catch (e) {
        if (!signal.aborted) t.fail(e instanceof Error ? e.message : "Invalid peer transfer.");
      }
    };
    let sending = false,
      ended = false;
    async function send() {
      if (sending || !wire || ended) return;
      sending = true;
      try {
        while (
          channel.readyState === "open" &&
          !signal.aborted &&
          total < wire.size &&
          channel.bufferedAmount < 4 * chunkSize
        ) {
          const data = await wire.slice(total, total + chunkSize).arrayBuffer();
          for (let pos = 0; pos < data.byteLength; pos += 16384)
            channel.send(data.slice(pos, pos + 16384));
          total += data.byteLength;
          idle();
          t.progress(total, 1);
        }
        if (total === wire.size) {
          ended = true;
          channel.send("end");
        }
      } catch {
        fail();
      } finally {
        sending = false;
      }
    }
    if (bundle) {
      channel.bufferedAmountLowThreshold = chunkSize;
      channel.onbufferedamountlow = send;
    } else {
      const request = () => {
        if (!requested) {
          requested = true;
          channel.send("get " + plan.reuse);
        }
      };
      channel.onopen = request;
      if (channel.readyState === "open") request();
    }
  }
  if (bundle) {
    attach(pc.createDataChannel("gitcommons-v2"));
    const offer = await describe(pc);
    return {
      offer,
      answer: (code: string) =>
        pc.setRemoteDescription({ type: "answer", sdp: decode(code.trim()) }),
    };
  }
  pc.ondatachannel = (e) => {
    pc.ondatachannel = null;
    attach(e.channel);
  };
  await pc.setRemoteDescription({ type: "offer", sdp: decode(invite.offer!) });
  return { reply: await describe(pc) };
}
