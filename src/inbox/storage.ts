import { database, type InboxSettings } from "../git/library.ts";
import { generateSigner } from "../git/identity.ts";
import { checkCapacity, row, type Message, type Target } from "./messages.ts";

const range = (id: string) => IDBKeyRange.bound([id, ""], [id, "\uffff"]);

export async function readInbox(id: string) {
  const db = await database();
  try {
    const tx = db.transaction(["inboxes", "messages"]);
    const [settings, rows] = await Promise.all([
      tx.objectStore("inboxes").get(id),
      tx.objectStore("messages").getAll(range(id)),
    ]);
    return { settings, rows: rows.sort((a, b) => b.seen - a.seen) };
  } finally {
    db.close();
  }
}

export async function configure(
  id: string,
  options: Partial<Omit<InboxSettings, "identity">>,
  sign = false,
) {
  const db = await database();
  try {
    // Generate outside the transaction. If another tab wins, use its key.
    const next =
      sign && !(await db.get("inboxes", id))?.identity ? await generateSigner(false) : undefined;
    const tx = db.transaction("inboxes", "readwrite");
    const prior = await tx.store.get(id);
    const settings = { enabled: false, ...prior, ...options, identity: prior?.identity ?? next };
    await Promise.all([tx.store.put(settings, id), tx.done]);
    return settings;
  } finally {
    db.close();
  }
}

// Incoming records have already passed readMessage. Suppress duplicates and
// keep the local queue intact when a peer repeats a previously stored copy.
export async function storeMessage(
  target: Target,
  message: Message,
  local = false,
  signal?: AbortSignal,
) {
  const db = await database();
  try {
    const tx = db.transaction(["messages", "inboxes"], "readwrite");
    const messages = tx.objectStore("messages");
    const key: [string, string] = [target.id, message.id];
    if (message.scope !== target.id) throw new Error("Wrong project inbox.");
    const existing = await messages.get(key);
    const outgoing = local && message.kind === "patch";
    if (existing && !outgoing) return false;
    const record = row(message, local);
    if (message.kind !== "patch") {
      if ((await messages.get([target.id, message.patch]))?.message.kind !== "patch") return false;
      if (await messages.index("decision").getKey(record.decisionKey!)) {
        if (local) throw new Error("A decision for this patch is already saved.");
        return false;
      }
    }
    if (!existing) checkCapacity(message, await messages.index("bucket").count(record.bucket));
    const settings = await tx.objectStore("inboxes").get(target.id);
    signal?.throwIfAborted();
    if (!local && !settings?.enabled) return false;
    await Promise.all([
      !existing && messages.add(record, key),
      outgoing &&
        tx
          .objectStore("inboxes")
          .put({ ...settings, enabled: true, name: message.name }, target.id),
      tx.done,
    ]);
    return !existing;
  } finally {
    db.close();
  }
}

export async function mark(scope: string, ids: string[], flag: "opened" | "shared") {
  const db = await database();
  try {
    const tx = db.transaction("messages", "readwrite");
    await Promise.all([
      tx.done,
      ...ids.map(async (id) => {
        const key: [string, string] = [scope, id];
        const record = await tx.store.get(key);
        if (record && !record[flag] && (flag === "opened" || record.local))
          await tx.store.put({ ...record, [flag]: true }, key);
      }),
    ]);
  } finally {
    db.close();
  }
}
