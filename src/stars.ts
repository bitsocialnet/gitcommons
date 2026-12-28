import { useSyncExternalStore } from "react";
import { isRepo } from "./project.ts";
import { isRid } from "./radicle/api.ts";

/**
 * Stars live on this device. `id` is a Radicle ID, or the owner/name of a project on this site. An
 * owner/name is only unique here, so publishing a star would need the publisher key as well
 * (docs/discovery-and-providers.md). `name` and `description` only label it while it loads.
 */
export type Star = { id: string; name: string; description?: string; at: number };
export const MAX_STARS = 200;
const KEY = "gitcommons.stars";
const SEEN = "gitcommons.stars-seen";
const CHANGED = "gitcommons-stars";

const text = (value: unknown, length: number) =>
  typeof value === "string" ? value.slice(0, length) : "";
export function parseStars(json: string | null): Star[] {
  try {
    const seen = new Set<string>();
    return (JSON.parse(json || "[]") as Star[]).flatMap((star) => {
      const { id, name, description, at } = star ?? {};
      if (typeof id !== "string" || !(isRid(id) || isRepo(id)) || seen.has(id)) return [];
      seen.add(id);
      return {
        id,
        name: text(name, 100) || id,
        ...(description ? { description: text(description, 300) } : {}),
        at: Number.isFinite(at) ? at : 0,
      };
    });
  } catch {
    return [];
  }
}

let raw: string | null | undefined;
let list: Star[] = [];
/** The same array until the stored value changes, so React can compare it. */
export function stars() {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(KEY);
  } catch {
    /* Storage may be disabled. */
  }
  if (stored !== raw) {
    raw = stored;
    list = parseStars(stored);
  }
  return list;
}

/** Adds or removes a star. Throws when it cannot be saved. */
export function toggleStar(star: Omit<Star, "at">, now = Date.now()) {
  const rest = stars().filter(({ id }) => id !== star.id);
  if (rest.length === stars().length) {
    if (rest.length >= MAX_STARS) throw new Error("Remove a star before adding another.");
    rest.unshift({ ...star, at: now });
  }
  localStorage.setItem(KEY, JSON.stringify(rest));
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(update: () => void) {
  window.addEventListener(CHANGED, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(CHANGED, update);
    window.removeEventListener("storage", update);
  };
}
export const useStars = () => useSyncExternalStore(subscribe, stars);

/** When the feed was last read, in milliseconds. Undefined on the first visit. */
export function lastSeen() {
  try {
    return Number(localStorage.getItem(SEEN)) || undefined;
  } catch {
    return undefined;
  }
}
export function markSeen(now = Date.now()) {
  try {
    localStorage.setItem(SEEN, String(now));
  } catch {
    /* Nothing is marked as new without storage. */
  }
}
