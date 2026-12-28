import type { Decision, Row, Submission, Target } from "./messages.ts";

type Reply = Row & { message: Decision };
export type Thread = Row & {
  message: Submission;
  decision?: Reply;
  applications: Reply[];
  previous?: Submission;
  revision?: Submission;
};
export function threads(target: Target, rows: Row[]) {
  const patches = new Map<string, Thread>();
  for (const row of rows) {
    const message = row.message;
    if (message.kind === "patch") patches.set(message.id, { ...row, message, applications: [] });
  }
  for (const row of rows) {
    const message = row.message;
    if (message.kind === "patch") continue;
    const thread = patches.get(message.patch);
    if (!thread) continue;
    const reply = { ...row, message };
    if (!target.origin && message.kind === "apply") thread.applications.push(reply);
    else if (message.signer === target.maintainer) thread.decision = reply;
  }
  for (const thread of patches.values()) {
    const { previous, signer } = thread.message;
    const parent = patches.get(previous);
    if (parent?.message.signer === signer && parent.decision?.message.kind === "changes") {
      parent.revision ??= thread.message;
      thread.previous = parent.message;
    }
  }
  return [...patches.values()];
}

export const status = (thread: Thread) =>
  thread.decision?.message.kind === "accept"
    ? "Accepted"
    : thread.revision
      ? "Revised"
      : thread.decision
        ? "Changes requested"
        : "Open";

// Only replies to your own submission and incoming, undecided submissions
// call for attention. Browsing a project is not the same as reading a patch.
export function unread(thread: Thread, mine?: string) {
  if (thread.message.signer === mine) {
    const latest = thread.decision ?? thread.applications[0];
    if (latest && !latest.local && !latest.opened) return latest.message.id;
  } else if (!thread.local && !thread.opened && !thread.decision) return thread.message.id;
}
