// Intermediate diagnostic export only. Use pack.mjs for DecorationPack/1.
// node tooling/winter.mjs authoring <output> [chromium-executable] [dark|light]
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { collect } from "./paper.mjs";

// Bundle the existing authoring components in memory. No app server, build
// directory, Vite config, live renderer, network or user browser profile.
const entry = `
  import {createRoot} from "react-dom/client";
  import {flushSync} from "react-dom";
  import "./seasonal.css";
  import {sleigh} from "./themes/christmas-and-new-year/scenes";
  import {ToastRim} from "./themes/christmas-and-new-year/trims";
  import {Corner} from "./themes/christmas-and-new-year/corner";
  import "./themes/christmas-and-new-year/theme.css";
  flushSync(() => createRoot(document.body).render(<>
    <div id="sleigh" className="seasonal-scene" style={{width:360,height:34,
      "--seasonal-scene-duration":sleigh.durationMs+"ms"}}>
      <sleigh.Art intensity={Number(getComputedStyle(document.body).getPropertyValue("--seasonal-intensity"))}/>
    </div>
    <div id="rim" style={{width:128,height:9}}><ToastRim/></div>
    <div data-seasonal-shell="chat" style={{width:430,height:170,
      "--app-sidebar-outer-width":"430px","--spacing-app-panel-gutter-bottom":"0px"}}>
      <span className="christmas-paper christmas-midnight"><Corner sky="bursts"/></span>
    </div>
  </>));
  document.querySelector(".kit-corner-piece").id = "corner";
`;

export async function studio(app, executablePath) {
  const root = resolve(app);
  const require = createRequire(join(root, "package.json"));
  const { build } = require("vite");
  const id = join(
    root,
    "src/shared/seasonal/visuals/winter-probe.tsx",
  ).replaceAll("\\", "/");
  const result = await build({
    root,
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: "error",
    resolve: { alias: { "@": join(root, "src") } },
    plugins: [
      {
        name: "winter-probe",
        resolveId(source) {
          if (source.replaceAll("\\", "/") === id) return id;
        },
        load(source) {
          if (source === id) return entry;
        },
      },
    ],
    build: {
      write: false,
      minify: false,
      cssMinify: false,
      lib: {
        entry: id,
        name: "WinterProbe",
        formats: ["iife"],
        fileName: "probe",
      },
    },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const output = (Array.isArray(result) ? result[0] : result).output;
  const css = output.find((file) => file.fileName.endsWith(".css")).source;
  const code = output.find((file) => file.type === "chunk").code;
  const browser = await require("playwright-core").chromium.launch({
    executablePath,
  });
  async function original(deviceScaleFactor, palette = "dark", intensity = 1) {
    if (
      !["light", "dark"].includes(palette) ||
      !Number.isFinite(intensity) ||
      intensity < 0 ||
      intensity > 1
    )
      throw Error("Invalid winter settings");
    const page = await browser.newPage({
      viewport: { width: 500, height: 240 },
      deviceScaleFactor,
      offline: true,
    });
    await page.setContent(`<!doctype html><html data-theme="${palette}">
      <style>${css}
        body {margin:0; --seasonal-intensity:${intensity}; --seasonal-play-state:paused}
        body > div {position:relative;overflow:hidden}
        .kit-corner-piece {transition:none}
      </style><body class="seasonal-layer"></body></html>`);
    await page.evaluate(code);
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        a.pause();
        a.currentTime = 0;
      }
    });
    return page;
  }
  return { browser, original };
}

export async function compile(studio, dir, palette = "dark") {
  const density = 3;
  const page = await studio.original(density, palette);
  try {
    const { size, drawings, curves } = await page.evaluate(collect);
    if (
      !drawings.sleigh.sceneDuration ||
      !drawings.sleigh.root.children.some(
        (child) =>
          child.response === "puppet" &&
          child.children.some((part) => part.tracks),
      ) ||
      !drawings.corner.root.children.some((child) => child.tracks)
    )
      throw Error("Missing motion in winter sources");
    await page.setViewportSize(size);
    // Let Chromium paint the repacked leaves at the atlas viewport before
    // capturing. A resize and a compositor capture can share a frame.
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      if (document.getAnimations().length) throw Error("Atlas is still moving");
    });
    const png = await page.screenshot({ omitBackground: true });
    const json = JSON.stringify({ density, curves, drawings }, (_, value) => {
      if (typeof value !== "number") return value;
      if (!Number.isFinite(value)) throw Error("Invalid numeric data");
      return value;
    });
    if (dir) {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "paper.png"), png, { flag: "wx" });
      await writeFile(join(dir, "winter.json"), json, { flag: "wx" });
    }
    console.log(
      `Atlas ${size.width * density}x${size.height * density}, ${png.length} PNG bytes, ${json.length} JSON bytes`,
    );
    return {
      png,
      json,
      width: size.width * density,
      height: size.height * density,
    };
  } finally {
    await page.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [, , app, dir, executable, palette] = process.argv;
  if (!app || !dir)
    throw Error("Expected <app> <output> [chromium-executable] [dark|light]");
  const session = await studio(app, executable);
  try {
    await compile(session, dir, palette);
  } finally {
    await session.browser.close();
  }
}
