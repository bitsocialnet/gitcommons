import { hostOrigin } from "./git/host.ts";

/**
 * The outside services this browser uses, chosen in settings and kept on this device. GitCommons has
 * no company behind it, so each one is a default that anyone can replace, never a requirement.
 */
export type Services = {
  /** Radicle seed that answers first. The other public seeds stay as fallbacks. */
  seed?: string;
  /** Ask only the chosen seed, so no other seed learns what this browser reads. */
  onlySeed?: true;
  /** WebSocket trackers that introduce peers to each other, in place of the public defaults. */
  trackers?: string[];
  /** Origin of the repository host: HTTPS, or HTTP on this computer. */
  host?: string;
  /** Contact no repository host, not even the default or one named in a link. */
  noHost?: true;
  /** Host of the account service offered when someone logs in or signs up. */
  accounts?: string;
};
const KEY = "gitcommons.services";
const HOST =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}(?::\d{1,5})?$/;

/** A public host name, from a name or an https link. Undefined when it is neither. */
export function publicHost(value: string) {
  const host = value
    .trim()
    .toLowerCase()
    .replace(/^(?:https|wss):\/\//, "")
    .replace(/\/+$/, "");
  return HOST.test(host) && !/\.(?:local|localhost)(?::|$)/.test(host) ? host : undefined;
}

/** One secure WebSocket address per line. Throws on a line that is not one. */
export function parseTrackers(value: string) {
  const lines = value.split(/[\s,]+/).filter(Boolean);
  if (lines.length > 10) throw new Error("Use up to 10 trackers.");
  return [
    ...new Set(
      lines.map((line) => {
        let url: URL | undefined;
        try {
          url = new URL(line);
        } catch {
          /* Reported below. */
        }
        if (url?.protocol !== "wss:" || url.username || url.password)
          throw new Error("“" + line + "” is not a wss:// tracker address.");
        return url.href;
      }),
    ),
  ];
}

export function parseServices(json: string | null): Services {
  try {
    const { seed, onlySeed, trackers, host, noHost, accounts } = JSON.parse(json || "{}") ?? {};
    const text = (value: unknown) => (typeof value === "string" ? publicHost(value) : undefined);
    let origin: string | undefined;
    try {
      if (typeof host === "string") origin = hostOrigin(host);
    } catch {
      /* An invalid saved address falls back to the default host. */
    }
    let urls: string[] = [];
    try {
      if (Array.isArray(trackers)) urls = parseTrackers(trackers.join("\n"));
    } catch {
      /* An invalid saved list falls back to the public trackers. */
    }
    return {
      ...(text(seed) && { seed: text(seed), ...(onlySeed === true && { onlySeed }) }),
      ...(urls.length && { trackers: urls }),
      ...(origin && { host: origin }),
      ...(noHost === true && { noHost }),
      ...(text(accounts) && { accounts: text(accounts) }),
    };
  } catch {
    return {};
  }
}
export function services(): Services {
  try {
    return parseServices(localStorage.getItem(KEY));
  } catch {
    return {};
  }
}
const listeners = new Set<() => void>();
/** Calls back when a choice changes here or in another tab. Returns a function that stops it. */
export function onServices(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}
/** Replaces every choice. Empty values return to the defaults. Throws when storage is blocked. */
export function saveServices(next: Services) {
  const kept = parseServices(JSON.stringify(next));
  if (Object.keys(kept).length) localStorage.setItem(KEY, JSON.stringify(kept));
  else localStorage.removeItem(KEY);
  for (const listener of listeners) listener();
  return kept;
}

/** Room options for the peer client. Peers meet only when they share at least one tracker. */
export const relays = () => {
  const { trackers } = services();
  return trackers ? { relayConfig: { urls: trackers } } : {};
};
