import { fileURLToPath } from "node:url";
import { build } from "vite";
import { chromium } from "playwright-core";
import { moonMaxWidth } from "./geometry.mjs";

export async function resizeSurface(page, { windowWidth, ...surface }) {
  await page.setViewportSize({ width: windowWidth, height: surface.height });
  await page.evaluate((box) => window.Winter.resize(box), surface);
}

// Run on an afterglow export page before prepare(). The sheet viewport
// changes during rasterization. Preserve the selected sky inside its SVG.
export async function pinCornerMoon(page, windowWidth) {
  await page.setViewportSize({ ...page.viewportSize(), width: windowWidth });
  await page.evaluate((expected) => {
    const moon = document.querySelector("#strip .christmas-corner-moon");
    if (!moon) throw Error("Missing afterglow corner moon");
    moon.style.removeProperty("display");
    const display = getComputedStyle(moon).display;
    if ((display !== "none") !== expected)
      throw Error("Afterglow media query changed");
    moon.style.display = display;
  }, windowWidth < moonMaxWidth);
}

export async function studio() {
  const root = fileURLToPath(new URL("../../../authoring/", import.meta.url));
  const entry = fileURLToPath(new URL("./stage.tsx", import.meta.url));
  const [{ output }] = await build({
    root,
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      write: false,
      cssMinify: false,
      lib: { entry, name: "Winter", formats: ["iife"], fileName: "winter" },
    },
  });
  const css = output.find((o) => o.fileName.endsWith(".css")).source;
  const code = output.find((o) => o.type === "chunk").code;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  async function original(stage, scheme, intensity = 1, deviceScaleFactor = 1) {
    const page = await browser.newPage({
      offline: true,
      deviceScaleFactor,
      viewport: { width: 1440, height: 900 },
    });
    await page.setContent(`<!doctype html><style>${css}
      body {margin:0;--app-sidebar-outer-width:430px}
      section {position:relative;overflow:clip;width:2300px;height:1300px}
      #strip {width:430px;height:183px}
      .kit-piece,.kit-corner-piece {transition:none}
    </style><body class="seasonal-layer"></body>`);
    await page.addScriptTag({ content: code });
    await page.evaluate(
      (args) => window.Winter.draw(...args),
      [stage, scheme, intensity],
    );
    return page;
  }
  return { original, browser };
}
