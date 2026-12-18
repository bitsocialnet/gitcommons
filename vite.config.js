import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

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
    nodePolyfills({
      protocolImports: true,
      include: ["crypto", "stream", "util", "buffer", "events", "process"],
    }),
  ],
  resolve: { alias: { "node-fetch": "isomorphic-fetch" } },
  define: { __MIRRORS__: "[]", __dirname: '""' },
  build: { target: "esnext" },
}));
