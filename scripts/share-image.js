// Renders the link-preview image and the Apple touch icon from the built app, so the
// preview reuses the real hero illustration, fonts and colors.
// Run after `corepack yarn build`: `node scripts/share-image.js`. Needs Chrome or CHROMIUM_PATH.
import { readFile, mkdir } from "node:fs/promises";
import { chromium } from "playwright-core";
import { preview } from "vite";

const out = "design/social";
const tagline =
  "Peer-to-peer Git repositories, Radicle projects and Bitsocial communities. Free software that runs in your browser.";

const server = await preview({ preview: { host: "127.0.0.1", port: 0, open: false } });
const browser = await chromium.launch(
  process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: "chrome" },
);
try {
  await mkdir(out, { recursive: true });
  const logo = await readFile("design/logo/gitcommons-logo-on-light.svg", "utf8");
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => localStorage.setItem("gitcommons.theme", "light"));
  await page.goto(server.resolvedUrls.local[0]);
  // index.html carries a static copy of the home page; wait until React has replaced it.
  await page.waitForFunction(
    () => !document.querySelector("[data-prerender]") && document.querySelector(".landing .valley"),
  );
  await page.evaluate(
    ({ logo, tagline }) => {
      const style = document.createElement("style");
      style.textContent = `
        body > #root > :not(.landing):not(main), header, .landing > :not(.landscape) { display: none !important; }
        .landscape { height: 630px; border: 0; }
        .landscape .wrap { max-width: none; margin: 0; padding: 0 72px; height: 100%; }
        .intro { box-sizing: border-box; height: 100%; padding: 60px 0 54px; display: flex; flex-direction: column; }
        .intro h1 { font-size: 78px; line-height: 1.02; max-width: 620px; margin: 0 0 22px; }
        .intro > p:first-of-type { font-size: 25px; line-height: 1.4; max-width: 500px; margin: 0; }
        .intro .actions, .intro .intro-note { display: none !important; }
        .share-logo { margin-bottom: 36px; }
        .share-logo svg { display: block; height: 42px; width: auto; }
        .share-url { font-size: 22px; font-weight: 600; color: var(--green); margin: auto 0 0; }
      `;
      document.head.append(style);
      const intro = document.querySelector(".landing .intro");
      const brand = document.createElement("div");
      brand.className = "share-logo";
      brand.innerHTML = logo;
      intro.prepend(brand);
      intro.querySelector("p").textContent = tagline;
      const url = document.createElement("p");
      url.className = "share-url";
      url.textContent = "gitcommons.org";
      intro.append(url);
    },
    { logo, tagline },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: out + "/gitcommons-share.png", type: "png" });

  const icon = await browser.newPage({ viewport: { width: 180, height: 180 }, deviceScaleFactor: 1 });
  const square = await readFile("design/logo/gitcommons-app-icon-square.svg", "utf8");
  await icon.setContent(
    `<style>html,body{margin:0}svg{display:block;width:180px;height:180px}</style>${square}`,
  );
  await icon.screenshot({ path: out + "/apple-touch-icon.png", type: "png" });
  for (const file of ["gitcommons-share.png", "apple-touch-icon.png"])
    console.log(file, (await readFile(out + "/" + file)).length, "bytes");
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
