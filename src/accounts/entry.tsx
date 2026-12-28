import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { UserRound, X } from "lucide-react";
import { later, LoadFailed } from "../later.tsx";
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
const SignInDialog = later(() => loadDialog().then((m) => m.SignInDialog), "The account form");
const AccountMenu = later(() => loadDialog().then((m) => m.AccountMenu), "Your account");

/** Stands in for the dialog when its code cannot be downloaded, such as without a connection. */
function SignInFailed({ retry }: { retry: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement;
    element?.showModal();
    return () => {
      element?.close();
      // React has already removed the dialog, so the browser no longer returns focus by itself.
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="sign-in"
      aria-labelledby="sign-in-failed"
      onCancel={(event) => {
        event.preventDefault();
        closeSignIn();
      }}
    >
      <div className="dialog-title">
        <h2 id="sign-in-failed">Log in</h2>
        <button className="icon" aria-label="Close" onClick={closeSignIn}>
          <X size={20} />
        </button>
      </div>
      <LoadFailed what="The account form" retry={retry} />
    </dialog>
  );
}

export function SignInHost() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => mode,
  );
  return current ? (
    <SignInDialog key={current} mode={current} failed={(retry) => <SignInFailed retry={retry} />} />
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
  const [signedIn, setSignedIn] = useState(false);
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
  // The button stays in place while the menu loads, so focus returns to it when the dialog closes.
  return (
    <>
      {!signedIn && <LogIn />}
      {load && <AccountMenu onSignedIn={setSignedIn} failed={() => null} />}
    </>
  );
}
