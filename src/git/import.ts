import type { Owner } from "./identity.ts";
import type { Origin } from "./library.ts";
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
): Promise<Mirror> {
  if (!isRepo(repo) || mirrors.includes(repo))
    return Promise.reject(new Error("Choose an owner/repo name outside the bundled examples."));
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const timer = setTimeout(() => fail("Git verification timed out."), 180000);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
    }
    function fail(message: string) {
      finish();
      reject(new Error(message));
    }
    function cancel() {
      fail("Import cancelled.");
    }
    signal.addEventListener("abort", cancel);
    worker.onerror = (event) => fail(event.message || "Could not start Git verification.");
    worker.onmessage = ({ data }) => {
      if (data.error) fail(data.error);
      else if (data.project) {
        finish();
        replicas.set(repo, data.project);
        window.dispatchEvent(new CustomEvent("gitcommons-saved", { detail: repo }));
        resolve(data.project);
      } else progress(data.progress);
    };
    worker.postMessage({ repo, bundle, invite, anchor, recovery });
  });
}
