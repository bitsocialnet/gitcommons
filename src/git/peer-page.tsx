import { BackupKey, RestoreKey } from "./key-page.tsx";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Copy, Download, GitBranch, Radio } from "lucide-react";
import { createRepository } from "./create.ts";
import { getReplica, type Origin } from "./library.ts";
import { importBundle } from "./import.ts";
import { discover, invitePath, pair, parseInvite, type Invite, type Transfer } from "./transfer.ts";
import { gitTraffic } from "../network.ts";
import { isRepo, mirrorHref, replicas } from "../project.ts";
import { checkInvite, verify } from "./identity.ts";
import { seedFile } from "./sync.ts";
import { useSession, setPinned } from "./pins.ts";
import { MAX_BUNDLE } from "./pack.ts";
import { canHost, cloneUrl, hostName, hostRoute, parseHostRoute, publish, readBranch, readHosted, type Hosted } from "./host.ts";
import { useHost } from "./use-host.ts";

function message(e: unknown) {
  return e instanceof Error ? e.message : "Could not complete this transfer.";
}
function size(bytes: number) {
  return bytes < 1024
    ? bytes + " B"
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + " KiB"
      : (bytes / 1048576).toFixed(1) + " MiB";
}
function Code({ title, value }: { title: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="pair-code">
      <label>
        {title}
        <input value={value} readOnly onFocus={(e) => e.target.select()} ref={ref} />
      </label>
      <button
        className="subtle"
        onClick={async () => {
          ref.current?.select();
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
          } catch {
            ref.current?.focus();
          }
        }}
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
function Command({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="command">
      <code>{children}</code>
      <button
        type="button"
        aria-label="Copy command"
        onClick={() =>
          navigator.clipboard.writeText(children).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            },
            () => {},
          )
        }
      >
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </button>
    </div>
  );
}
/** Git hosts refuse browser requests from other sites, so the first copy goes through a terminal. */
function ImportSteps({ repo }: { repo: string }) {
  // The command goes into a shell, so use the typed name only once it is a valid repository name.
  const source = isRepo(repo) ? repo : "owner/project";
  const name = source.split("/")[1];
  return (
    <>
      <p>
        Bring a branch with its full history. Run one command in a terminal, then choose the file it
        creates.
      </p>
      <p>From GitHub</p>
      <Command>
        {`git clone --single-branch https://github.com/${source}.git ./${name} && git -C ./${name} bundle create ../${name}.bundle HEAD "$(git -C ./${name} symbolic-ref HEAD)"`}
      </Command>
      <p>From a checkout you already have</p>
      <Command>{`git bundle create project.bundle HEAD "$(git symbolic-ref HEAD)"`}</Command>
      <p>
        To bring releases too, add <code>--tags</code> to the end.
      </p>
    </>
  );
}
function AddProject({ mode, name }: { mode: string; name: string }) {
  const [repo, setRepo] = useState(name);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function add(data: FormData) {
    setError("");
    const field = (key: string) => String(data.get(key) ?? "").trim();
    const repo = field("repo").toLowerCase();
    try {
      if (mode === "join") {
        location.hash = invitePath(parseInvite(field("invite")));
        return;
      }
      if (!isRepo(repo)) throw new Error("Enter an owner and project name, such as alice/example.");
      const controller = new AbortController();
      active.current = controller;
      setProgress(0);
      const readme = String(data.get("readme") ?? "") || "# " + repo.split("/")[1];
      const bundle =
        mode === "new"
          ? await createRepository(readme.endsWith("\n") ? readme : readme + "\n", field("author"))
          : data.get("bundle");
      if (!(bundle instanceof Blob) || !bundle.size || bundle.size > MAX_BUNDLE)
        throw new Error("Select a Git bundle up to 128 MiB.");
      await importBundle(repo, bundle, setProgress, controller.signal);
      location.hash = mirrorHref(repo);
    } catch (e) {
      setError(message(e));
      setProgress(undefined);
    }
  }
  return (
    <>
      <h1>
        {mode === "new"
          ? "New repository"
          : mode === "join"
            ? "Get from a peer"
            : "Import a repository"}
      </h1>
      {mode === "join" ? (
        <p>
          Paste an invite from someone you trust. You can use a different installation of
          GitCommons.
        </p>
      ) : mode === "new" ? (
        <p>Make the first commit on this device. You decide when to share it.</p>
      ) : (
        <ImportSteps repo={repo.trim()} />
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void add(new FormData(e.currentTarget));
        }}
      >
        {mode === "join" ? (
          <label>
            Peer invite
            <textarea
              name="invite"
              rows={3}
              required
              maxLength={36000}
              placeholder="Paste invite link or #/receive/…"
            />
          </label>
        ) : (
          <>
            <label>
              Repository name
              <input
                name="repo"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="owner/project"
                required
                maxLength={140}
                value={repo}
                onChange={(event) => setRepo(event.target.value)}
              />
            </label>
            {mode === "new" ? (
              <>
                <label>
                  Author name
                  <input
                    name="author"
                    placeholder="Your name or pseudonym"
                    required
                    maxLength={100}
                  />
                </label>
                <label>
                  README.md
                  <textarea
                    name="readme"
                    rows={5}
                    placeholder="Describe your project in Markdown"
                  />
                </label>
              </>
            ) : (
              <label>
                Git bundle
                <input
                  type="file"
                  name="bundle"
                  required
                  accept=".bundle,application/octet-stream"
                />
                <small>
                  Up to 128 MiB, SHA-1 history. Reuse a name to add newer commits to that copy.
                </small>
              </label>
            )}
          </>
        )}
        {progress !== undefined ? (
          <>
            <progress value={progress} />
            <p role="status">Checking Git history · {Math.floor(progress * 100)}%</p>
            <button type="button" onClick={() => active.current?.abort()}>
              Cancel
            </button>
          </>
        ) : (
          <button className="primary">
            {mode === "new"
              ? "Create repository"
              : mode === "join"
                ? "Review invite"
                : "Import bundle"}
          </button>
        )}
      </form>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
function PublishToHost({ repo, host }: { repo: string; host?: string }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Hosted>();
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  if (!host)
    return (
      <p>
        To keep this repository online without your own browser, choose a repository host under
        Settings.
      </p>
    );
  if (!canHost(repo))
    return (
      <p>
        {hostName(host)} cannot serve a name that ends in .git. Create or import the repository
        under another name to publish it there.
      </p>
    );
  async function start(host: string) {
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setDone(undefined);
    try {
      const copy = await getReplica(repo);
      const origin = copy.project.replica!;
      const target = { host, publicKey: origin.publicKey, repo };
      await publish(target, { origin, bundle: copy.bundle }, controller.signal);
      setDone(target);
    } catch (e) {
      if (!controller.signal.aborted) setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <p>
        {hostName(host)} can serve this signed repository when every browser is closed. Anyone will be
        able to read the repository and its peer invite. Publish again after new commits.
      </p>
      <div className="actions">
        <button className="subtle" disabled={busy} onClick={() => start(host)}>
          {busy ? "Publishing…" : "Publish to " + hostName(host)}
        </button>
      </div>
      {done && (
        <>
          <p role="status">Published. {hostName(done.host)} has your latest commit.</p>
          <Code title="Browser link" value={new URL(hostRoute(done), location.href).href} />
          <Code title="Clone with Git" value={"git clone " + cloneUrl(done)} />
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
function TransferPage({ invite, sender, from }: { invite: Invite; sender: boolean; from?: string }) {
  const { repo } = invite;
  const selected = useHost();
  const host = selected.off ? undefined : (from ?? selected.host);
  const session = useSession(repo);
  const [result, setResult] = useState<Origin>();
  const current = result ?? (sender ? replicas.get(repo)?.replica : undefined) ?? invite;
  const { size: bytes, head, digest } = current;
  const [valid, setValid] = useState(false);
  const [reuse, setReuse] = useState(0);
  const [limit, setLimit] = useState(bytes);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [reply, setReply] = useState("");
  const [answer, setAnswer] = useState("");
  const [stats, setStats] = useState({ bytes: 0, peers: 0, current: 0 });
  const [running, setRunning] = useState(false);
  const [saved, setSaved] = useState(false);
  // Where this repository can be downloaded without a peer.
  const source = !sender && !invite.offer && canHost(repo) ? host : undefined;
  const active = useRef<AbortController | null>(null);
  const fromHost = useRef(false);
  const accept = useRef<((code: string) => Promise<void>) | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);
  // Off applies at once, also to a download that has already started.
  useEffect(() => {
    if (selected.off && running && fromHost.current) stop();
  }, [selected.off]);
  useEffect(() => {
    let cancelled = false;
    verify(invite)
      .then(() => {
        if (cancelled) return;
        const saved = replicas.get(repo)?.replica;
        if (!sender && saved) checkInvite(saved, invite);
        setValid(true);
      })
      .catch((e) => {
        if (!cancelled) setError(message(e));
      });
    return () => {
      cancelled = true;
    };
  }, [invite.signature]);
  async function download() {
    try {
      const copy = await getReplica(repo);
      const link = document.createElement("a");
      link.download = repo.replace("/", "-") + ".gcseed";
      link.href = URL.createObjectURL(
        seedFile({ origin: copy.project.replica!, bundle: copy.bundle }),
      );
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (e) {
      setError(message(e));
    }
  }
  function stop() {
    active.current?.abort();
    active.current = null;
    accept.current = undefined;
    setCode("");
    setReply("");
    setAnswer("");
    setStatus("");
    setRunning(false);
    setStats({ bytes: 0, peers: 0, current: 0 });
  }
  async function start(mode: "peers" | "direct" | "host") {
    const direct = mode === "direct";
    stop();
    setError("");
    setRunning(true);
    const controller = new AbortController(),
      signal = controller.signal;
    active.current = controller;
    fromHost.current = mode === "host";
    const fail = (reason: string) => {
      if (!signal.aborted) {
        stop();
        setError(reason);
      }
    };
    async function received(bundle: Blob, origin: Origin, wireBytes: number) {
      setStatus("Verifying Git bundle…");
      try {
        await importBundle(
          repo,
          bundle,
          (n) => setStatus("Verifying Git history · " + Math.floor(n * 100) + "%"),
          signal,
          origin,
          invite,
        );
        if (!signal.aborted) {
          controller.abort();
          setResult(origin);
          setReuse(origin.size - wireBytes);
          setSaved(true);
          setRunning(false);
          setError("");
          setStatus("Verified and saved on this device.");
        }
      } catch (e) {
        // Pairing and hosts have one source. Discovery can still try the next peer.
        if (mode !== "peers") return fail(message(e));
        if (!signal.aborted) {
          setError(message(e));
          setStatus("Looking for another seeder…");
        }
        throw e;
      }
    }
    try {
      setStatus("Preparing connection…");
      const copy = replicas.has(repo) ? await getReplica(repo) : undefined;
      const bundle = sender ? copy?.bundle : undefined;
      const base =
        !sender && copy ? { origin: copy.project.replica!, bundle: copy.bundle } : undefined;
      if (base) checkInvite(base.origin, invite);
      if (mode === "host" && host) {
        const target = { host, publicKey: invite.publicKey, repo };
        setStatus("Checking " + hostName(host) + "…");
        const origin = await readBranch(target, signal);
        if (!origin) throw new Error(hostName(host) + " has no copy of this repository.");
        if (base && base.origin.seq >= origin.seq)
          throw new Error("You already have the latest revision from " + hostName(host) + ".");
        const { bundle, wireBytes } = await readHosted(target, origin, base, signal, (bytes, expected) => {
          setLimit(expected);
          setStats({ bytes, peers: 0, current: bytes });
          setStatus("Downloading from " + hostName(host) + "…");
        });
        return await received(bundle, origin, wireBytes);
      }
      if (mode === "peers" && session)
        throw new Error(
          "Already following this repository. Stop automatic seeding to connect separately.",
        );
      signal.throwIfAborted();
      let previous = 0,
        connections = 0;
      signal.addEventListener(
        "abort",
        () => {
          gitTraffic.peers -= connections;
        },
        { once: true },
      );
      const t: Transfer = {
        signal,
        bundle,
        base,
        invite: sender ? copy!.project.replica! : invite,
        received,
        fail,
        expected: (n) => {
          if (!signal.aborted) setLimit(n);
        },
        status: (s) => {
          if (!signal.aborted) setStatus(s);
        },
        progress: (bytes, peers, current) => {
          if (!signal.aborted) {
            gitTraffic.peers += peers - connections;
            connections = peers;
            gitTraffic[sender ? "served" : "received"] += bytes - previous;
            previous = bytes;
            setStats((s) => ({ bytes, peers, current: current ?? s.current }));
            if (!sender && current) setStatus("Receiving Git data…");
          }
        },
      };
      if (direct) {
        const session = await pair(t);
        if (signal.aborted) return;
        if (session.offer) {
          accept.current = session.answer;
          setCode(new URL(invitePath({ ...t.invite, offer: session.offer }), location.href).href);
          setStatus("Send this one-time invite, then paste the reply below.");
        } else if (session.reply) {
          setReply(session.reply);
          setStatus("Send this reply to the seeder and keep this page open.");
        }
      } else {
        if (sender) setCode(new URL(invitePath(t.invite), location.href).href);
        await discover(t);
      }
    } catch (e) {
      fail(message(e));
    }
  }
  async function connect() {
    try {
      setStatus("Connecting directly…");
      await accept.current?.(answer);
      accept.current = undefined;
      setError("");
    } catch {
      setError("Invalid or expired reply. Check both pairing codes.");
    }
  }
  return (
    <>
      <h1>
        {sender ? "Share with peers" : saved ? "Repository saved" : from ? "Get from a host" : "Get from a peer"}
      </h1>
      <div className="peer-info">
        <strong>
          <GitBranch size={17} /> {repo}
        </strong>
        <p>
          {current.branch} · Revision {current.seq} · <code>{head.slice(0, 12)}</code> ·{" "}
          {size(bytes)}
        </p>
        <p>
          {valid && !current.certificate ? "Signed by" : "Publisher key"}{" "}
          <code>{current.publicKey}</code>
        </p>
        <details>
          <summary>Verify identifiers</summary>
          {current.certificate && (
            <>
              <p>Authorized recovery signer</p>
              <code>{current.certificate.signer}</code>
            </>
          )}
          <p>Git commit</p>
          <code>{head}</code>
          <p>Bundle SHA-256</p>
          <code>{digest}</code>
        </details>
      </div>
      {saved ? (
        <>
          <p role="status">
            {status} Received {size(current.size - reuse)} · Reused {size(reuse)} locally.
          </p>
          <div className="actions">
            <a className="primary" href={mirrorHref(repo)}>
              Open repository
            </a>
            <a className="subtle" href={"#/seed/" + repo}>
              Seed this copy
            </a>
          </div>
        </>
      ) : (
        <>
          <p>
            {sender
              ? "Anyone with an invite can download and reshare the full history."
              : "Compare the publisher key with someone you trust before accepting. This browser will remember it. Anyone can claim a repository name."}
          </p>
          {!running ? (
            <>
              {!sender && replicas.has(repo) && (
                <p>
                  This name is already saved. Only an update that contains your current head on the
                  same branch can replace it.
                </p>
              )}
              {source && (
                <p>
                  {hostName(source)} can send the repository now. It sees your network address. This
                  browser checks the publisher’s signature and every Git object.
                </p>
              )}
              {!invite.offer && (
                <p>
                  Automatic discovery uses public trackers and STUN. Git data travels directly over
                  WebRTC. Peers see your network address.
                </p>
              )}
              {(sender || invite.offer) && (
                <p>Pair directly with two codes and no tracker, ideally on the same network.</p>
              )}
              {valid && (
                <div className="actions">
                  {source && (
                    <button className="primary" onClick={() => start("host")}>
                      <Download size={16} /> Get from {hostName(source)}
                    </button>
                  )}
                  {!invite.offer && !session && (
                    <button
                      className={source ? "subtle" : "primary"}
                      onClick={() => start("peers")}
                    >
                      <Radio size={16} />
                      {sender ? "Start seeding" : "Connect to peers"}
                    </button>
                  )}
                  {(sender || invite.offer) && (
                    <button className={sender ? "subtle" : "primary"} onClick={() => start("direct")}>
                      {sender ? "Pair directly" : "Create reply"}
                    </button>
                  )}
                </div>
              )}
              {valid && sender && (
                <>
                  <div className="seed-options">
                    <h2>Keep a copy online</h2>
                    <p>
                      Follow signed updates while GitCommons is open and resume automatically next
                      time.
                    </p>
                    {replicas.get(repo)?.replica?.publisher && (
                      <p>
                        <a href={"#/backup/" + repo}>Back up signing key</a> before clearing site
                        data or moving to another device.
                      </p>
                    )}
                    <div className="actions">
                      <button
                        className="subtle"
                        onClick={() => setPinned(repo, !session).catch((e) => setError(message(e)))}
                      >
                        {session ? "Stop automatic seeding" : "Keep seeding & syncing"}
                      </button>
                      {!session && (
                        <a className="subtle" href={invitePath(current)}>
                          Check for updates
                        </a>
                      )}
                    </div>
                    {session && (
                      <>
                        <p role="status">
                          {session.status} · {session.peers} connected
                        </p>
                        <Code
                          title="Peer invite"
                          value={new URL(invitePath(current), location.href).href}
                        />
                      </>
                    )}
                    {replicas.get(repo)?.replica?.publisher && !selected.off && (
                      <PublishToHost repo={repo} host={host} />
                    )}
                    <details>
                      <summary>Seed with the browser closed</summary>
                      <p>
                        The file contains the invite secret and Git history. Keep it private. Run
                        this command in a GitCommons checkout on a machine you can leave online.
                      </p>
                      <button className="subtle" onClick={download}>
                        Download seeder file
                      </button>
                      <pre>
                        yarn seed --store ~/gc/{repo} ~/Downloads/{repo.replace("/", "-")}.gcseed
                      </pre>
                      <p>
                        Add <code>--patches</code> to store and relay patches and decisions while
                        browsers are closed. Use <code>--direct</code> for Git pairing without trackers.
                        Restart with the same store and omit the file.
                      </p>
                    </details>
                    {replicas.get(repo)?.replica?.publisher && (
                      <p>
                        To receive contributions, open <a href={mirrorHref(repo, "patches")}>Patches</a>{" "}
                        and choose <strong>Connect inbox</strong>. Branch seeding and patch sync are separate.
                      </p>
                    )}
                  </div>
                </>
              )}
              {session && !sender && !invite.offer && (
                <a href={"#/seed/" + repo}>Already syncing · View seeding status</a>
              )}
            </>
          ) : (
            <>
              <p role="status">{status}</p>
              {code && <Code title="Peer invite" value={code} />}
              {reply && <Code title="Pairing reply" value={reply} />}
              {accept.current && (
                <div className="pair-code">
                  <label>
                    Pairing reply
                    <input
                      placeholder="Paste reply from recipient"
                      value={answer}
                      onChange={(e) => setAnswer(e.target.value)}
                    />
                  </label>
                  <button className="primary" disabled={!answer.trim()} onClick={connect}>
                    Connect
                  </button>
                </div>
              )}
              {!sender && <progress value={stats.current} max={limit || 1} />}
              <small>
                {stats.peers} connected · {size(stats.bytes)} {sender ? "served" : "received"}
              </small>
              <button className="subtle" onClick={stop}>
                {sender ? "Stop seeding" : "Cancel transfer"}
              </button>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
// A host link names a host and a publisher. The host supplies the signed
// revision, and only that publisher's signature makes it an invite.
function HostPage({ hash }: { hash: string }) {
  const { off } = useHost();
  const [invite, setInvite] = useState<Origin>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  let target: Hosted | undefined;
  let invalid = "";
  try {
    target = parseHostRoute(hash);
  } catch (e) {
    invalid = message(e);
  }
  const { host, publicKey, repo } = target ?? {};
  useEffect(() => {
    setInvite(undefined);
    setError("");
    if (off || !host || !publicKey || !repo) return;
    const controller = new AbortController();
    readBranch({ host, publicKey, repo }, controller.signal)
      .then((origin) => {
        if (controller.signal.aborted) return;
        if (origin) setInvite(origin);
        else setError(hostName(host) + " has no copy of " + repo + " from this publisher.");
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(message(e));
      });
    return () => controller.abort();
  }, [host, publicKey, repo, off, attempt]);
  if (invite && !off) return <TransferPage key={invite.signature} invite={invite} sender={false} from={host} />;
  return (
    <>
      <h1>Get from a host</h1>
      {target && (
        <div className="peer-info">
          <strong>
            <GitBranch size={17} /> {target.repo}
          </strong>
          <p>{hostName(target.host)}</p>
          <p>
            Publisher key <code>{target.publicKey}</code>
          </p>
        </div>
      )}
      {invalid ? (
        <p role="alert">{invalid}</p>
      ) : off ? (
        <p>Repository hosts are off. Turn them on under Settings to open this link.</p>
      ) : error ? (
        <>
          <p role="alert">{error}</p>
          <button className="subtle" onClick={() => setAttempt(attempt + 1)}>
            Try again
          </button>
        </>
      ) : (
        <p role="status">Reading the signed revision…</p>
      )}
    </>
  );
}
function Upgrade({ repo }: { repo: string }) {
  const [error, setError] = useState("");
  async function upgrade() {
    try {
      await importBundle(
        repo,
        (await getReplica(repo)).bundle,
        () => {},
        new AbortController().signal,
      );
      location.reload();
    } catch (e) {
      setError(message(e));
    }
  }
  return (
    <>
      <h1>Sign your saved branch</h1>
      <p>
        This copy predates signed invites. Create an independent publisher key on this device. Peers
        will need a new invite.
      </p>
      <button className="primary" onClick={upgrade}>
        Create identity
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
export default function PeerPage({ hash }: { hash: string }) {
  const [, mode, ...parts] = hash.split("/");
  const sender = mode === "seed";
  const repo = parts.join("/");
  let invite: Origin | undefined;
  let error = "";
  try {
    if (sender || mode === "backup") invite = replicas.get(repo)?.replica;
    if (mode === "receive") invite = parseInvite(hash);
  } catch (e) {
    error = message(e);
  }
  useEffect(() => {
    document.title =
      (mode === "backup"
        ? "Back up signing key"
        : mode === "recover"
          ? "Restore signing key"
          : mode === "import"
            ? "Import a repository"
            : mode === "new"
              ? "New repository"
              : "Peer replication") + " · GitCommons";
  }, []);
  return (
    <main className="peer-page">
      <a className="back" href={(sender || mode === "backup") && invite ? mirrorHref(repo) : "#/"}>
        <ArrowLeft size={16} />
        {(sender || mode === "backup") && invite ? repo : "GitCommons"}
      </a>
      {mode === "backup" ? (
        <BackupKey repo={repo} />
      ) : mode === "recover" ? (
        <RestoreKey />
      ) : mode === "host" ? (
        <HostPage hash={hash} />
      ) : invite ? (
        sender && !invite.signature ? (
          <Upgrade repo={repo} />
        ) : (
          <TransferPage invite={invite} sender={sender} />
        )
      ) : sender || mode === "receive" ? (
        <p role="alert">{error || "Open a saved repository to share it."}</p>
      ) : (
        <AddProject key={hash} mode={mode} name={isRepo(repo) ? repo : ""} />
      )}
    </main>
  );
}
