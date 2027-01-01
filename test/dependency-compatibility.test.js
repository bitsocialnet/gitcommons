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

test("the PKC metadata parser prefers Open Graph tags and reads thumbnail dimensions", async () => {
  const fromPkc = createRequire(import.meta.resolve("@pkcprotocol/pkc-js"));
  const scrape = fromPkc("open-graph-scraper");
  const { result } = await scrape({
    html: `<html><head>
      <title>Fallback</title>
      <meta property="og:title" content="Project &amp; tools">
      <meta property="og:image" content="https://example.org/preview.png">
      <meta property="og:image:width" content="1200">
      <meta property="og:image:height" content="630">
    </head></html>`,
  });
  assert.equal(result.ogTitle, "Project & tools");
  assert.equal(result.ogImage[0].url, "https://example.org/preview.png");
  assert.equal(Number(result.ogImage[0].width), 1200);
  assert.equal(Number(result.ogImage[0].height), 630);
});
