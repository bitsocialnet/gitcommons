import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { mirrorMiddleware } from "./scripts/mirror-api.js";

function mountMirror(server) {
  server.middlewares.use(mirrorMiddleware(server.config.root));
}

export default defineConfig({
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
      ],
    },
  },
  plugins: [
    {
      name: "local-radicle-reader",
      configureServer: mountMirror,
      configurePreviewServer: mountMirror,
    },
    nodePolyfills({
      protocolImports: true,
      include: ["crypto", "stream", "util", "buffer", "events", "process"],
    }),
  ],
  resolve: { alias: { "node-fetch": "isomorphic-fetch" } },
  define: { __dirname: '""' },
  build: { target: "esnext" },
});
