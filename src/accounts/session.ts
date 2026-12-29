import { services } from "../services.ts";
import {
  createAccount,
  getEthWalletFromPkcPrivateKey,
  importAccount,
  setAccount,
  setActiveAccount,
} from "@bitsocial/bitsocial-react-hooks";
import accountsStore from "@bitsocial/bitsocial-react-hooks/dist/stores/accounts/accounts-store.js";
import {
  accountClient,
  discoverAccountService,
  getForgeAccountErrorCode,
  logOutOnForge,
  normalizeBareKey,
  normalizeEmail,
  type AccountService,
} from "@bitsocial/account-client";
import {
  connectToForge,
  destroyForgeClient,
  ensureHostedProfile,
  findHostedProfile,
  getForgeRpcUrl,
  queueAccountWrite,
  readForgeHosting,
  signWithAccountKey,
  toError,
  type ForgeHosting,
} from "./forge.ts";
import { getTurnstileToken } from "./turnstile.ts";

/**
 * Sign-up, log-in and log-out for a Bitsocial account, following Seedit's src/hooks/use-sign-in.ts.
 * The account service stores only an encrypted copy of the account key. The password never
 * leaves this browser: it derives the login secret and the key that unwraps the account key.
 */
const { signUpOnForge, logInOnForge, verifyForgeAccount } = accountClient("gitcommons", signWithAccountKey);

type StoredAccount = Record<string, any>;
const getAccounts = (): Record<string, StoredAccount> => accountsStore.getState().accounts ?? {};
const getActiveAccount = (): StoredAccount | undefined => {
  const { activeAccountId } = accountsStore.getState();
  return activeAccountId ? getAccounts()[activeAccountId] : undefined;
};
type SetAccountInput = Parameters<typeof setAccount>[0];

export const defaultAccountHost = () => {
  const url = getForgeRpcUrl();
  return url ? (services().accounts ?? new URL(url).host) : "";
};
const discover = (host?: string) => discoverAccountService(host?.trim() || defaultAccountHost());

const assertActive = (account: StoredAccount) => {
  const current = getActiveAccount();
  if (account.id !== current?.id || current?.signer?.address !== account.signer.address)
    throw new Error("The active account changed.");
};

// Prevent two dialogs from switching the same device's active identity concurrently.
let changingSession = false;
const changeSession = async <T,>(operation: () => Promise<T>): Promise<T> => {
  if (changingSession) throw new Error("An account request is already in progress.");
  changingSession = true;
  try {
    return await operation();
  } finally {
    changingSession = false;
  }
};

export const updateForgeHosting = (accountId: string, update: (hosting: ForgeHosting) => ForgeHosting) =>
  queueAccountWrite(async () => {
    const account = getAccounts()[accountId];
    if (!account) return;
    await setAccount({ ...account, forgeHosting: update(readForgeHosting(account)) } as SetAccountInput);
  });

type Session = { service: AccountService; email: string; authKey: string };

// Keep the email/key association after logout, so a second sign-up with a different key cannot
// silently replace it.
const boundAccount = (host: string, email: string) =>
  Object.values(getAccounts()).find((account) =>
    readForgeHosting(account).bindings?.some((binding) => binding.host === host && binding.email === email),
  );

const saveSession = (account: StoredAccount, { service, email, authKey }: Session, displayName?: string) =>
  queueAccountWrite(async () => {
    assertActive(account);
    const current = getAccounts()[account.id];
    const { browsingGuest: _guest, pending: _pending, ...hosting } = readForgeHosting(current);
    const bindings = [
      ...(hosting.bindings ?? []).filter((binding) => binding.host !== service.host),
      { host: service.host, email },
    ];
    await setAccount({
      ...current,
      ...(displayName && { author: { ...current.author, displayName } }),
      forgeHosting: {
        ...hosting,
        bindings,
        authKeys: { ...hosting.authKeys, [service.node ?? service.api]: authKey },
        signedIn: { service, email, signedInAt: Date.now() },
      },
    } as SetAccountInput);
    // One account per service and email. Reaching this point after a key conflict means the user
    // accepted the replacement, so the older account keeps its key and history but not the binding.
    for (const other of Object.values(getAccounts())) {
      if (other.id === account.id) continue;
      const hosting = readForgeHosting(other);
      if (!hosting.bindings?.some((binding) => binding.host === service.host && binding.email === email)) continue;
      await setAccount({
        ...other,
        forgeHosting: {
          ...hosting,
          bindings: hosting.bindings.filter((binding) => !(binding.host === service.host && binding.email === email)),
        },
      } as SetAccountInput);
    }
  });

/** Creates or resumes the profile on the account host and records it on the account. */
export const createProfile = async (accountId: string) => {
  if (!getForgeRpcUrl()) throw new Error("Bitsocial accounts are turned off in this build.");
  const account = getAccounts()[accountId];
  const { signedIn, authKeys } = readForgeHosting(account);
  if (signedIn && !signedIn.service.node) throw new Error("This account service does not host profiles.");
  const node = signedIn?.service.node;
  const authKey = node && authKeys[node];
  if (!account?.signer?.privateKey || !node || !authKey) throw new Error("Log in to create a profile.");
  const pkc = await connectToForge(node, authKey);
  try {
    const title = typeof account.author?.displayName === "string" ? account.author.displayName.trim() : "";
    await ensureHostedProfile(
      pkc,
      { address: account.signer.address, privateKey: account.signer.privateKey },
      title || undefined,
    );
    await updateForgeHosting(accountId, (hosting) => {
      // Logged out or switched hosts while the profile was being created. The host runs it, and the
      // next log-in finds it again (restoreProfile).
      if (hosting.authKeys[node] !== authKey)
        throw new Error("you logged out before it was saved. Log in again to load it");
      return { ...hosting, profile: { forgeRpcUrl: node, address: account.signer.address, createdAt: Date.now() } };
    });
  } finally {
    await destroyForgeClient(pkc);
  }
};

/** A second device has the key but not the profile record. Find the profile the host already runs. */
const restoreProfile = async (accountId: string, { service, authKey }: Session, address: string) => {
  const node = service.node;
  if (!node) return;
  const pkc = await connectToForge(node, authKey);
  try {
    const profile = await findHostedProfile(pkc, address);
    if (!profile) return;
    await queueAccountWrite(async () => {
      const account = getAccounts()[accountId];
      const hosting = readForgeHosting(account);
      if (account?.signer?.address !== address || hosting.authKeys[node] !== authKey) return;
      const title = profile.title?.trim();
      await setAccount({
        ...account,
        ...(title && !account.author?.displayName ? { author: { ...account.author, displayName: title } } : {}),
        forgeHosting: { ...hosting, profile: { address, forgeRpcUrl: node, createdAt: Date.now() } },
      } as SetAccountInput);
    });
  } finally {
    await destroyForgeClient(pkc);
  }
};

export type SignUpResult = { profileError?: string; verify?: (code: string) => Promise<SignUpResult> };
type Login = { email: string; password: string; host?: string; mfaCode?: string };

export const signUp = ({ email: input, password, host, displayName }: Login & { displayName: string }) =>
  changeSession(async (): Promise<SignUpResult> => {
    const account = getActiveAccount();
    if (!account?.signer?.privateKey) throw new Error("Missing account key");
    if (readForgeHosting(account).signedIn) throw new Error("already logged in");
    const service = await discover(host);
    const email = normalizeEmail(input);
    const existing = boundAccount(service.host, email);
    if (existing && existing.id !== account.id) throw Object.assign(new Error("email_taken"), { code: "email_taken" });
    const request = { service, email, password, accountPrivateKey: account.signer.privateKey };
    const complete = async ({ authKey }: { authKey: string }): Promise<SignUpResult> => {
      try {
        await saveSession(account, { service, email, authKey }, displayName);
      } catch (error) {
        await logOutOnForge(service, authKey).catch(() => {});
        throw error;
      }
      if (!service.node) return {};
      try {
        await createProfile(account.id);
        return {};
      } catch (error) {
        return { profileError: toError(error).message };
      }
    };
    try {
      if (service.antispam && service.antispam.type !== "turnstile")
        throw Object.assign(new Error("unsupported_antispam"), { code: "unsupported_antispam" });
      // A bot check that fails, expires or times out here is not an unreachable service.
      const turnstileToken = service.antispam
        ? await getTurnstileToken(service.antispam.sitekey, "signup").catch((error: unknown) => {
            throw Object.assign(toError(error), { code: "antispam_failed" });
          })
        : undefined;
      assertActive(account);
      return await complete(await signUpOnForge({ ...request, turnstileToken }));
    } catch (error) {
      if (getForgeAccountErrorCode(error) !== "email_unverified") throw error;
      await updateForgeHosting(account.id, (hosting) => ({ ...hosting, pending: { host: service.host, email } }));
      // Never persist passwords or auth secrets. Verify with exactly the same service and key.
      return {
        verify: (code: string) =>
          changeSession(async () => {
            assertActive(account);
            return complete(await verifyForgeAccount({ ...request, code }));
          }),
      };
    }
  });

export class KeyConflict extends Error {
  readonly previousAccountId: string;
  readonly replacementAddress: string;
  readonly host: string;
  readonly email: string;
  constructor(previousAccountId: string, replacementAddress: string, host: string, email: string) {
    super("account_key_changed");
    this.previousAccountId = previousAccountId;
    this.replacementAddress = replacementAddress;
    this.host = host;
    this.email = email;
  }
}

/** Makes the unlocked key this device's active account, importing it when it is new here. */
const activateKey = async (active: StoredAccount, privateKey: string, session: Session, accepted?: KeyConflict) => {
  const signer = await active.pkc.createSigner({ privateKey, type: "ed25519" });
  const existing = boundAccount(session.service.host, session.email);
  if (existing && existing.signer.address !== signer.address) {
    const same =
      accepted &&
      accepted.previousAccountId === existing.id &&
      accepted.replacementAddress === signer.address &&
      accepted.host === session.service.host &&
      accepted.email === session.email;
    if (!same) throw new KeyConflict(existing.id, signer.address, session.service.host, session.email);
  }
  const findByKey = () =>
    Object.values(getAccounts()).find((candidate) => candidate.signer?.address === signer.address);
  if (!findByKey()) {
    const eth = await getEthWalletFromPkcPrivateKey(privateKey);
    const account = {
      id: crypto.randomUUID(),
      name: `Account ${signer.shortAddress ?? signer.address}`,
      version: active.version,
      // A restored key may have been used as a wallet before the HKDF migration.
      ethWalletDerivation: "hkdf-v1",
      signerSeedExposed: true,
      createdAt: Math.floor(Date.now() / 1000),
      signer,
      author: { address: signer.address, ...(eth ? { wallets: { eth } } : {}) },
    };
    assertActive(active);
    await importAccount(JSON.stringify({ account }));
  }
  const account = findByKey();
  if (!account) throw new Error("The account could not be imported.");
  assertActive(active);
  if (readForgeHosting(account).signedIn) throw new Error("already logged in");
  try {
    await setActiveAccount(account.name);
    await saveSession(account, session);
  } catch (error) {
    if (getActiveAccount()?.id === account.id && active.id !== account.id)
      await setActiveAccount(active.name).catch(() => {});
    throw error;
  }
  void restoreProfile(account.id, session, signer.address).catch(() => {});
};

export const logIn = ({ email: input, password, host, mfaCode, acceptedKeyChange }: Login & { acceptedKeyChange?: KeyConflict }) =>
  changeSession(async () => {
    const active = getActiveAccount();
    if (!active?.pkc) throw new Error("Missing account");
    const service = await discover(host);
    const email = normalizeEmail(input);
    const { authKey, privateKey } = await logInOnForge({ service, email, password, ...(mfaCode && { mfaCode }) });
    try {
      await activateKey(active, privateKey, { service, email, authKey }, acceptedKeyChange);
    } catch (error) {
      await logOutOnForge(service, authKey).catch(() => {});
      throw error;
    }
  });

/** Creates an account the hooks library manages; it becomes active only if it is the only one. */
const createGuestAccount = async () => {
  const before = new Set(Object.keys(getAccounts()));
  await createAccount();
  const created = Object.values(getAccounts()).find((account) => !before.has(account.id));
  if (!created) throw new Error("could not create an account on this device");
  return created;
};

export const logOut = () =>
  changeSession(async () => {
    const account = getActiveAccount();
    if (!account) return;
    const { signedIn, authKeys } = readForgeHosting(account);
    if (!signedIn) return;
    const previousGuest = Object.values(getAccounts()).find((candidate) => {
      const hosting = readForgeHosting(candidate);
      return hosting.browsingGuest && !hosting.signedIn && !hosting.profile && !hosting.bindings?.length;
    });
    const guest = previousGuest ?? (await createGuestAccount());
    if (!previousGuest) await updateForgeHosting(guest.id, (hosting) => ({ ...hosting, browsingGuest: true }));
    assertActive(account);
    const tokenKey = signedIn.service.node ?? signedIn.service.api;
    const token = authKeys[tokenKey];
    await updateForgeHosting(account.id, ({ signedIn: _signedIn, ...hosting }) => {
      const remaining = { ...hosting.authKeys };
      delete remaining[tokenKey];
      return { ...hosting, authKeys: remaining };
    });
    try {
      if (getActiveAccount()?.id === account.id) await setActiveAccount(guest.name);
    } catch (error) {
      // Still signing as this account: put the session back so Log out stays available to retry.
      await updateForgeHosting(account.id, (hosting) => ({
        ...hosting,
        signedIn,
        authKeys: token ? { ...hosting.authKeys, [tokenKey]: token } : hosting.authKeys,
      })).catch(() => {});
      throw error;
    }
    if (token) await logOutOnForge(signedIn.service, token).catch(() => {});
  });

export const downloadAccountKey = async (accountId?: string) => {
  const account = accountId ? getAccounts()[accountId] : getActiveAccount();
  const content = normalizeBareKey(account?.signer?.privateKey ?? "").replace(/=+$/, "");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
  link.download = `bitsocial-${account?.signer.address.slice(0, 12)}.txt`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};
