import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useAccount } from "@bitsocial/bitsocial-react-hooks";
import { ChevronDown, KeyRound, LogOut, UserRound, X } from "lucide-react";
import { discoverAccountService, getForgeAccountErrorCode } from "@bitsocial/account-client";
import { services } from "../services.ts";
import { closeSignIn, openSignIn, rememberSession, type SignInMode } from "./entry.tsx";
import { isSignedInAccount, readForgeHosting } from "./forge.ts";
import {
  defaultAccountHost,
  downloadAccountKey,
  KeyConflict,
  logIn,
  logOut,
  signUp,
  type SignUpResult,
} from "./session.ts";

const PASSWORD_MIN_LENGTH = 8;
const DISPLAY_NAME_MAX_LENGTH = 30;

function messageFor(cause: unknown, password: string) {
  if (cause instanceof KeyConflict)
    return "This email is linked to a different key. Back up your previous key before continuing.";
  const code = getForgeAccountErrorCode(cause);
  switch (code) {
    case "invalid_code":
    case "invalid_mfa":
      return "Invalid code. Try again.";
    case "email_unverified":
      return "Sign-up is incomplete. Sign up again with the same key to get a new verification code.";
    case "invalid_login":
      return "Incorrect email or password.";
    case "email_taken":
      return "This email already has an account. Log in instead.";
    case "invalid_email":
      return "Enter a valid email address.";
    case "invalid_password":
      return [...password].length < PASSWORD_MIN_LENGTH
        ? `Use at least ${PASSWORD_MIN_LENGTH} characters.`
        : "This password contains unsupported characters.";
    case "invalid_service":
      return "That account service did not answer like a Bitsocial account service.";
    case "antispam_failed":
      return "Cloudflare's bot check could not verify this browser. Try again, check this device's date and time, or try without a VPN or browser extensions.";
    case "rate_limited":
      return "Too many attempts. Wait a few minutes and try again.";
    case "request_failed":
      return "The account service could not be reached. Try again later.";
    default:
      return "Request failed · " + code.replaceAll("_", " ");
  }
}

export function SignInDialog({ mode }: { mode: SignInMode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const device = useAccount();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [host, setHost] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState<KeyConflict>();
  const [mfa, setMfa] = useState(0);
  const [pending, setPending] = useState<SignUpResult>();
  const [profileFailed, setProfileFailed] = useState<string>();
  const signup = mode === "signup";
  const ready = Boolean(signup ? device?.signer?.privateKey : device?.pkc?.createSigner);
  const service = host.trim() || defaultAccountHost();
  // Ask the default service whether it takes accounts only once someone opens this dialog.
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    let active = true;
    discoverAccountService(defaultAccountHost()).catch((cause) => {
      const code = getForgeAccountErrorCode(cause);
      // A service that is not public yet refuses the browser, which looks like a failed request.
      if (!active || (code !== "invalid_service" && code !== "request_failed")) return;
      if (services().accounts || !navigator.onLine) setError(messageFor(cause, ""));
      else setClosed(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const element = dialog.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element?.showModal();
    return () => {
      if (element?.open) element.close();
      previous?.focus();
    };
  }, []);

  const switchMode = (next: SignInMode) => {
    setError(undefined);
    setConflict(undefined);
    setPassword("");
    setPending(undefined);
    setMfa(0);
    openSignIn(next);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    const name = displayName.trim();
    if (signup && !name && !pending) return setError("Enter a display name.");
    const form = new FormData(event.currentTarget);
    setError(undefined);
    setBusy(true);
    try {
      const mfaCode = mfa ? String(form.get("mfaCode") ?? "").trim() : "";
      const request = { email, password, ...(mfaCode && { mfaCode }), ...(host.trim() && { host: host.trim() }) };
      let result: SignUpResult | undefined;
      if (pending?.verify) result = await pending.verify(String(form.get("code") ?? "").trim());
      else if (signup) result = await signUp({ ...request, displayName: name });
      else await logIn({ ...request, ...(conflict && { acceptedKeyChange: conflict }) });
      if (result?.verify) {
        setPending(result);
        setBusy(false);
        return;
      }
      if (result?.profileError !== undefined) {
        setPending(undefined);
        setPassword("");
        setProfileFailed(result.profileError);
        setBusy(false);
        return;
      }
    } catch (cause) {
      setBusy(false);
      if (cause instanceof KeyConflict) setConflict(cause);
      const code = getForgeAccountErrorCode(cause);
      if (!signup && (code === "mfa_required" || code === "invalid_mfa")) {
        setMfa((attempt) => attempt + 1);
        if (code === "mfa_required") return;
      }
      setError(messageFor(cause, password));
      return;
    }
    closeSignIn();
  }

  const title = signup ? "Create a Bitsocial account" : "Log in with your Bitsocial account";
  return (
    <dialog
      ref={dialog}
      className="sign-in"
      // getTurnstileToken renders a bot check inside this modal; outside it, the check is inert.
      data-account-dialog=""
      aria-labelledby={id + "-title"}
      // Escape. Not onClose: closing on unmount (and React's development double effect) fires it too.
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) closeSignIn();
      }}
    >
      <div className="dialog-title">
        <h2 id={id + "-title"}>{title}</h2>
        <button className="icon" aria-label="Close" disabled={busy} onClick={() => !busy && closeSignIn()}>
          <X size={20} />
        </button>
      </div>
      {profileFailed ? (
        <div className="sign-in-done">
          <p>
            Your account is ready, but the profile could not be created yet: {profileFailed}. You can
            already post. Open your profile later to try again.
          </p>
          <button className="primary" onClick={closeSignIn}>
            Continue
          </button>
        </div>
      ) : closed ? (
        <div className="sign-in-done">
          <p>
            <strong>Accounts are not open to everyone yet.</strong> {defaultAccountHost()} did not
            accept this browser. Log in will work here once it does.
          </p>
          <p>
            You can do everything else now. This browser already has its own key, so you can create
            repositories, send patches and join discussions without an account.
          </p>
          <div className="actions">
            <button className="primary" onClick={closeSignIn}>
              Continue without an account
            </button>
            <button className="subtle" onClick={() => setClosed(false)}>
              I have access
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          {!pending && (
            <p className="sign-in-lead">
              One account for every Bitsocial app. Use the same email and password on{" "}
              <a href="https://seedit.app" target="_blank" rel="noreferrer">
                Seedit
              </a>{" "}
              and GitCommons to keep your name, key and profile.
            </p>
          )}
          {pending ? (
            <>
              <p role="status">
                Enter the code sent to <bdi>{email}</bdi> to finish creating your account.
              </p>
              <label htmlFor={id + "-code"}>Email verification code</label>
              <input
                id={id + "-code"}
                name="code"
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                pattern="[A-Za-z0-9]{8,64}"
                required
                readOnly={busy}
                autoFocus
              />
            </>
          ) : (
            <>
              <label htmlFor={id + "-email"}>Email</label>
              <input
                id={id + "-email"}
                // Not type="email": it rejects Unicode addresses that BSIP-26 accepts and normalizes.
                type="text"
                inputMode="email"
                name="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                required
                readOnly={busy}
                value={email}
                autoFocus
                onChange={(event) => {
                  setEmail(event.target.value);
                  setMfa(0);
                  setConflict(undefined);
                }}
              />
              {signup && (
                <>
                  <label htmlFor={id + "-name"}>Display name</label>
                  <input
                    id={id + "-name"}
                    name="displayName"
                    autoComplete="nickname"
                    required
                    maxLength={DISPLAY_NAME_MAX_LENGTH}
                    readOnly={busy}
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                  />
                </>
              )}
              <label htmlFor={id + "-password"}>Password</label>
              <input
                id={id + "-password"}
                type="password"
                name="password"
                autoComplete={signup ? "new-password" : "current-password"}
                required
                minLength={PASSWORD_MIN_LENGTH}
                aria-describedby={signup ? id + "-notice" : undefined}
                readOnly={busy}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <details className="sign-in-service">
                <summary>
                  Account service · <bdi>{service || "none"}</bdi>
                </summary>
                <label htmlFor={id + "-host"}>Account service</label>
                <input
                  id={id + "-host"}
                  name="host"
                  inputMode="url"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={defaultAccountHost() || "accounts.example"}
                  value={host}
                  readOnly={busy}
                  onChange={(event) => {
                    setHost(event.target.value);
                    setConflict(undefined);
                  }}
                />
              </details>
              {signup && (
                <p id={id + "-notice"} className="sign-in-notice">
                  The service stores only an encrypted copy of your account key and cannot recover a
                  forgotten password. Use a unique password and keep a private backup of your account
                  key. The service can link your email to your public profile.
                </p>
              )}
            </>
          )}
          {mfa > 0 && (
            <div key={mfa}>
              <label htmlFor={id + "-mfa"}>Authenticator code or single-use recovery code</label>
              <input
                id={id + "-mfa"}
                name="mfaCode"
                autoComplete="one-time-code"
                autoCapitalize="none"
                spellCheck={false}
                required
                readOnly={busy}
                autoFocus
              />
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {(signup || conflict) && (
            <button
              type="button"
              className="link"
              disabled={!ready || busy}
              onClick={() => void downloadAccountKey(conflict?.previousAccountId).catch(() => setError("Download failed."))}
            >
              <KeyRound size={15} /> Download account key
            </button>
          )}
          <button type="submit" className="primary" disabled={!ready} aria-disabled={busy || undefined}>
            {pending ? "Check code" : conflict ? "Continue" : signup ? "Sign up" : "Log in"}
          </button>
          <p role="status" className="sign-in-status">
            {busy ? (signup ? "Creating your account…" : "Logging in…") : !ready ? "Loading…" : ""}
          </p>
          {!pending && (
            <p className="sign-in-switch">
              {signup ? "Already have a Bitsocial account? " : "No Bitsocial account yet? "}
              <button type="button" className="link" disabled={busy} onClick={() => switchMode(signup ? "login" : "signup")}>
                {signup ? "Log in" : "Sign up"}
              </button>
            </p>
          )}
        </form>
      )}
    </dialog>
  );
}

/** The signed-in account's menu, or `signedOut` for a browser without a session. */
export function AccountMenu({ onSignedIn }: { onSignedIn: (signedIn: boolean) => void }) {
  const account = useAccount();
  const menu = useRef<HTMLDetailsElement>(null);
  const known = Boolean(account);
  const signedIn = isSignedInAccount(account);
  useEffect(() => {
    if (known) rememberSession(signedIn);
  }, [known, signedIn]);
  useLayoutEffect(() => {
    onSignedIn(signedIn);
    // Without this, a failure in this menu would leave no way to log in.
    return () => onSignedIn(false);
  }, [signedIn, onSignedIn]);
  if (!signedIn) return null;
  const name: string = account?.author?.displayName?.trim() || account?.author?.shortAddress || "Account";
  const { signedIn: session } = readForgeHosting(account);
  const close = () => menu.current?.removeAttribute("open");
  return (
    <details className="account-menu" ref={menu}>
      <summary className="open" aria-label={"Account menu for " + name}>
        <span className="avatar" aria-hidden="true">
          {[...name][0]?.toUpperCase()}
        </span>
        <span className="account-name">{name}</span>
        <ChevronDown size={15} />
      </summary>
      <div className="account-pop" onClick={close}>
        <p>
          <strong>{name}</strong>
          <small>{session?.email}</small>
        </p>
        <a href={"#/u/" + account.author.address}>
          <UserRound size={16} /> Your profile
        </a>
        <button onClick={() => void downloadAccountKey()}>
          <KeyRound size={16} /> Download account key
        </button>
        <button onClick={() => void logOut()}>
          <LogOut size={16} /> Log out
        </button>
      </div>
    </details>
  );
}
