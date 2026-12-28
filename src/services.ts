/**
 * The outside services this browser uses, chosen in settings and kept on this device. GitCommons has
 * no company behind it, so each one is a default that anyone can replace, never a requirement.
 */
export type Services = {
  /** Radicle seed that answers first. The other public seeds stay as fallbacks. */
  seed?: string;
};
const KEY = "gitcommons.services";

export function services(): Services {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/** Saves one choice. An undefined value returns it to the default. Throws when storage is blocked. */
export function choose<K extends keyof Services>(name: K, value: Services[K]) {
  const next = { ...services(), [name]: value };
  localStorage.setItem(KEY, JSON.stringify(next));
}
