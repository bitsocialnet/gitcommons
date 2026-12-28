// Two loopback origins keep the contributor and maintainer in distinct
// browser stores. The ordinary build never includes this entry or tracker.
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build, preview } from "vite";
import { loopback } from "./loopback.js";

export async function demo() {
  const outDir = await mkdtemp(join(tmpdir(), "gitcommons-review-"));
  const origins = [];
  const servers = [];
  const { tracker, local } = await loopback((origin) => origins.includes(origin));
  const repo = "workshop-" + randomBytes(4).toString("hex") + "/grove";
  async function close() {
    for (const peer of tracker.clients) peer.terminate();
    tracker.close();
    await Promise.all(servers.map((server) => server.close()));
    await rm(outDir, { recursive: true, force: true });
  }
  try {
    let wrapped = false;
    await build({
      logLevel: "error",
      build: { outDir },
      define: {
        "import.meta.env.PROD": "false",
        "import.meta.env.VITE_FORGE_RPC_URL": JSON.stringify("off"),
        __PUBLIC_PROJECTS__: "{}",
      },
      plugins: [
        {
          name: "local-review",
          enforce: "pre",
          transformIndexHtml: {
            order: "pre",
            handler: () =>
              [
                '<!doctype html><html lang="en"><meta charset="utf-8">',
                '<meta name="viewport" content="width=device-width,initial-scale=1">',
                '<link rel="icon" href="data:,"><title>GitCommons · Local review</title>',
                '<body style="margin:0"><div id="guide"></div><div id="root"></div>',
                '<script type="module" src="/scripts/review-demo-client.js"></script></body></html>',
              ].join(""),
          },
          // Override only peer discovery in this build. Use the usual data channels.
          resolveId(source, importer) {
            if (source === "@trystero-p2p/torrent" && importer !== "\0local-tracker")
              return "\0local-tracker";
          },
          load(id) {
            if (id !== "\0local-tracker") return;
            wrapped = true;
            return (
              'import {joinRoom as join} from "@trystero-p2p/torrent";' +
              "export const joinRoom=(options,room)=>join({...options,relayConfig:{urls:[" +
              JSON.stringify(local) +
              "]},rtcConfig:{iceServers:[]}},room);"
            );
          },
        },
      ],
    });
    if (!wrapped) throw new Error("The isolated tracker could not be installed.");
    for (const role of ["maintainer", "contributor"]) {
      const server = await preview({
        build: { outDir },
        preview: {
          host: "127.0.0.1",
          port: 0,
          open: false,
          cors: false,
          headers: {
            "Content-Security-Policy":
              "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob: " +
              local +
              "; frame-ancestors 'none'",
          },
        },
        plugins: [
          {
            name: "review-role",
            configurePreviewServer(server) {
              server.middlewares.use("/role.json", (req, res) => {
                res.setHeader("Content-Type", "application/json");
                res.setHeader("Cache-Control", "no-store");
                res.end(
                  JSON.stringify({ repo, role, peer: origins[role === "maintainer" ? 1 : 0] }),
                );
              });
            },
          },
        ],
      });
      servers.push(server);
      origins.push(new URL(server.resolvedUrls.local[0]).origin);
    }
    return { owner: origins[0] + "/", tracker: local, close };
  } catch (e) {
    await close();
    throw e;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { owner, close } = await demo();
  console.log("Open the maintainer tab:", owner);
  console.log("Choose Open contributor tab to try both roles. Ctrl+C stops the local demo.");
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, async () => {
      await close();
      process.exit(0);
    });
}
