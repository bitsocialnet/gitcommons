import type PKC from "@pkcprotocol/pkc-js";
import type { AccountService } from "./bsip26.ts";

/**
 * Bitsocial accounts and profile hosting on the default Forge RPC, ported from Seedit master
 * (src/lib/forge-hosting.ts and src/hooks/use-forge-hosting.ts). The account service is the
 * same one Seedit uses, so one email and password unlock the same key and profile in both apps.
 *
 * The host only runs the profile community. The account keeps browsing and posting over its own
 * P2P client, and its key signs the profile's anchor record here, so the host never holds it.
 *
 * On by default. VITE_FORGE_RPC_URL names another host, or "off" disables accounts.
 */
export const DEFAULT_FORGE_RPC_URL = "wss://rpc.bitsocialforge.com";

export type ForgePkc = Awaited<ReturnType<typeof PKC>>;
type ForgeRpcSettings = NonNullable<ForgePkc["clients"]["pkcRpcClients"][string]["settings"]>;
export type ForgeCommunity = Awaited<ReturnType<ForgePkc["createCommunity"]>>;

/** The account's profile (BSIP-14): a community anchored at the account's own signing key. */
export type ForgeProfile = { forgeRpcUrl: string; address: string; createdAt: number };
/** The signed-in account service on this device. */
export type ForgeSignedIn = { service: AccountService; email: string; signedInAt: number };
export type AccountBinding = { host: string; email: string };
/** Same shape and field name as Seedit, so an exported account opens in either app. */
export type ForgeHosting = {
  authKeys: Record<string, string>;
  communities: Record<string, { forgeRpcUrl?: string; anchorPrivateKey?: string; createdAt?: number; deletedAt?: number }>;
  profile?: ForgeProfile;
  signedIn?: ForgeSignedIn;
  browsingGuest?: true;
  bindings?: AccountBinding[];
  pending?: AccountBinding;
};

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

export const readForgeHosting = (account: object | undefined): ForgeHosting => {
  const stored =
    account && "forgeHosting" in account
      ? (account.forgeHosting as Partial<ForgeHosting> | undefined)
      : undefined;
  return {
    authKeys: stored?.authKeys ?? {},
    communities: stored?.communities ?? {},
    ...(stored?.profile ? { profile: stored.profile } : {}),
    ...(stored?.browsingGuest === true ? { browsingGuest: true as const } : {}),
    ...(stored?.bindings ? { bindings: stored.bindings } : {}),
    ...(stored?.pending ? { pending: stored.pending } : {}),
    ...(stored?.signedIn?.service ? { signedIn: stored.signedIn } : {}),
  };
};

export const isSignedInAccount = (account: object | undefined) => {
  const { signedIn, authKeys } = readForgeHosting(account);
  return Boolean(signedIn && authKeys[signedIn.service.node ?? signedIn.service.api]);
};

const PROFILE_OWNER_ONLY_ERROR = "Only the owner can post to this profile.";

/** A profile as BSIP-14 configures one for an owner who reaches its node over pubsub. Matches Seedit. */
export const getProfileCreateOptions = (ownerAddress: string) => ({
  roles: { [ownerAddress]: { role: "owner" } },
  suggested: { uiType: "author" },
  settings: {
    challenges: [
      {
        name: "fail",
        options: { error: PROFILE_OWNER_ONLY_ERROR },
        publicOptions: ["error"],
        exclude: [{ roles: ["owner"] }],
      },
    ],
    pages: { posts: [{ name: "new", preloaded: true }], replies: [] },
  },
});

const base64ToBytes = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
const bytesToBase64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
const base64UrlToBase64 = (base64Url: string) => {
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  return base64 + "=".repeat((4 - (base64.length % 4)) % 4);
};
// PKCS #8 header for an Ed25519 key; a pkc private key is the 32-byte seed that follows it.
const PKCS8_ED25519_PREFIX = [
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
];

/** Signs like a pkc-js signer; stored signers may lack publicKey, so it is derived from the seed. */
export const signWithAccountKey = async (privateKeyBase64: string, message: string) => {
  const seed = base64ToBytes(privateKeyBase64);
  if (seed.length !== 32) throw new Error("account key is not an ed25519 key");
  const key = await crypto.subtle.importKey(
    "pkcs8",
    new Uint8Array([...PKCS8_ED25519_PREFIX, ...seed]),
    { name: "Ed25519" },
    true,
    ["sign"],
  );
  const { x } = await crypto.subtle.exportKey("jwk", key);
  if (!x) throw new Error("could not derive the account public key");
  const signature = new Uint8Array(
    await crypto.subtle.sign("Ed25519", key, new TextEncoder().encode(message)),
  );
  return { publicKey: base64UrlToBase64(x), signature: bytesToBase64(signature) };
};

const FORGE_CONNECT_TIMEOUT_MS = 20_000;
const FORGE_TEARDOWN_TIMEOUT_MS = 3_000;

/** pkc-js waits for every unsubscribe answer, which a stalled host may never send. */
export const destroyForgeClient = (pkc: { destroy: () => Promise<unknown> }) =>
  Promise.race([
    pkc.destroy().catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, FORGE_TEARDOWN_TIMEOUT_MS)),
  ]);

/** A pkc-js client that talks only to the host; the account's own client is untouched. */
export const connectToForge = async (forgeRpcUrl: string, authKey: string) => {
  if (!/^[A-Za-z0-9_-]+$/.test(authKey)) throw new Error("invalid account host credential");
  const { default: PKC } = await import("@pkcprotocol/pkc-js");
  const pkc = await PKC({ pkcRpcClientsOptions: [`${normalizeForgeRpcUrl(forgeRpcUrl)}/${authKey}`] });
  try {
    const rpcClient = Object.values(pkc.clients.pkcRpcClients)[0];
    if (!rpcClient) throw new Error("no account host client");
    if (!rpcClient.settings)
      await new Promise<ForgeRpcSettings>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("the account host did not answer")),
          FORGE_CONNECT_TIMEOUT_MS,
        );
        rpcClient.once("settingschange", (settings: ForgeRpcSettings) => {
          clearTimeout(timer);
          resolve(settings);
        });
        pkc.once("error", (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        });
      });
    pkc.on("error", () => {});
    return pkc;
  } catch (error) {
    await destroyForgeClient(pkc);
    throw error;
  }
};

/** pkc-js rejects RPC calls with a JSON-RPC error object; the cause is in `data.reason`. */
export const toError = (error: unknown) => {
  const reason: unknown =
    error && typeof error === "object" && "data" in error
      ? Reflect.get(Object(error.data), "reason")
      : undefined;
  if (typeof reason === "string" && reason) return new Error(reason);
  if (error instanceof Error) return error;
  const message =
    error && typeof error === "object" && "message" in error && typeof error.message === "string"
      ? error.message
      : String(error);
  return new Error(message);
};

const openForgeCommunity = (pkc: ForgePkc, address: string): Promise<ForgeCommunity> =>
  pkc.createCommunity({ address }).catch((error: unknown) => Promise.reject(toError(error)));

/** Only resume an owner-scoped BSIP-14 community. Never delegate to an unrelated minter. */
export const isAccountProfile = (
  community: ForgeCommunity,
  address: string,
): community is Extract<ForgeCommunity, { publishAnchorRecord: unknown }> =>
  "publishAnchorRecord" in community &&
  community.address === address &&
  community.anchor?.publicKey === address &&
  community.suggested?.uiType === "author" &&
  community.roles?.[address]?.role === "owner" &&
  !Object.entries(community.roles).some(([key, role]) => key !== address && role.role === "owner") &&
  Boolean(community.signer?.address);

type Anchored = Extract<ForgeCommunity, { prepareAnchorPublish: unknown }>;
const prepareProfileCreation = async (community: Anchored) =>
  community.prepareAnchorPublish().catch((error: unknown) => {
    const data = error && typeof error === "object" && "data" in error ? Object(error.data) : undefined;
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    if (
      code === "ERR_UNABLE_TO_DETERMINE_ANCHOR_SEQUENCE" ||
      data?.nodeError === "ERR_UNABLE_TO_DETERMINE_ANCHOR_SEQUENCE" ||
      data?.reason === "No anchor record has been published for this community; sign sequence 0"
    )
      return { hasPersistedAnchorRecord: false, nextSequence: 0 };
    throw error;
  });

/**
 * Creates or resumes the account's profile on the host. A profile Seedit already created for the
 * same key is resumed, never recreated, because its address is the account key's address.
 */
export const ensureHostedProfile = async (
  pkc: ForgePkc,
  signer: { address: string; privateKey: string },
  title?: string,
) => {
  const { createAnchorIpnsRecord } = await import("@pkcprotocol/pkc-js");
  const existing = await openForgeCommunity(pkc, signer.address);
  if (!("publishAnchorRecord" in existing)) {
    const profile = getProfileCreateOptions(signer.address);
    const settings = { ...profile.settings, fetchThumbnailUrls: false };
    const community = await pkc
      .createCommunity({
        ...profile,
        settings,
        ...(title ? { title } : {}),
        anchor: { publicKey: signer.address },
      } as Parameters<ForgePkc["createCommunity"]>[0])
      .catch((error: unknown) => Promise.reject(toError(error)));
    const minter = community.signer?.address;
    if (!("publishAnchorRecord" in community) || !minter)
      throw new Error("the account host did not create a profile it runs");
    try {
      const { nextSequence } = await prepareProfileCreation(community);
      await community.publishAnchorRecord(
        await createAnchorIpnsRecord({ anchorSigner: signer, minterIpnsName: minter, sequence: nextSequence }),
      );
    } catch (error) {
      // Until its anchor record is published the profile is only a claim. Remove it.
      await community.delete().catch(() => {});
      throw toError(error);
    }
    await community.start().catch((error: unknown) => Promise.reject(toError(error)));
    return;
  }
  if (!isAccountProfile(existing, signer.address))
    throw new Error("This community is not your author profile.");
  if (existing.anchorRecordSequence === undefined && !existing.started) {
    const prepared = await prepareProfileCreation(existing);
    if (!prepared.hasPersistedAnchorRecord)
      await existing.publishAnchorRecord(
        await createAnchorIpnsRecord({
          anchorSigner: signer,
          minterIpnsName: existing.signer!.address,
          sequence: prepared.nextSequence,
        }),
      );
  }
  if (!existing.started) await existing.start();
};

/** Looks up a profile this account already runs on the host, without creating or starting one. */
export const findHostedProfile = async (pkc: ForgePkc, address: string) => {
  const candidate = await openForgeCommunity(pkc, address);
  return isAccountProfile(candidate, address) && candidate.started ? candidate : undefined;
};

// Check the current session and save its changes in the same operation, so a late profile response
// cannot restore a credential after logout.
let pending = Promise.resolve();
export const queueAccountWrite = <T,>(write: () => Promise<T>): Promise<T> => {
  const result = pending.then(write);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
};
