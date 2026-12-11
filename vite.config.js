import { defineConfig } from "vite";
import { nodePolyfills } from "vite-plugin-node-polyfills";

export default defineConfig(({ command, isPreview }) => ({
  publicDir: command === "serve" && !isPreview ? ".snapshot" : false,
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
    nodePolyfills({
      protocolImports: true,
      include: ["crypto", "stream", "util", "buffer", "events", "process"],
    }),
  ],
  resolve: { alias: { "node-fetch": "isomorphic-fetch" } },
  define: { __dirname: '""' },
  build: { target: "esnext" },
}));
