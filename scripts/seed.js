// A seeder holds signed public history and the invite secret, never a signing key.
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { RTCPeerConnection } from "node-datachannel/polyfill";
import { invitePath, openSwarm, pair } from "../src/git/transfer.ts";
import { checkAdvance, checkedBundle, readSeed, seedFile } from "../src/git/sync.ts";
import { MAX_BUNDLE, check } from "../src/git/pack.ts";
import { branchTarget, publicTarget } from "../src/inbox/messages.ts";
import { seedInbox } from "./patch-inbox.js";
import { maintainerKeys, pilots } from "./pilots.js";

// libdatachannel generates SDP automatically and fires negotiationneeded
// synchronously inside createDataChannel. Browser callers install handlers
// just after creation and await setLocalDescription() before reading SDP.
class NodePeer extends RTCPeerConnection {
  pending = false;
  createDataChannel(label, options) {
    const channel = super.createDataChannel(label, options);
    this.pending = true;
    queueMicrotask(() => {
      if (this.pending) this.onnegotiationneeded?.(new Event("negotiationneeded"));
    });
    return channel;
  }
  get signalingState() {
    return this.pending ? "stable" : super.signalingState;
  }
  async setLocalDescription(description) {
    if (description) return super.setLocalDescription(description);
    const offer = this.pending;
    this.pending = false;
    await (offer ? this.createOffer() : this.createAnswer());
  }
}
globalThis.RTCPeerConnection = NodePeer;
const args = process.argv.slice(2);
function option(name) {
  const index = args.indexOf(name);
  if (index < 0) return;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    console.error("Missing value for " + name);
    process.exit(1);
  }
  return args.splice(index, 2)[1];
}
const dir = option("--store");
const tracker = option("--tracker");
const project = option("--public-patches");
const inbox = args.includes("--patches");
if (inbox) args.splice(args.indexOf("--patches"), 1);
const direct = args.includes("--direct");
if (direct) args.splice(args.indexOf("--direct"), 1);
if (
  !dir ||
  args.length > 1 ||
  args[0]?.startsWith("-") ||
  (direct && (tracker || inbox)) ||
  (project && (args.length || inbox || direct || !pilots.includes(project)))
) {
  console.error(
    "Usage: yarn seed --store <private-directory> [[project.gcseed] [--patches | --direct] | --public-patches owner/repo] [--tracker <ws-url>]",
  );
  process.exit(1);
}
const directory = resolve(dir);
const file = join(directory, "repository.gcseed");
async function load(path) {
  check((await stat(path)).size <= MAX_BUNDLE + 8193, "Seeder file too large.");
  return readSeed(new Blob([await readFile(path)]));
}
let current;
async function install(bundle, origin, wireBytes) {
  try {
    const { graph } = await checkedBundle(bundle, origin);
    if (current) checkAdvance(current.origin, origin, graph.roots);
    const seed = { bundle, origin };
    const tmp = join(directory, crypto.randomUUID() + ".gcseed");
    try {
      await writeFile(tmp, new Uint8Array(await seedFile(seed).arrayBuffer()), {
        flag: "wx",
        mode: 0o600,
      });
      await rename(tmp, file);
    } catch (e) {
      await rm(tmp, { force: true }).catch(() => {});
      throw e;
    }
    current = seed;
    console.log("Saved revision " + origin.seq + " (" + wireBytes + " bytes received).");
  } catch (e) {
    console.error("Update rejected:", e.message);
    throw e;
  }
}
const stop = new AbortController();
function exit() {
  stop.abort();
  process.exit(0);
}
process.on("SIGINT", exit);
process.on("SIGTERM", exit);
async function main() {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (project) {
    const target = publicTarget(project, "master", maintainerKeys()[project]);
    return seedInbox(directory, target, stop.signal, tracker);
  }
  try {
    current = await load(file);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (args.length) {
    const { origin, bundle } = await load(args[0]);
    await install(bundle, origin, bundle.size);
  }
  check(current, "Provide a .gcseed file to initialize this directory.");
  const { origin, bundle } = current;
  console.log(origin.repo + " · revision " + origin.seq + " · " + origin.head);
  console.log("Publisher: " + origin.publicKey);
  if (!direct) {
    if (inbox) await seedInbox(directory, branchTarget(origin), stop.signal, tracker);
    console.log(
      "Automatic discovery via " +
        (tracker || "public WebTorrent trackers and STUN") +
        ". Keep this process running.",
    );
    await openSwarm({
      anchor: origin,
      local: () => current,
      serve: true,
      follow: true,
      tracker,
      signal: stop.signal,
      progress: () => {},
      received: install,
    });
    console.log("Invite: " + invitePath(origin));
    return;
  }
  console.log("Direct mode. Paste a pairing reply or enter 'new' to replace the offer.");
  const input = createInterface({ input: process.stdin });
  let session, controller;
  async function offer() {
    controller?.abort();
    controller = new AbortController();
    session = await pair({
      invite: origin,
      bundle,
      signal: controller.signal,
      progress: () => {},
      received: async () => {},
      fail: (reason) => console.error(reason, "Enter 'new' to retry."),
      status: (text) => console.log(text, "Enter 'new' for another invite."),
    });
    console.log("Invite: " + invitePath({ ...origin, offer: session.offer }));
  }
  await offer();
  for await (const line of input) {
    if (line.trim() === "new") {
      await offer();
      continue;
    }
    try {
      await session.answer(line.trim());
    } catch {
      console.error("Invalid pairing reply. Enter 'new' for a new invite.");
    }
  }
  controller.abort();
  exit();
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
