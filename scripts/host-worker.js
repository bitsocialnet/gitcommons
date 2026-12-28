// Verifies one upload away from the thread that answers requests. The host stops
// this thread when it runs too long, and nothing it writes is served until the
// host renames it into place.
import { writeFile } from "node:fs/promises";
import { openAsBlob } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import { headerEnd } from "../src/git/pack.ts";
import { parseDescriptor } from "../src/git/identity.ts";
import { checkAdvance, checkedBundle, deltaPlan, openHeader } from "../src/git/sync.ts";
import { openSeed } from "./host-store.js";

const { line, wire, saved, incremental, output } = workerData;
try {
  const origin = parseDescriptor(line);
  const old = saved && (await openSeed(saved));
  let bundle = await openAsBlob(wire);
  if (incremental) bundle = await (await deltaPlan(old, origin)).restore(bundle);
  const { graph, bytes } = await checkedBundle(bundle, origin);
  if (old) checkAdvance(old.origin, origin, graph, (await openHeader(old.bundle)).refs);
  const head = Buffer.from(line + "\n");
  const body = new Uint8Array(bytes);
  await writeFile(output, Buffer.concat([head, body]), { flag: "wx", mode: 0o600 });
  // Git's own file of refs. One file per name would confuse names that differ only
  // in case on some disks.
  const refs = graph.refs.map(
    ({ name, id, commit }) => id + " " + name + "\n" + (id === commit ? "" : "^" + commit + "\n"),
  );
  parentPort.postMessage({
    pack: head.length + headerEnd(body),
    refs: "# pack-refs with: peeled fully-peeled sorted \n" + refs.join(""),
  });
} catch (e) {
  parentPort.postMessage({ error: e.message });
}
