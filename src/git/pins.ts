import { useSyncExternalStore } from "react";
import { gitTraffic } from "../network.ts";
import { getReplica, pin, pinnedRepos, remember } from "./library.ts";
import type { Seed } from "./sync.ts";
import { replicas, savedSnapshots } from "../project.ts";
const available = (key: string) =>
  key.startsWith("@") ? savedSnapshots.has(key.slice(1)) : replicas.has(key);

type Session = {
  controller: AbortController;
  peers: number;
  served: number;
  status: string;
  seed?: Seed;
  refresh?: () => void;
};
const sessions = new Map<string, Session>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  for (const listener of listeners) listener();
}
export function useSession(repo: string) {
  return useSyncExternalStore(subscribe, () => sessions.get(repo));
}
function update(repo: string, session: Session, change: Partial<Session>) {
  if (session.controller.signal.aborted) return;
  Object.assign(session, change);
  sessions.set(repo, { ...session });
  notify();
}
async function start(repo: string) {
  if (sessions.has(repo)) return;
  const session: Session = {
    controller: new AbortController(),
    peers: 0,
    served: 0,
    status: "Starting…",
  };
  const { signal } = session.controller;
  update(repo, session, {});
  const refresh = async () => {
    const copy = await getReplica(repo);
    const origin = copy.project.snapshot?.origin ?? copy.project.replica!;
    if (origin.signature && (!session.seed || session.seed.origin.seq < origin.seq))
      update(repo, session, {
        seed: { origin, bundle: copy.bundle },
        status: copy.project.snapshot ? "Seeding" : "Seeding revision " + origin.seq,
      });
  };
  try {
    session.refresh = () => {
      void refresh().catch(() => {});
    };
    await refresh();
    signal.throwIfAborted();
    if (!session.seed) throw new Error("Sign the repository before seeding.");
    const { openSwarm } = await import("./transfer.ts");
    await openSwarm({
      anchor: session.seed.origin,
      local: () => session.seed,
      serve: true,
      follow: !repo.startsWith("@"),
      signal,
      progress: (down, up, peers) => {
        if (signal.aborted) return;
        gitTraffic.peers += peers - session.peers;
        gitTraffic.served += up;
        gitTraffic.received += down;
        if (peers !== session.peers || up)
          update(repo, session, { peers, served: session.served + up });
      },
      received: async (bundle, origin) => {
        try {
          const { importBundle } = await import("./import.ts");
          await importBundle(repo, bundle, () => {}, signal, origin);
          await refresh();
        } catch (e) {
          update(repo, session, { status: e instanceof Error ? e.message : "Update rejected." });
          throw e;
        }
      },
    });
  } catch (e) {
    // A session that never opened its swarm is not seeding. Keep the saved
    // pin preference and let the caller report the error and retry.
    if (signal.aborted) return;
    stop(repo);
    throw e;
  }
}
const channel =
  typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("gitcommons-library");
function stop(repo: string) {
  const session = sessions.get(repo);
  if (session) {
    session.controller.abort();
    gitTraffic.peers -= session.peers;
    sessions.delete(repo);
    notify();
  }
}
export async function setPinned(repo: string, enabled: boolean) {
  await pin(repo, enabled);
  channel?.postMessage({ pin: repo });
  if (enabled) return start(repo);
  stop(repo);
}
export async function resume() {
  // Broadcast only invalidations. Re-read the committed library before
  // serving any data or acting on another tab's seeding preference.
  window.addEventListener("gitcommons-saved", (e) => {
    const saved = (e as CustomEvent<string>).detail;
    channel?.postMessage({ saved });
    refreshSession(saved);
  });
  if (channel)
    channel.onmessage = async ({ data }) => {
      await remember();
      if (data.saved) {
        refreshSession(data.saved);
        window.dispatchEvent(new CustomEvent("gitcommons-refreshed", { detail: data.saved }));
      }
      if (data.pin) {
        if ((await pinnedRepos()).includes(data.pin) && available(data.pin))
          void start(data.pin).catch(() => {});
        else stop(data.pin);
      }
    };
  for (const repo of await pinnedRepos()) if (available(repo)) void start(repo).catch(() => {});
}
function refreshSession(key: string) {
  const session = sessions.get(key);
  if (!session) return;
  if (key.startsWith("@")) {
    // A new catalog entry has its own room. Never advertise its bytes
    // against an older public snapshot's signed descriptor.
    stop(key);
    void start(key).catch(() => {});
  } else session.refresh?.();
}
