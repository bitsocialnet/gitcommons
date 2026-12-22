import { createRepository } from "../src/git/create.ts";
import { importBundle } from "../src/git/import.ts";
import { getReplica, remember } from "../src/git/library.ts";
import { readSeed, seedFile } from "../src/git/sync.ts";
import { connect } from "../src/inbox/client.ts";
import { forProject } from "../src/inbox/target.ts";
import { mirrorHref, replicas } from "../src/project.ts";
import { config } from "zod/v4/core";

// The demo's content policy disallows the optional JIT feature probe.
config({ jitless: true });
const banner = document.getElementById("guide");
banner.style.cssText =
  "display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:8px 20px;padding:11px 18px;background:#17382c;color:#fff;font:500 14px/1.45 system-ui";
function link(label, url) {
  const a = document.createElement("a");
  a.textContent = label;
  a.href = url;
  a.style.cssText = "font-weight:600;color:#bdebd4;text-decoration:underline";
  banner.append(a);
  return a;
}
async function start() {
  const RTC = window.RTCPeerConnection;
  if (!RTC) throw new Error("Use a browser with WebRTC enabled.");
  window.RTCPeerConnection = class extends RTC {
    constructor(config) {
      super({ ...config, iceServers: [] });
    }
  };
  const { repo, role, peer } = await (await fetch("/role.json")).json();
  if (!peer || !peer.startsWith("http://127.0.0.1:"))
    throw new Error("Open the link from the local demo command.");
  const owner = role === "maintainer";
  const ctrl = new AbortController();
  await remember();
  const fresh = !replicas.has(repo);
  if (owner) {
    if (fresh) {
      const bundle = await createRepository(
        "# Grove\n\nA field guide to trees in the neighborhood.\n\n## Contributing\n\nHelp us document the trees on your street.\n",
        "Alex",
      );
      await importBundle(
        repo,
        bundle,
        () => {},
        ctrl.signal,
        undefined,
        undefined,
        undefined,
        true,
      );
      await connect(forProject(repo), true);
    }
    banner.textContent =
      "Local demo · Maintainer. Open the other tab, submit an edit there, then return here to review it.";
    const open = link("Open contributor tab ↗", peer);
    open.target = "contributor";
    // Send only this session’s read-only seed. Neither the demo server nor
    // the other tab has access to the publisher's signing key.
    window.addEventListener("message", async (event) => {
      if (event.origin !== peer || event.data !== repo || !event.source) return;
      const copy = await getReplica(repo);
      event.source.postMessage(
        seedFile({ origin: copy.project.replica, bundle: copy.bundle }),
        peer,
      );
    });
  } else {
    if (fresh) {
      banner.textContent = "Waiting for the maintainer tab to share the sample project.";
      link("Start from the maintainer tab", peer);
      if (!window.opener) return;
      const file = await new Promise((resolve) => {
        window.addEventListener("message", function receive(event) {
          if (
            event.origin !== peer ||
            event.source !== window.opener ||
            !(event.data instanceof Blob)
          )
            return;
          window.removeEventListener("message", receive);
          resolve(event.data);
        });
        window.opener.postMessage(repo, peer);
      });
      const { origin, bundle } = await readSeed(file);
      if (origin.repo !== repo) throw new Error("The sample belongs to another session.");
      await importBundle(repo, bundle, () => {}, ctrl.signal, origin, undefined, undefined, true);
    }
    banner.textContent =
      "Local demo · Contributor. Edit the README, preview the diff and submit your patch. Switch back to the maintainer tab to review it.";
  }
  if (!location.hash)
    history.replaceState(
      null,
      "",
      owner ? mirrorHref(repo, "patches") : mirrorHref(repo, "files", "HEAD", "README.md"),
    );
  await import("../src/main.tsx");
}
start().catch((e) => (banner.textContent = e.message));
