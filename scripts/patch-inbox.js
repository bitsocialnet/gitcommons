// A standalone peer needs no signing key or writable upstream. Write through a
// temporary file before advertising an ID. Recheck signed messages on restart.
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  MAX_MESSAGE,
  category,
  checkCapacity,
  readMessage,
  row,
  validId,
} from "../src/inbox/messages.ts";
import { openInbox } from "../src/inbox/transport.ts";

export async function seedInbox(directory, target, signal, tracker) {
  const dir = join(directory, "patches", target.id);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const messages = new Map();
  const decisions = new Set();
  const used = { patch: 0, review: 0, apply: 0 };
  function reserve(message) {
    const { decisionKey } = row(message, false);
    if (decisionKey && decisions.has(decisionKey)) return false;
    const kind = category(message);
    checkCapacity(message, used[kind]);
    used[kind]++;
    if (decisionKey) decisions.add(decisionKey);
    return true;
  }
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !validId(entry.name)) continue;
    const path = join(dir, entry.name);
    try {
      if ((await stat(path)).size > MAX_MESSAGE) throw new Error("Too large");
      const m = await readMessage(target, await readFile(path, "utf8"));
      if (m.id !== entry.name) throw new Error("Invalid record");
      if (reserve(m)) messages.set(m.id, m);
    } catch {
      console.warn("Skipped an invalid inbox record", entry.name);
    }
  }
  let announce;
  const pending = new Set();
  announce = await openInbox({
    target,
    signal,
    tracker,
    records: () => messages,
    receive: async (message) => {
      const id = message.id;
      if (messages.has(id) || pending.has(id)) return;
      if (message.kind !== "patch" && messages.get(message.patch)?.kind !== "patch") return;
      if (!reserve(message)) return;
      pending.add(id);
      const tmp = join(dir, crypto.randomUUID() + ".tmp");
      try {
        await writeFile(tmp, JSON.stringify(message), { flag: "wx", mode: 0o600 });
        await rename(tmp, join(dir, id));
        messages.set(id, message);
        console.log("Stored", message.kind, id.slice(0, 12));
        announce?.();
      } finally {
        if (!messages.has(id)) {
          used[category(message)]--;
          decisions.delete(row(message, false).decisionKey);
        }
        pending.delete(id);
        await rm(tmp, { force: true });
      }
    },
    failure: (e) => console.error("Inbox write failed:", e.message),
  });
  console.log("Patch inbox:", target.repo, target.branch, "·", messages.size, "records");
}
