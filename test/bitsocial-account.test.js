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
} from "../src/accounts/bsip26.ts";
import {
  destroyForgeClient,
  getForgeRpcUrl,
  isAccountProfile,
  isSignedInAccount,
  normalizeForgeRpcUrl,
  readForgeHosting,
  signWithAccountKey,
} from "../src/accounts/forge.ts";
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
