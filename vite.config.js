import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { SHARE_IMAGE, llmsTxt, robotsTxt, sitemapXml } from "./scripts/seo.js";
import { maintainerKeys } from "./scripts/pilots.js";

// Inject only where used, so browser dependencies get Buffer and process without replacing globals.
const inject = { Buffer: ["buffer", "Buffer"], process: "process" };

/** Lazy screens that need the Bitsocial network. */
const ONLINE = /\/src\/(?:peers|composer|stats|accounts\/(?:sign-in|profile)|components\/bug-report-modal)\.tsx$/;

/**
 * Signing keys live under the app's address, so only its own files may run there. The policy is part of
 * the page and therefore covers the downloaded app and every other copy, whatever server it is on.
 * Seeds, hosts and account services are the reader's choice, which is why any secure address can be
 * contacted. Turnstile is the one outside script: account services and bug reports use it.
 */
const contentPolicy = (html) => {
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
    ([, code]) => "'sha256-" + createHash("sha256").update(code).digest("base64") + "'",
  );
  const local = ["localhost", "127.0.0.1"].flatMap((host) => [
    "http://" + host + ":*",
    "ws://" + host + ":*",
  ]);
  return Object.entries({
    "default-src": ["'self'"],
    "script-src": ["'self'", "'wasm-unsafe-eval'", ...inline, "https://challenges.cloudflare.com"],
    "worker-src": ["'self'", "blob:"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", "data:", "blob:", "https:", "wss:", ...local],
    "frame-src": ["https:"],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'"],
  })
    .map(([name, sources]) => name + " " + sources.join(" "))
    .join("; ");
};

export default defineConfig(({ command, isPreview }) => ({
  publicDir: command === "serve" && !isPreview ? ".peer-app" : false,
  base: "./",
  // Setting fs.deny replaces Vite's defaults. Preserve them alongside the private node homes.
  server: {
    fs: {
      deny: [
        ".env",
        ".env.*",
        "*.{crt,pem,key,p12,pfx,cer,der}",
        ".npmrc",
        ".yarnrc.yml",
        "**/.git/**",
        "**/.radicle/**",
        "**/*.gcseed",
        "**/*.gckey",
      ],
    },
  },
  plugins: [
    {
      name: "gitcommons-assets",
      apply: "build",
      enforce: "post",
      generateBundle(_, bundle) {
        const assets = Object.keys(bundle).filter((name) => name.startsWith("assets/"));
        // The Bitsocial client only works online and is most of the app's weight. The service worker
        // keeps it after the first use instead of downloading it for everyone who reads some code.
        const offline = new Set();
        const pending = Object.values(bundle).filter((chunk) => chunk.type === "chunk" && chunk.isEntry);
        while (pending.length) {
          const chunk = pending.pop();
          if (chunk?.type !== "chunk" || offline.has(chunk.fileName)) continue;
          if (ONLINE.test(chunk.facadeModuleId ?? "")) continue;
          offline.add(chunk.fileName);
          for (const kind of ["importedAssets", "importedCss"])
            for (const name of chunk.viteMetadata?.[kind] ?? []) offline.add(name);
          for (const name of [...chunk.imports, ...chunk.dynamicImports]) pending.push(bundle[name]);
        }
        const online = new Set();
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk" || offline.has(chunk.fileName)) continue;
          const { importedAssets = [], importedCss = [] } = chunk.viteMetadata ?? {};
          for (const name of [chunk.fileName, ...importedAssets, ...importedCss])
            if (!offline.has(name)) online.add(name);
        }
        this.emitFile({
          type: "asset",
          fileName: "site-assets.json",
          source: JSON.stringify({ assets, online: [...online].sort() }),
        });
      },
    },
    {
      name: "gitcommons-content-policy",
      apply: "build",
      transformIndexHtml: {
        order: "post",
        handler: (html) =>
          html.replace(
            /<meta charset="[^"]*"\s*\/?>/i,
            (charset) =>
              charset +
              '\n    <meta http-equiv="Content-Security-Policy" content="' +
              contentPolicy(html) +
              '">',
          ),
      },
    },
    {
      // Link previews need the share image at a stable absolute URL; crawlers read the rest.
      name: "gitcommons-seo",
      apply: "build",
      generateBundle() {
        const files = {
          [SHARE_IMAGE]: readFileSync("design/social/" + SHARE_IMAGE),
          "robots.txt": robotsTxt(),
          "sitemap.xml": sitemapXml(new Date().toISOString().slice(0, 10)),
          "llms.txt": llmsTxt(),
        };
        for (const [fileName, source] of Object.entries(files))
          this.emitFile({ type: "asset", fileName, source });
      },
    },
  ],
  optimizeDeps: { rolldownOptions: { transform: { inject } } },
  resolve: {
    alias: {
      "node-fetch": "isomorphic-fetch",
      assert: "assert",
      buffer: "buffer",
      events: "events",
      process: "process",
      stream: "stream-browserify",
      "node:stream": "stream-browserify",
      util: "util/",
    },
  },
  define: {
    global: "globalThis",
    __MAINTAINERS__: JSON.stringify(maintainerKeys()),
    __MIRRORS__: "[]",
    __PUBLIC_PROJECTS__: existsSync(".public-projects/catalog.json")
      ? readFileSync(".public-projects/catalog.json", "utf8")
      : "{}",
    __dirname: '""',
  },
  build: { target: "esnext", rolldownOptions: { transform: { inject } } },
}));
