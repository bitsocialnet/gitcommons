import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// Exercise the consumers of the cross-major Yarn resolutions, without relying
// on hoisting or starting a network client.
test("the hooks' UnixFS encoder still produces the same multi-block CID", async () => {
  const fromHooks = createRequire(import.meta.resolve("@bitsocial/bitsocial-react-hooks"));
  const hash = fromHooks("typestub-ipfs-only-hash");
  // Cross the 256 KiB chunk boundary so both leaves and DAG links use protobuf.
  assert.equal(
    await hash.of("a".repeat(300_000)),
    "QmYCTciJdFNMNUPCHSNS6dKMmUAqkGQ9tQQeGgbELhQQcn",
  );
});

test("the PKC metadata parser can select Open Graph tags from HTML", async () => {
  const fromPkc = createRequire(import.meta.resolve("@pkcprotocol/pkc-js"));
  const scrape = fromPkc("open-graph-scraper");
  const { result } = await scrape({
    html: '<html><head><title>Fallback</title><meta property="og:title" content="Project"></head></html>',
  });
  assert.equal(result.ogTitle, "Project");
});
