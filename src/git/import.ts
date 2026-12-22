import type { Owner } from "./identity.ts";
import { remember, snapshotKey, type Origin } from "./library.ts";
import type { Mirror } from "../types.ts";
import type { Submission, Target } from "../inbox/messages.ts";
import { isRepo, mirrors, replicas, savedSnapshots } from "../project.ts";
export function importBundle(
  repo: string,
  bundle: Blob,
  progress: (n: number) => void,
  signal: AbortSignal,
  invite?: Origin,
  anchor?: Origin,
  recovery?: Owner,
  // Create a new repository only. Never update one saved under this name.
  create?: boolean,
): Promise<Mirror> {
  if (!isRepo(repo) || mirrors.includes(repo))
    return Promise.reject(new Error("Choose an owner/repo name outside the bundled examples."));
  return runImport({ repo, bundle, invite, anchor, recovery, create }, progress, signal);
}

export function keepSnapshot(
  snapshot: Origin,
  bundle: Blob,
  progress: (n: number) => void,
  signal: AbortSignal,
) {
  return runImport({ repo: snapshot.repo, snapshot, bundle }, progress, signal);
}

export type Acceptance = {
  target: Target;
  patch: Submission;
  expected: string;
  committer: string;
  note: string;
};
export function acceptPatch(
  repo: string,
  review: Acceptance,
  progress: (n: number) => void,
  signal: AbortSignal,
) {
  return runImport({ repo, review }, progress, signal);
}
function runImport(
  input: {
    repo: string;
    bundle?: Blob;
    review?: Acceptance;
    invite?: Origin;
    anchor?: Origin;
    recovery?: Owner;
    create?: boolean;
    snapshot?: Origin;
  },
  progress: (n: number) => void,
  signal: AbortSignal,
): Promise<Mirror> {
  const { repo, snapshot } = input;
  const storageKey = snapshot ? snapshotKey(repo) : repo;
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const timer = setTimeout(() => stop("Git verification timed out."), 180000);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
    }
    function fail(message: string) {
      finish();
      reject(new Error(message));
    }
    // The worker commits before it reports. If it is stopped after the commit,
    // reload the library so this tab still sees the saved revision.
    function stop(message: string) {
      const signature = () =>
        snapshot
          ? savedSnapshots.get(repo)?.snapshot?.origin.signature
          : replicas.get(repo)?.replica?.signature;
      const before = signature();
      fail(message);
      void remember()
        .then(() => {
          if (signature() !== before)
            window.dispatchEvent(new CustomEvent("gitcommons-saved", { detail: storageKey }));
        })
        .catch(() => {});
    }
    function cancel() {
      stop("Import cancelled.");
    }
    signal.addEventListener("abort", cancel);
    worker.onerror = (event) => fail(event.message || "Could not start Git verification.");
    worker.onmessage = ({ data }) => {
      if (data.error) fail(data.error);
      else if (data.project) {
        finish();
        // A no-op import saved nothing. Keep any newer metadata already loaded.
        if (!data.unchanged) {
          (snapshot ? savedSnapshots : replicas).set(repo, data.project);
          window.dispatchEvent(new CustomEvent("gitcommons-saved", { detail: storageKey }));
        }
        resolve(data.project);
      } else progress(data.progress);
    };
    worker.postMessage(input);
  });
}
