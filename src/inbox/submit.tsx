import { useState } from "react";
import { Send } from "lucide-react";
import { sendPatch, useInbox } from "./client.ts";
import { reviewHref } from "./target.ts";
import type { Target, Submission } from "./messages.ts";
import type { Edit } from "../patch.ts";

export function Privacy({ target }: { target: Target }) {
  return (
    <small className="inbox-privacy">
      {target.origin ? "Everyone with the project invite" : "Anyone in this public inbox"} can read
      and keep patches and replies. Peers and connection services can see your IP address. Sync
      resumes when you open GitCommons. Disconnect in Patches.
    </small>
  );
}

export function SubmitPatch({
  target,
  edit,
  previous,
  submitted,
}: {
  target: Target;
  edit: Edit;
  previous?: Submission;
  submitted?: () => void;
}) {
  const view = useInbox(target.repo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [name, setName] = useState<string>();
  async function post() {
    const current = location.hash;
    setBusy(true);
    setError("");
    try {
      const patch = await sendPatch(
        target,
        edit,
        name ?? previous?.name ?? view.name ?? "",
        previous?.id,
      );
      submitted?.();
      if (location.hash === current) location.hash = reviewHref(edit.repo, patch.id);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Could not save your patch. Your draft is still here.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="patch-send"
      onSubmit={(event) => {
        event.preventDefault();
        void post();
      }}
    >
      <div className="actions">
        <label>
          Display name <small>(optional)</small>
          <input
            value={name ?? previous?.name ?? view.name ?? ""}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contributor"
            maxLength={80}
            disabled={busy}
            autoComplete="off"
          />
        </label>
        <button className="primary" disabled={busy}>
          <Send size={16} />
          {busy ? "Saving…" : previous ? "Submit revision" : "Submit patch"}
        </button>
      </div>
      <p>
        {target.maintainer
          ? "Submit to the project inbox for review. Your name will appear on the commit if accepted."
          : "This mirror has no designated maintainer yet. Peers can review your patch and apply it to a fork."}
      </p>
      <Privacy target={target} />
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
