import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { SHARE_IMAGE, SITE_URL, llmsTxt, robotsTxt, sitemapXml } from "../scripts/seo.js";

const html = readFileSync("index.html", "utf8");
const meta = (key) =>
  html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)">`))?.[1];
// JSX splits text around inline elements, which leaves a space before punctuation.
const squash = (text) => text.replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();

test("home page has the tags link previews and search engines read", () => {
  assert.match(html, /<title>GitCommons · [^<]+<\/title>/);
  assert.match(html, new RegExp(`<link rel="canonical" href="${SITE_URL}">`));
  const description = meta("description");
  assert.ok(description && description.length >= 70 && description.length <= 160, description);
  for (const key of ["og:type", "og:site_name", "og:url", "og:title", "og:description", "og:image:alt"])
    assert.ok(meta(key), key);
  for (const key of ["twitter:card", "twitter:title", "twitter:description", "twitter:image:alt"])
    assert.ok(meta(key), key);
  assert.equal(meta("og:url"), SITE_URL);
  assert.equal(meta("og:image"), SITE_URL + SHARE_IMAGE);
  assert.equal(meta("twitter:image"), SITE_URL + SHARE_IMAGE);
  assert.equal(meta("twitter:card"), "summary_large_image");
  assert.match(meta("robots"), /^index, follow/);
});

test("share image is a 1200x630 PNG small enough for WhatsApp", () => {
  const png = readFileSync("design/social/" + SHARE_IMAGE);
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.equal(meta("og:image:width"), "1200");
  assert.equal(meta("og:image:height"), "630");
  assert.ok(png.length < 300 * 1024, png.length + " bytes");
});

test("structured data parses and describes the site, app and page", () => {
  const json = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  const { "@graph": graph } = JSON.parse(json);
  const types = graph.map((node) => node["@type"]);
  for (const type of ["Organization", "WebSite", "WebApplication", "WebPage"]) assert.ok(types.includes(type), type);
  const ids = new Set(graph.map((node) => node["@id"]));
  for (const node of graph)
    for (const value of Object.values(node))
      if (value && typeof value === "object" && "@id" in value) assert.ok(ids.has(value["@id"]), value["@id"]);
});

test("static home copy matches the rendered landing page", () => {
  const prerender = html.slice(html.indexOf("<div data-prerender>"), html.indexOf("<noscript>"));
  const sources = squash(readFileSync("src/home.tsx", "utf8") + readFileSync("src/landing.tsx", "utf8"))
    .replaceAll('{" "}', " ")
    .replace(/<[^>]+>/g, "");
  const texts = [...prerender.matchAll(/<(h1|h2|h3|p class="l-lead")>([\s\S]*?)<\/(?:h1|h2|h3|p)>/g)].map(
    ([, , text]) => squash(text.replace(/<[^>]+>/g, "")),
  );
  assert.ok(texts.length > 15);
  for (const text of texts) assert.ok(squash(sources).includes(text), "not on the landing page: " + text);
  const hero = squash(prerender.match(/<div class="intro">\s*<h1>[\s\S]*?<\/h1>\s*<p>([\s\S]*?)<\/p>/)[1]);
  assert.ok(sources.includes(hero), "hero paragraph differs from src/home.tsx");
});

test("static home copy stays hidden while the app starts, then shows if it has not", () => {
  assert.match(html, /\[data-starting\] \[data-prerender\] \{ visibility: hidden; \}/);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for (const [hash, route] of [["", false], ["#/new", true]]) {
    const dataset = {};
    const timers = [];
    runInNewContext(script, {
      document: { documentElement: { dataset } },
      localStorage: { getItem: () => null },
      location: { hash },
      matchMedia: () => ({ matches: false }),
      performance: { now: () => 300 },
      setTimeout: (run, delay) => timers.push({ run, delay }),
    });
    assert.ok("starting" in dataset);
    assert.equal("route" in dataset, route);
    assert.deepEqual(timers.map(({ delay }) => delay), [1700]);
    timers[0].run();
    assert.ok(!("starting" in dataset));
  }
});

test("crawler files point at the canonical site", () => {
  assert.match(robotsTxt(), new RegExp(`Sitemap: ${SITE_URL}sitemap.xml`));
  const sitemap = sitemapXml("2026-12-18");
  assert.match(sitemap, new RegExp(`<loc>${SITE_URL}</loc>`));
  assert.match(sitemap, /<lastmod>2026-12-18<\/lastmod>/);
  assert.match(llmsTxt(), /^# GitCommons\n\n> /);
});
