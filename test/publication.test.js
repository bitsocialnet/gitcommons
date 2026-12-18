import test from "node:test";
import assert from "node:assert/strict";
import { publication, challengeUrl, challengeDecline, frameAnswers } from "../src/publication.ts";

test("an explicit root post and a reply address the correct Bitsocial objects", () => {
  const address = "project.bso";
  const cid = "QmVZ62VuHYXavTwe9UN2kSMGy9SxxvYDn6jBfg4FpRPrfi";
  assert.deepEqual(publication(address, undefined, " A subject ", " text "), {
    communityAddress: address,
    title: "A subject",
    content: "text",
  });
  assert.deepEqual(publication(address, cid, "ignored", " body "), {
    communityAddress: address,
    parentCid: cid,
    postCid: cid,
    content: "body",
  });
  assert.equal(publication(address, "other", "", "text"), undefined);
  assert.equal(publication(address, undefined, " ", "text"), undefined);
  assert.equal(publication(address, cid, "", " "), undefined);
  assert.equal(publication("https://other", cid, "", "test"), undefined);
});

test("only the approved external challenge frame can answer its own session", () => {
  const own = "https://gitcommons.org";
  for (const raw of [
    own + "/iframe/a",
    "http://example.org",
    "javascript:alert(1)",
    "https://a:b@other.org/",
  ])
    assert.equal(challengeUrl(raw, "me", own), undefined);
  const url = challengeUrl(
    "https://provider.invalid/iframe/a?author={userAddress}",
    "name+key",
    own,
  );
  assert.equal(url.searchParams.get("author"), "name+key");
  const source = {};
  const data = { type: "challengeAnswer", sessionId: "a", challengeAnswers: ["first", "second"] };
  const event = { source, origin: url.origin, data };
  assert.deepEqual(frameAnswers(event, source, url), ["first", "second"]);
  for (const changes of [
    { source: {} },
    { origin: own },
    { data: { ...data, sessionId: "b" } },
    { data: { ...data, challengeAnswers: [false] } },
  ])
    assert.equal(frameAnswers({ ...event, ...changes }, source, url), undefined);
});

test("any challenge error key ends the attempt, even with an empty message", () => {
  const declined = "Community declined this publication.";
  assert.equal(challengeDecline({ challengeErrors: { 0: "" } }, true), declined);
  assert.equal(challengeDecline({ challengeErrors: { 0: "", 2: "Wrong" } }, true), "Wrong");
  assert.equal(challengeDecline({ reason: "Banned" }, true), "Banned");
  assert.equal(challengeDecline({}, false), declined);
  assert.equal(challengeDecline({ challengeErrors: {} }, true), undefined);
  assert.equal(challengeDecline({}, true), undefined);
});
