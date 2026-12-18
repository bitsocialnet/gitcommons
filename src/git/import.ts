import type { Owner } from "./identity.ts";
import { remember, type Origin } from "./library.ts";
import type { Mirror } from "../types.ts";
import { isRepo, mirrors, replicas } from "../project.ts";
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
      const before = replicas.get(repo)?.replica?.signature;
      fail(message);
      void remember()
        .then(() => {
          if (replicas.get(repo)?.replica?.signature !== before)
            window.dispatchEvent(new CustomEvent("gitcommons-saved", { detail: repo }));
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
          replicas.set(repo, data.project);
          window.dispatchEvent(new CustomEvent("gitcommons-saved", { detail: repo }));
        }
        resolve(data.project);
      } else progress(data.progress);
    };
    worker.postMessage({ repo, bundle, invite, anchor, recovery, create });
  });
}
