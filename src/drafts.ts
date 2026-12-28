import type { Base } from "./patch.ts";

/** An unfinished edit, kept on this device under the exact version of the file it started from. */
export type Draft = { title: string; body: string };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
const PREFIX = "gitcommons.draft:";
/** `revises` is the submission a patch revision answers. */
export const draftKey = ({ repo, sha, path, oid }: Base, revises?: string) =>
  PREFIX + JSON.stringify({ repo, sha, path, oid }) + (revises ? ":" + revises : "");

export function readDraft(key: string, store: Store = localStorage): Draft | undefined {
  try {
    const draft = JSON.parse(store.getItem(key) || "null");
    if (typeof draft?.title === "string" && typeof draft.body === "string") return draft;
  } catch {
    /* Storage may be disabled. */
  }
}

/** Reads back the version a draft key names. Undefined for another file or another revision. */
function baseOf(key: string, { repo, path }: Base, revises?: string): Base | undefined {
  const suffix = revises ? ":" + revises : "";
  if (!key.startsWith(PREFIX) || !key.endsWith(suffix)) return;
  try {
    const base = JSON.parse(key.slice(PREFIX.length, key.length - suffix.length));
    const id = /^[0-9a-f]{40}$/;
    if (base?.repo === repo && base.path === path && id.test(base.sha) && id.test(base.oid))
      return { repo, sha: base.sha, path, oid: base.oid };
  } catch {
    /* The key of a patch revision, or damaged. */
  }
}

/**
 * Finds a draft of this file that started from another commit, which happens when the project moves
 * on while someone is writing. A draft of the same content simply continues on `base`. Returns the
 * version that a remaining draft needs.
 */
export function otherDraft(base: Base, revises?: string, store?: Store): Base | undefined {
  try {
    store ??= localStorage;
    const key = draftKey(base, revises);
    let found: Base | undefined;
    for (const name of Array.from({ length: store.length }, (_, i) => store!.key(i) ?? "")) {
      const other = baseOf(name, base, revises);
      if (!other || name === key || !readDraft(name, store)) continue;
      if (other.oid === base.oid && !readDraft(key, store)) {
        store.setItem(key, store.getItem(name)!);
        store.removeItem(name);
      } else found = other;
    }
    return found;
  } catch {
    /* Storage may be disabled or full. */
  }
}
