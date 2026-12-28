// Load the package entry first. The accounts store is part of an import cycle, and entering the
// cycle through the store itself leaves useAccount without it.
import "@bitsocial/bitsocial-react-hooks";
import accountsStore from "@bitsocial/bitsocial-react-hooks/dist/stores/accounts/accounts-store.js";
import type { ForgePkc } from "../accounts/forge.ts";

// A hash may include a repository, file path, patch or private invitation.
// Only send fixed categories from the public route structure.
export function pageKind(hash = location.hash): string {
  const [, section, , tab] = hash.split("/");
  if (!section) return "Home";
  switch (tab) {
    case "files":
      return "Files";
    case "history":
      return "History";
    case "issues":
      return "Issues";
    case "patches":
      return "Patches";
    case "readme":
      return "README";
    case "discussions":
      return "Discussions";
  }
  if (section === "u") return "Profile";
  if (section === "rad") return "Radicle";
  if (["new", "import", "join", "recover", "receive", "seed", "backup"].includes(section))
    return "Peer tools";
  return "Repository";
}

export async function connectReporter(signal: AbortSignal, patience = 15000) {
  const ready = (): ForgePkc | undefined => {
    const { activeAccountId, accounts } = accountsStore.getState();
    return activeAccountId ? accounts[activeAccountId]?.pkc : undefined;
  };
  signal.throwIfAborted();
  let pkc = ready();
  // Opening the report form may be what loads the client. Give it time to start.
  for (let waited = 0; !pkc && waited < patience; waited += 250) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    signal.throwIfAborted();
    pkc = ready();
  }
  if (!pkc) throw new Error("Bitsocial is not ready");
  // The app owns the transport. Only the disposable signer belongs to the report.
  return { pkc, release: () => {} };
}
