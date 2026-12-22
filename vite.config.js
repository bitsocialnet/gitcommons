import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { SHARE_IMAGE, llmsTxt, robotsTxt, sitemapXml } from "./scripts/seo.js";
import { maintainerKeys } from "./scripts/pilots.js";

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
        this.emitFile({
          type: "asset",
          fileName: "site-assets.json",
          source: JSON.stringify(assets),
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
