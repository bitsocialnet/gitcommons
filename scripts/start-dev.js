import { spawn } from "node:child_process";
import { offline } from "./offline.js";
import { ensureProjects } from "./projects.js";
import {
  appName,
  ensurePortlessProxy,
  fallbackHost,
  fallbackUrlHost,
  forwardChildExit,
  getLocalServerCommand,
  getPortlessAppName,
  isWindows,
  openInBrowser,
  portlessBin,
  portlessEnv,
  resolvePort,
  viteBin,
  viteEntry,
  waitForUrlReady,
} from "./local-server-utils.js";

const fallbackRequestedPort = Number(process.env.PORT) || 5173;

console.log(
  "Note: yarn start runs Vite/React in development mode. Use yarn build and yarn preview for production-like local checks.",
);

await ensureProjects();
await offline(".peer-app", true);

const command = getLocalServerCommand();
let args;
let publicUrl = null;

if (command === portlessBin) {
  ensurePortlessProxy();
  const routeName = getPortlessAppName();

  publicUrl = `https://${routeName}.localhost`;
  args = [routeName, "vite"];

  if (routeName !== appName) {
    console.log(`Starting Portless dev server at ${publicUrl}`);
  }
} else {
  const port = await resolvePort(fallbackRequestedPort);
  const fallbackUrl = `http://${fallbackUrlHost}:${port}`;

  args = ["--host", fallbackHost, "--port", String(port), "--strictPort"];

  if (process.env.PORTLESS !== "0") {
    console.warn(`portless unavailable on this platform, using vite directly on ${fallbackUrl}`);
  } else {
    console.log(`Starting Vite directly at ${fallbackUrl}`);
  }

  if (port !== fallbackRequestedPort) {
    console.log(`Preferred port ${fallbackRequestedPort} is busy, so this run will use ${fallbackUrl}.`);
  }
}

const [spawnCommand, spawnArgs] =
  isWindows && command === viteBin ? [process.execPath, [viteEntry, ...args]] : [command, args];
const child = spawn(spawnCommand, spawnArgs, {
  stdio: "inherit",
  env: command === portlessBin ? portlessEnv : process.env,
});

if (publicUrl && process.env.BROWSER !== "none") {
  waitForUrlReady(publicUrl, 30_000)
    .then(() => {
      console.log(`Opening ${publicUrl} in browser...`);
      openInBrowser(publicUrl);
    })
    .catch((error) => {
      console.warn(`Could not auto-open ${publicUrl}: ${error.message}`);
    });
}

forwardChildExit(child);
