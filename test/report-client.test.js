import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// Load just the adapter, without starting an actual account or peer connections.
const mock = "data:text/javascript," + encodeURIComponent(`
  export const state = { accounts: {} };
  export default { getState: () => state };
`);
const hooks = registerHooks({
  resolve(name, context, next) {
    return name === "@bitsocial/bitsocial-react-hooks" ||
      name === "@bitsocial/bitsocial-react-hooks/dist/stores/accounts/accounts-store.js"
      ? { url: mock, shortCircuit: true }
      : next(name, context);
  },
});
const { connectReporter, pageKind } = await import("../src/lib/report-client.ts");
hooks.deregister();

test("report diagnostics omit repository names, file paths, patches and invitations", () => {
  assert.equal(pageKind("#/owner/private/files/config.json"), "Files");
  assert.equal(pageKind("#/owner/project/patches/share/secret"), "Patches");
  assert.equal(pageKind("#/receive/private-invitation"), "Peer tools");
  assert.equal(pageKind("#/u/private-id"), "Profile");
  assert.equal(pageKind("#/rad/private-seed"), "Radicle");
  assert.equal(pageKind("#/"), "Home");
});

test("sharing the active account transport leaves it running after a report", async (t) => {
  const { state } = await import(mock);
  const signal = new AbortController().signal;
  await assert.rejects(connectReporter(signal, 0), /not ready/);
  const transport = { destroy: t.mock.fn() };
  state.activeAccountId = "guest";
  state.accounts.guest = { pkc: transport };
  await assert.rejects(connectReporter(AbortSignal.abort()), { name: "AbortError" });
  const { pkc, release } = await connectReporter(signal);
  assert.equal(pkc, transport);
  await release();
  assert.equal(transport.destroy.mock.callCount(), 0);
});
