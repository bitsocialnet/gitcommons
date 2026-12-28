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
    const { seed, onlySeed, trackers, accounts } = JSON.parse(json || "{}") ?? {};
    const text = (value: unknown) => (typeof value === "string" ? publicHost(value) : undefined);
    let urls: string[] = [];
    try {
      if (Array.isArray(trackers)) urls = parseTrackers(trackers.join("\n"));
    } catch {
      /* An invalid saved list falls back to the public trackers. */
    }
    return {
      ...(text(seed) && { seed: text(seed), ...(onlySeed === true && { onlySeed }) }),
      ...(urls.length && { trackers: urls }),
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
/** Replaces every choice. Empty values return to the defaults. Throws when storage is blocked. */
export function saveServices(next: Services) {
  const kept = parseServices(JSON.stringify(next));
  if (Object.keys(kept).length) localStorage.setItem(KEY, JSON.stringify(kept));
  else localStorage.removeItem(KEY);
  return kept;
}

/** Room options for the peer client. Peers meet only when they share at least one tracker. */
export const relays = () => {
  const { trackers } = services();
  return trackers ? { relayConfig: { urls: trackers } } : {};
};
