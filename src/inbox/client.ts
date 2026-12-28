import { useSyncExternalStore } from "react";
import { gitTraffic } from "../network.ts";
import { projects } from "../project.ts";
import type { Edit } from "../patch.ts";
import { configure, mark, readInbox, storeMessage } from "./storage.ts";
import { forProject } from "./target.ts";
import { submit, type Target, type Message, type Row } from "./messages.ts";

export type View = {
  rows: Row[];
  enabled: boolean;
  peers: number;
  anotherTab?: boolean;
  name?: string;
  mine?: string;
  fork?: string;
  error?: string;
};
type Session = {
  view: View;
  ticket: number;
  controller?: AbortController;
  records: Map<string, Message>;
  announce?: () => void;
};
const empty: View = { rows: [], enabled: false, peers: 0 };
const sessions = new Map<string, Session>();
let revision = 0;
const listeners = new Set<() => void>();
const channel =
  typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("gitcommons-inboxes");
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useInbox(repo: string) {
  const id = forProject(repo)?.id;
  return useSyncExternalStore(subscribe, () => (id ? (sessions.get(id)?.view ?? empty) : empty));
}
export function useInboxes() {
  useSyncExternalStore(subscribe, () => revision);
  return projects().flatMap((repo) => {
    const target = forProject(repo);
    const view = target && sessions.get(target.id)?.view;
    return target && view && (view.enabled || view.rows.length) ? [{ target, view }] : [];
  });
}
function update(session: Session, changes: Partial<View>) {
  if (changes.peers !== undefined) gitTraffic.peers += changes.peers - session.view.peers;
  session.view = { ...session.view, ...changes };
  revision++;
  for (const listener of listeners) listener();
}
function errorText(error: unknown) {
  return error instanceof Error ? error.message : "Could not open the patch inbox.";
}
async function start(target: Target, session: Session) {
  const controller = new AbortController();
  session.controller = controller;
  const { signal } = controller;
  async function serve() {
    signal.throwIfAborted();
    update(session, { anotherTab: false });
    const { openInbox } = await import("./transport.ts");
    const announce = await openInbox({
      target,
      signal,
      records: () => session.records,
      peers: (count) => {
        if (!signal.aborted && count !== session.view.peers) update(session, { peers: count });
      },
      receive: async (message) => {
        if (await storeMessage(target, message, false, signal)) {
          await changed(target);
        }
      },
      copied: async (ids) => {
        if (signal.aborted) return;
        const pending = session.view.rows.filter(
          (r) => r.local && !r.shared && ids.includes(r.message.id),
        );
        if (!pending.length) return;
        await mark(
          target.id,
          pending.map((r) => r.message.id),
          "shared",
        );
        await changed(target);
      },
      failure: (error) => {
        if (!signal.aborted) update(session, { error: errorText(error) });
      },
    });
    if (signal.aborted) return;
    session.announce = announce;
    await new Promise<void>((resolve) =>
      signal.addEventListener("abort", () => resolve(), { once: true }),
    );
  }
  try {
    // Tabs in a profile share IndexedDB. Only one may participate in a room,
    // or a second tab could acknowledge a "copy" on this very device.
    if (navigator.locks && channel) {
      update(session, { anotherTab: true });
      await navigator.locks.request("gitcommons.inbox." + target.id, { signal }, serve);
    } else await serve();
  } catch (error) {
    if (signal.aborted) return;
    controller.abort();
    session.controller = undefined;
    update(session, { peers: 0, anotherTab: false, error: errorText(error) });
  }
}
async function reload(target: Target) {
  let session = sessions.get(target.id);
  if (!session) {
    session = { view: empty, ticket: 0, records: new Map() };
    sessions.set(target.id, session);
  }
  const ticket = ++session.ticket;
  try {
    const { settings, rows } = await readInbox(target.id);
    if (ticket !== session.ticket) return;
    const enabled = !!settings?.enabled;
    const added = rows.some(({ message }) => !session.records.has(message.id));
    session.records = new Map(rows.map(({ message }) => [message.id, message]));
    if (!enabled) {
      session.controller?.abort();
      session.controller = undefined;
      session.announce = undefined;
    }
    update(session, {
      rows,
      enabled,
      mine: settings?.identity?.publicKey,
      name: settings?.name,
      fork: settings?.fork,
      error: undefined,
      peers: enabled ? session.view.peers : 0,
    });
    if (enabled && !session.controller) void start(target, session);
    else if (added) session.announce?.();
  } catch (error) {
    if (ticket === session.ticket) update(session, { error: errorText(error) });
  }
}
export async function changed(target: Target) {
  channel?.postMessage(target.repo);
  await reload(target);
}
export function resumeInboxes() {
  const refresh = (repo: string) => {
    const target = forProject(repo);
    if (target) void reload(target);
  };
  if (channel)
    channel.onmessage = ({ data }) => {
      if (typeof data === "string") refresh(data);
    };
  for (const repo of projects()) refresh(repo);
}
export async function connect(target: Target, enabled: boolean) {
  await configure(target.id, { enabled });
  await changed(target);
}
export async function sendPatch(target: Target, edit: Edit, name: string, previous?: string) {
  const settings = await configure(target.id, {}, true);
  const message = await submit(target, settings.identity!, edit, name, previous);
  await storeMessage(target, message, true);
  await changed(target);
  return message;
}
