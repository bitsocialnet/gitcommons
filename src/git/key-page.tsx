import { useEffect, useRef, useState, type FormEvent } from "react";
import { Download, KeyRound } from "lucide-react";
import { mirrorHref, replicas } from "../project.ts";
import { createBackup, openBackup, MIN_PASSWORD, type Recovery } from "./backup.ts";
import { compatible, type Origin } from "./identity.ts";
import { importBundle } from "./import.ts";
import { state, hasVault } from "./library.ts";

function message(e: unknown) {
  return e instanceof Error ? e.message : "Unable to process the backup.";
}
function Summary({ origin }: { origin: Origin }) {
  return (
    <div className="peer-info">
      <strong>
        <KeyRound size={17} />
        {origin.repo}
      </strong>
      <p>
        {origin.branch} · Revision {origin.seq} · <code>{origin.head.slice(0, 12)}</code>
      </p>
      <p>
        Publisher key <code>{origin.publicKey}</code>
      </p>
    </div>
  );
}
function Password({ confirm = false, restore = false }: { confirm?: boolean; restore?: boolean }) {
  return (
    <label>
      {confirm ? "Confirm passphrase" : "Backup passphrase"}
      <input
        type="password"
        name={confirm ? "confirm" : "password"}
        required
        minLength={MIN_PASSWORD}
        maxLength={1024}
        autoComplete={restore ? "current-password" : "new-password"}
        placeholder={restore ? "Enter your passphrase" : "At least 12 characters"}
      />
    </label>
  );
}

export function BackupKey({ repo }: { repo: string }) {
  const origin = replicas.get(repo)?.replica;
  const [legacy, setLegacy] = useState<boolean>();
  // A failed lookup leaves legacy unknown, unlike a lookup that found no vault.
  const [lookupError, setLookupError] = useState("");
  const [lookup, setLookup] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    hasVault(repo)
      .then((available) => setLegacy(!available))
      .catch((e) => setLookupError(message(e)));
    return () => {
      active.current = false;
    };
  }, [repo, lookup]);
  if (!origin?.publisher) return <p role="alert">Only a publisher can back up this signing key.</p>;
  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    setDone(false);
    if (data.get("password") !== data.get("confirm")) {
      setError("Passphrases do not match.");
      return;
    }
    setBusy(true);
    try {
      const { copy, owner, vault } = await state(repo);
      const latest = copy?.project.replica;
      if (!copy || !owner || !latest?.publisher)
        throw new Error("Signing key unavailable on this device.");
      if (latest.signature !== origin?.signature)
        throw new Error("The saved revision changed. Reload and retry.");
      const backup = await createBackup(
        { origin: latest, bundle: copy.bundle },
        owner,
        vault,
        String(data.get("password")),
      );
      if (!active.current) return;
      const link = document.createElement("a");
      link.download = repo.replace("/", "-") + "-v" + latest.seq + ".gckey";
      link.href = URL.createObjectURL(backup);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      setDone(true);
    } catch (e) {
      setError(message(e));
    } finally {
      form.reset();
      setBusy(false);
    }
  }
  return (
    <>
      <h1>Back up signing key</h1>
      <Summary origin={origin} />
      <p>
        This encrypted file includes publishing access and the full branch at this revision. It
        stays on your device.
      </p>
      {legacy && (
        <p>
          This browser holds an older, non-exportable key. It will authorize a recovery key for this
          repository. Your publisher identity stays the same. Peers need a version that supports
          recovery.
        </p>
      )}
      {done ? (
        <>
          <p role="status">
            Backup created. Check your downloads for the .gckey file and keep the passphrase
            separately. Anyone with both can publish updates.
          </p>
          <div className="actions">
            <a className="primary" href={mirrorHref(repo)}>
              Open repository
            </a>
            <a className="subtle" href="#/recover">
              Check backup
            </a>
          </div>
        </>
      ) : (
        <>
          <p>
            Choose a long, unique passphrase. There is no password reset. Keep the file private and
            store your passphrase separately.
          </p>
          <form onSubmit={download}>
            <Password />
            <Password confirm />
            <button className="primary" disabled={busy || legacy === undefined}>
              <Download size={16} />
              {busy ? "Encrypting…" : "Download encrypted backup"}
            </button>
          </form>
        </>
      )}
      {lookupError && (
        <>
          <p role="alert">{lookupError}</p>
          <div className="actions">
            <button
              className="subtle"
              onClick={() => {
                setLookupError("");
                setLookup((n) => n + 1);
              }}
            >
              Retry
            </button>
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function RestoreKey() {
  const [backup, setBackup] = useState<Recovery>();
  const [result, setResult] = useState<Origin>();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setStatus("Decrypting backup…");
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      const file = data.get("file");
      if (!(file instanceof File)) throw new Error("Choose a backup file.");
      const recovery = await openBackup(file, String(data.get("password")));
      const { origin } = recovery;
      const saved = replicas.get(origin.repo)?.replica;
      if (saved) {
        if (saved.seq > origin.seq) compatible(origin, saved);
        else compatible(saved, origin);
      }
      setBackup(recovery);
    } catch (e) {
      setError(message(e));
    } finally {
      (form.elements.namedItem("password") as HTMLInputElement).value = "";
      setStatus("");
    }
  }
  async function restore({ owner, origin, bundle }: Recovery) {
    const ctrl = new AbortController();
    controller.current = ctrl;
    setError("");
    setStatus("Checking Git history…");
    try {
      const project = await importBundle(
        origin.repo,
        bundle,
        (n) => setStatus("Checking Git history · " + Math.floor(n * 100) + "%"),
        ctrl.signal,
        origin,
        undefined,
        owner,
      );
      setResult(project.replica);
      setBackup(undefined);
    } catch (e) {
      setError(message(e));
    } finally {
      setStatus("");
    }
  }
  if (result)
    return (
      <>
        <h1>Signing key restored</h1>
        <Summary origin={result} />
        <p role="status">
          Publishing access is saved in this browser. Check for newer signed revisions before making
          a commit. Use one publishing device at a time to avoid conflicts.
        </p>
        <div className="actions">
          <a className="primary" href={mirrorHref(result.repo)}>
            Open repository
          </a>
          <a className="subtle" href={"#/seed/" + result.repo}>
            Sync with peers
          </a>
        </div>
      </>
    );
  const saved = backup && replicas.get(backup.origin.repo)?.replica;
  return (
    <>
      <h1>Restore signing key</h1>
      {backup ? (
        <>
          <Summary origin={backup.origin} />
          {saved?.publisher ? (
            <p role="status">
              The backup opens with this passphrase and matches your publisher key. This browser
              already has publishing access. Nothing changed.
            </p>
          ) : (
            <>
              <p>
                Check the publisher key before restoring. This will install the signing key and
                verify the Git history on this device.
              </p>
              {saved && saved.seq > backup.origin.seq && (
                <p>
                  Your newer local revision {saved.seq} will be kept if it contains this history.
                </p>
              )}
              <p>
                Another device may have newer commits. Sync before publishing to avoid conflicting
                revisions.
              </p>
            </>
          )}
          <div className="actions">
            {!saved?.publisher && (
              <button className="primary" disabled={!!status} onClick={() => restore(backup)}>
                Restore on this device
              </button>
            )}
            <button
              className="subtle"
              disabled={!!status}
              onClick={() => {
                setBackup(undefined);
                setError("");
              }}
            >
              Choose another file
            </button>
          </div>
        </>
      ) : (
        <>
          <p>
            Open your encrypted .gckey file to check the publisher and revision. Everything stays in
            this browser. Git bundles and seeder files contain no signing key.
          </p>
          <form onSubmit={review}>
            <label>
              Signing backup
              <input type="file" name="file" required accept=".gckey,application/octet-stream" />
            </label>
            <Password restore />
            <button className="primary" disabled={!!status}>
              Review backup
            </button>
          </form>
        </>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
