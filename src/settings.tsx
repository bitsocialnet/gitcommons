import React, { useEffect, useRef, useState } from "react";
import { Moon, Sun, Settings2, X } from "lucide-react";
import { later } from "./later.tsx";
import { parseTrackers, publicHost, saveServices, services } from "./services.ts";
import { accountsAvailable } from "./accounts/entry.tsx";
import { DEFAULT_ACCOUNT_SERVICE } from "@bitsocial/account-client";
import { currentSeed, SEEDS } from "./radicle/api.ts";
import { hostOrigin } from "./git/host.ts";
import { defaultHost } from "./git/use-host.ts";
const Stats = later(() => import("./stats.tsx").then((m) => m.default), "Peer-to-peer statistics");
export function Theme() {
  const [dark, setDark] = useState(document.documentElement.dataset.theme === "dark");
  function toggle() {
    const choice = dark ? "light" : "dark";
    setDark(!dark);
    document.documentElement.dataset.theme = choice;
    try {
      localStorage.setItem("gitcommons.theme", choice);
    } catch {
      /* Session only. */
    }
  }
  const label = dark ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button className="icon" onClick={toggle} title={label} aria-label={label}>
      {dark ? <Sun size={19} /> : <Moon size={18} />}
    </button>
  );
}
function useOfflineStatus() {
  const [offline, setOffline] = useState(!navigator.onLine);
  const [status, setStatus] = useState(
    import.meta.env.PROD ? "Saving app for offline access…" : "Development preview",
  );
  useEffect(() => {
    let active = true;
    function connectivity() {
      setOffline(!navigator.onLine);
    }
    window.addEventListener("online", connectivity);
    window.addEventListener("offline", connectivity);
    if (import.meta.env.PROD) {
      const fail = () => {
        if (active) setStatus("Offline cache unavailable");
      };
      if ("serviceWorker" in navigator)
        navigator.serviceWorker
          .register("./sw.js")
          .then((reg) => {
            const installing = reg.installing;
            installing?.addEventListener("statechange", () => {
              if (installing.state === "redundant" && !reg.active) fail();
            });
            return navigator.serviceWorker.ready;
          })
          .then(() => {
            if (active) setStatus("App cached for offline use");
          })
          .catch(fail);
      else fail();
    }
    return () => {
      active = false;
      window.removeEventListener("online", connectivity);
      window.removeEventListener("offline", connectivity);
    };
  }, []);
  return { offline, status };
}
/** The services anyone can replace, with what each one learns. Nothing here is required. */
function Providers() {
  const [saved, setSaved] = useState(services);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const custom = Object.keys(saved).length > 0;
  const form = useRef<HTMLFormElement>(null);
  // Show what was saved, tidied up, without rebuilding the form and losing keyboard focus.
  useEffect(() => form.current?.reset(), [saved]);
  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    setStatus("");
    setError("");
    try {
      const host = (name: string) => {
        const value = field(name);
        const parsed = publicHost(value);
        if (value && !parsed) throw new Error("“" + value + "” is not a public host name.");
        return parsed;
      };
      const seed = host("seed");
      const repositories = field("host");
      setSaved(
        saveServices({
          ...(seed && { seed: currentSeed(seed) }),
          ...(!data.has("fallback") && { onlySeed: true }),
          trackers: parseTrackers(field("trackers")),
          ...(repositories && { host: hostOrigin(repositories) }),
          ...(!data.has("hosts") && { noHost: true }),
          accounts: host("accounts"),
        }),
      );
      setStatus("Saved. Reload the page to move open transfers to new trackers.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save these services.");
    }
  }
  return (
    <form ref={form} className="providers" onSubmit={save}>
      <h3>Services</h3>
      <p>
        Nobody runs GitCommons for you. These defaults work without setup, and you can point each
        one somewhere else.
      </p>
      <label htmlFor="service-seed">Radicle seed</label>
      <input
        id="service-seed"
        name="seed"
        list="known-seeds"
        defaultValue={saved.seed}
        placeholder={SEEDS[0]}
        autoCapitalize="off"
        spellCheck={false}
        aria-describedby="service-seed-note"
      />
      <datalist id="known-seeds">
        {SEEDS.map((seed) => (
          <option key={seed} value={seed} />
        ))}
      </datalist>
      <small id="service-seed-note">
        Sees your network address and the Radicle repositories you open or star.
      </small>
      <label className="check">
        <input type="checkbox" name="fallback" defaultChecked={!saved.onlySeed} />
        Ask the public seeds when mine has no answer
      </label>
      <label htmlFor="service-trackers">Peer trackers</label>
      <textarea
        id="service-trackers"
        name="trackers"
        rows={2}
        defaultValue={saved.trackers?.join("\n")}
        placeholder="Public trackers. Or one wss:// address per line"
        autoCapitalize="off"
        spellCheck={false}
        aria-describedby="service-trackers-note"
      />
      <small id="service-trackers-note">
        Introduce browsers that share a repository. They see your network address, never your files.
        Both peers need one tracker in common. Public Google and Cloudflare STUN servers help them
        connect and see the address too.
      </small>
      <label htmlFor="service-host">Repository host</label>
      <input
        id="service-host"
        name="host"
        inputMode="url"
        defaultValue={saved.host}
        placeholder={defaultHost() ?? "No default yet. Or https://git.example.org"}
        autoCapitalize="off"
        spellCheck={false}
        aria-describedby="service-host-note"
      />
      <small id="service-host-note">
        Keeps repositories online when browsers are closed. Sees your network address and the
        repositories you open from it or publish to it, never a signing key.
      </small>
      <label className="check">
        <input type="checkbox" name="hosts" defaultChecked={!saved.noHost} />
        Use repository hosts, including ones named in links
      </label>
      {accountsAvailable() && (
        <>
          <label htmlFor="service-accounts">Account service</label>
          <input
            id="service-accounts"
            name="accounts"
            defaultValue={saved.accounts}
            placeholder={new URL(DEFAULT_ACCOUNT_SERVICE).host}
            autoCapitalize="off"
            spellCheck={false}
            aria-describedby="service-accounts-note"
          />
          <small id="service-accounts-note">
            Used only if you log in. Sees your email and keeps an encrypted copy of your key.
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button className="primary">Save services</button>
        {custom && (
          <button
            type="button"
            className="subtle"
            onClick={() => {
              try {
                setSaved(saveServices({}));
                setError("");
                setStatus("Back to the defaults.");
                // This button is about to disappear.
                form.current?.querySelector<HTMLButtonElement>("button.primary")?.focus();
              } catch {
                setError("Could not save these services.");
              }
            }}
          >
            Use defaults
          </button>
        )}
        <small role="status">{status}</small>
      </div>
    </form>
  );
}

export function Settings() {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState(false);
  const { offline, status } = useOfflineStatus();
  return (
    <>
      {offline && <small className="offline-label">Offline</small>}
      <button
        className="icon"
        title="Settings"
        aria-label="Settings"
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        <Settings2 size={20} />
      </button>
      <dialog
        ref={ref}
        aria-labelledby="preferences-title"
        className="settings"
        onClose={() => {
          setOpen(false);
          setStats(false);
        }}
      >
        <div className="dialog-title">
          <h2 id="preferences-title">Settings</h2>
          <button aria-label="Close settings" className="icon" onClick={() => ref.current?.close()}>
            <X size={20} />
          </button>
        </div>
        <section className="offline-info">
          <h3>
            {offline ? "Offline" : "Online"} · {status}
          </h3>
          <p>
            Before clearing site data, back up each signing key. A Git bundle saves the history
            only. Peer transfers need a reachable seeder. Live discussions need a connection.
          </p>
        </section>
        {open && <Providers />}
        {open && (
          <details
            className="stats-toggle"
            onToggle={(event) => event.currentTarget.open && setStats(true)}
          >
            {/* Reading these starts the Bitsocial client, so wait until someone asks. */}
            <summary>Peer-to-peer statistics</summary>
            {stats && <Stats loading={<p role="status">Loading P2P stats…</p>} />}
          </details>
        )}
      </dialog>
    </>
  );
}
