import { useSyncExternalStore } from "react";
import { onServices, services } from "../services.ts";
import { hostOrigin } from "./host.ts";

/** The host this build suggests. VITE_GIT_HOST_URL is unset until a public host exists. */
export function defaultHost() {
  const configured = (import.meta.env?.VITE_GIT_HOST_URL as string | undefined)?.trim();
  if (!configured || configured === "off") return undefined;
  try {
    return hostOrigin(configured);
  } catch {
    return undefined;
  }
}
/** The host in use. Follows changes made in settings or another tab. */
export function useHost() {
  const off = useSyncExternalStore(onServices, () => Boolean(services().noHost));
  const chosen = useSyncExternalStore(onServices, () => services().host);
  return { off, host: chosen ?? defaultHost() };
}
