import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { UserRound } from "lucide-react";
import { getForgeRpcUrl } from "./host.ts";

/**
 * The account controls every page shows. The Bitsocial client is over a megabyte and starts a peer
 * node, so load it only for someone who is signed in or asks to be. Reading code never needs it.
 */
export const PROFILE_ROUTE = /^#\/u\/(12D3KooW[1-9A-HJ-NP-Za-km-z]{44})$/;
export const accountsAvailable = () => Boolean(getForgeRpcUrl());

export type SignInMode = "signup" | "login";
let mode: SignInMode | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
export const openSignIn = (next: SignInMode) => {
  mode = next;
  emit();
};
export const closeSignIn = () => {
  mode = undefined;
  emit();
};

const loadDialog = () => import("./sign-in.tsx");
const SignInDialog = lazy(() => loadDialog().then((m) => ({ default: m.SignInDialog })));
const AccountMenu = lazy(() => loadDialog().then((m) => ({ default: m.AccountMenu })));

export function SignInHost() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => mode,
  );
  return current ? (
    <Suspense fallback={null}>
      <SignInDialog key={current} mode={current} />
    </Suspense>
  ) : null;
}

const SESSION = "gitcommons.session";
/** Remembers whether this browser has a signed-in account, so the next visit knows what to load. */
export function rememberSession(signedIn: boolean) {
  try {
    localStorage.setItem(SESSION, signedIn ? "in" : "out");
  } catch {
    /* The next visit checks again. */
  }
}
async function mayHaveSession() {
  try {
    const known = localStorage.getItem(SESSION);
    if (known) return known === "in";
    // A browser that used accounts before this marker existed has the client's database.
    return (await indexedDB.databases()).some((db) => db.name === "bitsocialReactHooks-accounts");
  } catch {
    return true;
  }
}

function LogIn() {
  if (!accountsAvailable()) return null;
  return (
    <button
      className="open account-login"
      aria-label="Log in"
      onPointerEnter={() => void loadDialog().catch(() => {})}
      onClick={() => openSignIn("login")}
    >
      <UserRound size={16} /> <span>Log in</span>
    </button>
  );
}

/** Header control: log in and sign up, or the signed-in account's menu. */
export function AccountButton() {
  const [load, setLoad] = useState(false);
  const signing = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => Boolean(mode),
  );
  useEffect(() => {
    let active = true;
    void mayHaveSession().then((found) => active && found && setLoad(true));
    return () => {
      active = false;
    };
  }, []);
  // Once the dialog opens, the menu follows the account it signs in.
  useEffect(() => {
    if (signing) setLoad(true);
  }, [signing]);
  return load ? (
    <Suspense fallback={<LogIn />}>
      <AccountMenu signedOut={<LogIn />} />
    </Suspense>
  ) : (
    <LogIn />
  );
}
