import React, { lazy, Suspense, useEffect, useState } from "react";
import { Moon, Sun, Settings2, X } from "lucide-react";
const Stats = lazy(() => import("./stats.tsx"));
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
export function Settings() {
  const ref = React.useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const { offline, status } = useOfflineStatus();
  return (
    <>
      {offline && <small className="offline-label">Offline</small>}
      <button
        className="icon"
        title="Advanced settings"
        aria-label="Advanced settings"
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
        onClose={() => setOpen(false)}
      >
        <div className="dialog-title">
          <h2 id="preferences-title">Advanced settings</h2>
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
        {open && (
          <Suspense fallback={<p role="status">Loading P2P stats…</p>}>
            <Stats />
          </Suspense>
        )}
      </dialog>
    </>
  );
}
