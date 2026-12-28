/**
 * The default account host. On by default. VITE_FORGE_RPC_URL names another host, or "off" disables
 * accounts. Kept apart from forge.ts so that pages without an account never load the P2P client.
 */
export const DEFAULT_FORGE_RPC_URL = "wss://rpc.bitsocialforge.com";

const isLoopback = (hostname: string) =>
  hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(hostname);

export const normalizeForgeRpcUrl = (value: string) => {
  const url = new URL(value.trim());
  if (
    (url.protocol !== "wss:" && !(url.protocol === "ws:" && isLoopback(url.hostname))) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/*$/.test(url.pathname)
  )
    throw new Error("The account host must use a secure WebSocket URL without credentials or a path.");
  return url.origin;
};

/** The default account host's RPC URL, or undefined when accounts are switched off or misconfigured. */
export const getForgeRpcUrl = (): string | undefined => {
  const configured = (import.meta.env?.VITE_FORGE_RPC_URL as string | undefined)?.trim();
  if (configured === "off") return undefined;
  try {
    return normalizeForgeRpcUrl(configured || DEFAULT_FORGE_RPC_URL);
  } catch {
    return undefined;
  }
};
