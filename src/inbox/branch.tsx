import { useEffect, useRef, useState } from "react";
import { GitFork } from "lucide-react";
import { digest } from "../git/identity.ts";
import { getReplica, snapshotKey } from "../git/library.ts";
import { readBundle } from "../git/public.ts";
import { hasProject, isRepo, mirrorHref, publicProject, savedSnapshots } from "../project.ts";
import { changed, useInbox } from "./client.ts";
import type { Target } from "./messages.ts";
import { configure } from "./storage.ts";
import { destination } from "./target.ts";

export function ReviewBranch({ target }: { target: Target }) {
  const { fork } = useInbox(target.repo);
  const branch = destination(target, fork);
  const [name, setName] = useState("review/" + target.repo.split("/")[1]);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState<number>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  if (target.origin) return null;
  const snapshot = publicProject(target.repo)!;
  if (target.maintainer)
    return (
      <p className="inbox-tip">
        {branch ? (
          <>
            Reviewing into <a href={mirrorHref(branch.repo)}>{branch.repo}</a>
          </>
        ) : (
          <>
            Reviews signed by maintainer{" "}
            <code title={target.maintainer}>{target.maintainer.slice(0, 12)}</code>
          </>
        )}{" "}
        · Acceptance updates the GitCommons branch only.
      </p>
    );
  async function create() {
    const ctrl = new AbortController();
    active.current = ctrl;
    setError("");
    setProgress(0);
    try {
      const repo = name.trim().toLowerCase();
      if (!isRepo(repo) || hasProject(repo))
        throw new Error("Choose an unused owner/repository name.");
      const { importBundle } = await import("../git/import.ts");
      const bundle = savedSnapshots.has(target.repo)
        ? (await getReplica(snapshotKey(target.repo))).bundle
        : await readBundle(snapshot, ctrl.signal, (n) => setProgress(n * 0.35));
      if ((await digest(await bundle.arrayBuffer())) !== snapshot.digest)
        throw new Error("The download does not match the published Git bundle.");
      await importBundle(
        repo,
        bundle,
        (n) => setProgress(0.35 + 0.65 * n),
        ctrl.signal,
        undefined,
        undefined,
        undefined,
        true,
      );
      await configure(target.id, { fork: repo });
      await changed(target);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create your review branch.");
    } finally {
      setProgress(undefined);
    }
  }
  return (
    <details className="inbox-branch">
      <summary>
        {branch
          ? "Your review fork · " + branch.repo
          : "No designated maintainer · Set up a review fork"}
      </summary>
      {branch ? (
        <>
          <p>
            Applying a patch to <a href={mirrorHref(branch.repo)}>{branch.repo}</a> shares a signed
            reply. The patch stays open on the public mirror.
          </p>
          <p>
            To designate this fork for official reviews, the site operator can build GitCommons with
            this public key in <code>GITCOMMONS_MAINTAINERS</code>.
          </p>
          <code className="review-key">{JSON.stringify({ [target.repo]: branch.publicKey })}</code>
          <a href={"#/backup/" + branch.repo}>Back up your publisher key</a>
        </>
      ) : (
        <>
          <p>
            Anyone can review patches on this mirror. Create a signed fork here to apply them
            without changing the original project. Only a maintainer designated by this site can
            close a patch.
          </p>
          <form
            className="actions"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            <label>
              Review fork name
              <input
                required
                maxLength={140}
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={progress !== undefined}
              />
            </label>
            {progress === undefined ? (
              <button className="subtle">
                <GitFork size={16} />
                Create review fork
              </button>
            ) : (
              <>
                <progress aria-label="Creating fork" value={progress} />
                <button type="button" onClick={() => active.current?.abort()}>
                  Cancel
                </button>
              </>
            )}
          </form>
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </details>
  );
}
