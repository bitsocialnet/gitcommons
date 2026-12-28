import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { SHARE_IMAGE, llmsTxt, robotsTxt, sitemapXml } from "./scripts/seo.js";
import { maintainerKeys } from "./scripts/pilots.js";

/** Lazy screens that need the Bitsocial network. */
const ONLINE = /\/src\/(?:peers|composer|stats|accounts\/(?:sign-in|profile)|components\/bug-report-modal)\.tsx$/;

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
    nodePolyfills({
      protocolImports: true,
      include: ["crypto", "stream", "util", "buffer", "events", "process"],
    }),
  ],
  resolve: { alias: { "node-fetch": "isomorphic-fetch" } },
  define: {
    __MAINTAINERS__: JSON.stringify(maintainerKeys()),
    __MIRRORS__: "[]",
    __PUBLIC_PROJECTS__: existsSync(".public-projects/catalog.json")
      ? readFileSync(".public-projects/catalog.json", "utf8")
      : "{}",
    __dirname: '""',
  },
  build: { target: "esnext" },
}));
