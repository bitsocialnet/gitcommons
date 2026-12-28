import test from "node:test";
import assert from "node:assert/strict";
import { storeVerified } from "../src/git/library.ts";

test("WebKit's Blob storage failure retries the same verified bytes exactly once", async () => {
  const bytes = new Uint8Array([0, 1, 254, 255]).buffer;
  const writes = [];
  await storeVerified(bytes, async (value) => {
    writes.push(value);
    if (value instanceof Blob)
      throw new DOMException(
        "Error preparing Blob/File data to be stored in object store",
        "UnknownError",
      );
  });
  assert.equal(writes.length, 2);
  assert.deepEqual(await writes[0].arrayBuffer(), bytes);
  assert.equal(writes[1], bytes);
});

test("successful writes, update conflicts and unrelated storage failures never retry", async () => {
  for (const error of [
    null,
    new Error("History changed"),
    new DOMException("Quota", "QuotaExceededError"),
    new DOMException("Disk", "UnknownError"),
  ]) {
    let writes = 0;
    const saved = storeVerified(new ArrayBuffer(3), async (value) => {
      writes++;
      assert.ok(value instanceof Blob);
      if (error) throw error;
    });
    if (error) await assert.rejects(saved, (e) => e === error);
    else await saved;
    assert.equal(writes, 1);
  }
});
