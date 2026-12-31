import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  accountClient,
  decryptAccountKey,
  deriveAccountSecrets,
  discoverAccountService,
  getForgeAccountErrorCode,
  logOutOnForge,
  normalizeEmail,
  normalizePassword,
} from "@bitsocial/account-client";
import {
  destroyForgeClient,
  getForgeRpcUrl,
  isAccountProfile,
  isSignedInAccount,
  normalizeForgeRpcUrl,
  readForgeHosting,
  signWithAccountKey,
  toError,
} from "../src/accounts/forge.ts";
import { accountMessage } from "../src/accounts/messages.ts";
import vectors from "../src/accounts/bsip26-vectors.json" with { type: "json" };

// The official BSIP-26 vectors are what make one account work in Seedit and GitCommons alike.
const first = vectors.cases[0];
const service = { host: "accounts.example", api: first.keyProof.service };
const token = "example-valid-token-0001";
const realFetch = globalThis.fetch;
let calls = [];
function serve(...replies) {
  calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push([String(url), init]);
    const [value, status = 200] = replies.shift() ?? [{}, 500];
    return new Response(JSON.stringify(value), { status });
  };
}
afterEach(() => {
  globalThis.fetch = realFetch;
});
const { signUpOnForge, logInOnForge } = accountClient("gitcommons", signWithAccountKey);

test("normalizes email and password like every BSIP-26 client", () => {
  for (const v of vectors.emailNormalization)
    if (v.valid === false) assert.throws(() => normalizeEmail(v.input), /invalid_email/);
    else assert.equal(normalizeEmail(v.input), v.email);
  for (const v of vectors.passwordNormalization)
    if (v.valid === false) assert.throws(() => normalizePassword(v.input), /invalid_password/);
    else assert.equal(Buffer.from(normalizePassword(v.input)).toString("hex"), v.nfcHex);
});

test("derives the official login secret and unwraps the official account key", async () => {
  for (const v of vectors.cases) {
    const { authSecret, wrapKey } = await deriveAccountSecrets(v.emailInput, v.passwordInput);
    assert.equal(authSecret, v.authSecret);
    assert.equal(wrapKey.extractable, false);
    assert.equal(await decryptAccountKey(wrapKey, v.encryptedKey), v.accountPrivateKey + "=");
  }
});

test("signs the sign-up key proof exactly like the official vectors and never sends the key", async () => {
  for (const v of vectors.cases) {
    serve([{ challenge: v.keyProof.challenge, expiresAt: Date.now() + 300000 }], [{ token }]);
    const result = await signUpOnForge({
      service,
      email: v.emailInput,
      password: v.passwordInput,
      accountPrivateKey: v.accountPrivateKey,
    });
    assert.deepEqual(result, { authKey: token });
    const body = JSON.parse(calls[1][1].body);
    assert.equal(calls[1][0], service.api + "/signup");
    assert.equal(body.email, v.email);
    assert.equal(body.authSecret, v.authSecret);
    assert.deepEqual(body.keyProof, {
      challenge: v.keyProof.challenge,
      signature: v.keyProof.signature,
      publicKey: v.keyProof.publicKey,
    });
    assert.ok(!JSON.stringify(calls).includes(v.accountPrivateKey));
  }
});

test("logs in to the same key Seedit would unlock, then logs out without a body", async () => {
  serve([{ token, encryptedKey: first.encryptedKey }], [{}]);
  const login = await logInOnForge({ service, email: first.emailInput, password: first.passwordInput });
  assert.deepEqual(login, { authKey: token, privateKey: first.accountPrivateKey + "=" });
  await logOutOnForge(service, token);
  assert.equal(calls[1][0], service.api + "/logout");
  assert.deepEqual(calls[1][1].headers, { authorization: "Bearer " + token });
  assert.equal(calls[1][1].body, undefined);
});

test("discovers the account service from the Forge RPC URL", async () => {
  serve([{ v: 1, api: "https://rpc.example/bitsocial-account/v1", node: "wss://rpc.example" }]);
  const found = await discoverAccountService("wss://rpc.example");
  assert.equal(calls[0][0], "https://rpc.example/.well-known/bitsocial-account");
  assert.equal(found.api, "https://rpc.example/bitsocial-account/v1");
  assert.equal(found.node, "wss://rpc.example");
});

test("uses the default Forge host unless configured otherwise", () => {
  assert.equal(getForgeRpcUrl(), "wss://rpc.bitsocialforge.com");
  assert.equal(normalizeForgeRpcUrl("wss://host.example/"), "wss://host.example");
  assert.equal(normalizeForgeRpcUrl("ws://localhost:9138"), "ws://localhost:9138");
  for (const bad of ["ws://host.example", "wss://a:b@host.example", "wss://host.example/path", "https://host.example"])
    assert.throws(() => normalizeForgeRpcUrl(bad));
});

test("reads Seedit's forgeHosting record and requires a stored credential", () => {
  assert.deepEqual(readForgeHosting(undefined), { authKeys: {}, communities: {} });
  const service = { host: "rpc.example", api: "https://rpc.example/a", node: "wss://rpc.example" };
  const signedIn = { service, email: "a@b.c", signedInAt: 1 };
  assert.equal(isSignedInAccount({ forgeHosting: { signedIn, authKeys: {} } }), false);
  assert.equal(isSignedInAccount({ forgeHosting: { signedIn, authKeys: { "wss://rpc.example": "t" } } }), true);
});

test("resumes only a profile owned by the account key", () => {
  const address = "12D3KooWA";
  const profile = {
    publishAnchorRecord() {},
    address,
    anchor: { publicKey: address },
    suggested: { uiType: "author" },
    roles: { [address]: { role: "owner" } },
    signer: { address: "minter" },
  };
  assert.equal(isAccountProfile(profile, address), true);
  assert.equal(isAccountProfile({ ...profile, anchor: { publicKey: "other" } }, address), false);
  assert.equal(isAccountProfile({ ...profile, roles: { ...profile.roles, other: { role: "owner" } } }, address), false);
  assert.equal(isAccountProfile({ ...profile, suggested: {} }, address), false);
});

test("gives up on a Forge client teardown that never finishes", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let settled = false;
    const teardown = destroyForgeClient({ destroy: () => new Promise(() => {}) }).then(() => (settled = true));
    await Promise.resolve();
    assert.equal(settled, false);
    mock.timers.tick(3_000);
    await teardown;
    assert.equal(settled, true);
  } finally {
    mock.timers.reset();
  }
});

test("reports a failed bot check as antispam_failed, not as an unreachable service", () => {
  const failed = Object.assign(new Error("Turnstile token expired"), { code: "antispam_failed" });
  assert.equal(getForgeAccountErrorCode(failed), "antispam_failed");
  assert.equal(getForgeAccountErrorCode(new Error("Turnstile token expired")), "request_failed");
});

test("says why the service refused a new account, with the day the connection has room again", async () => {
  const retryAt = Date.UTC(2027, 0, 15, 12) / 1000;
  const day = new Date(retryAt * 1000).toLocaleDateString(undefined, { dateStyle: "long" });
  const limit = "This connection has reached its limit of new accounts. Log in to an account you have, or try again ";
  const refusals = [
    [
      403,
      { error: "connection_restricted", connectionType: "vpn" },
      "New accounts cannot be created over a VPN, proxy, iCloud Private Relay or datacenter connection. Turn it off and try again; after that you can log in from any connection.",
    ],
    [
      503,
      { error: "connection_check_unavailable" },
      "The connection check is not available right now. Try again in a few minutes.",
    ],
    [429, { error: "address_limit", retryAt }, limit + "after " + day + "."],
    [429, { error: "address_limit" }, limit + "later."],
    // One second more than a date can hold.
    [429, { error: "address_limit", retryAt: 8_640_000_000_001 }, limit + "later."],
  ];
  for (const [status, body, text] of refusals) {
    serve([{ challenge: "one", expiresAt: Date.now() + 60_000 }], [{ ...body, message: "private" }, status]);
    const error = await signUpOnForge({
      service,
      email: first.emailInput,
      password: first.passwordInput,
      accountPrivateKey: first.accountPrivateKey,
    }).catch((cause) => cause);
    assert.equal(accountMessage(error, first.passwordInput), text);
  }
});

test("says when the host has room for free profiles again, and passes on any other reason", () => {
  const retryAt = Date.UTC(2027, 0, 15, 12) / 1000;
  const time = new Date(retryAt * 1000).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" });
  const refused = (data) => Object.assign(new Error("Conflict"), { code: -32004, data });
  assert.equal(
    toError(refused({ reason: "private", limit: "newFreeCommunitiesPerDay", retryAt })).message,
    "The daily limit of new free profiles has been reached. Try again after " + time + ".",
  );
  assert.equal(toError(refused({ reason: "The host is full.", limit: "maxHostedCommunities" })).message, "The host is full.");
  const never = { reason: "The host is full.", limit: "newFreeCommunitiesPerDay", retryAt: 8_640_000_000_001 };
  assert.equal(toError(refused(never)).message, "The host is full.");
});
