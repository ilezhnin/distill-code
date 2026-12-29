import { fileURLToPath } from "node:url";
import { build } from "vite";
export const occasions = [
  "april-fools",
  "cosmonautics-day",
  "earth-day",
  "easter",
];
export function ornaments(id) {
  const boxes = [];
  function add(slot, width, height, side, when = {}, panel = width + 24) {
    boxes.push({
      id: `art${boxes.length}`,
      slot,
      width,
      height,
      side,
      when,
      panel,
    });
  }
  add("sidebar-rim", 430, 9, "left");
  add("sidebar-rim", 430, 9, "right", { minWidth: 380 });
  add("chat-rim", 1280, 9, "left");
  if (id === "earth-day") {
    add("chat-rim", 1100, 9, "right", { minWidth: 860, maxWidth: 1187 });
    add("chat-rim", 1200, 9, "right", { minWidth: 1187 });
  } else if (id !== "april-fools")
    add("chat-rim", 1280, 9, "right", { minWidth: 860 });
  add("chat-hang", 1200, 17);
  add("composer", 560, 9, "left");
  add("composer", 560, 9, "right");
  const large = 72 + 2 ** -46;
  add("avatar", 36, 36, null, { maxWidth: large });
  add("avatar", 160, 160, null, { minWidth: large });
  add("toast-rim", 330, 9);
  add("toast-emblem", 28, 28);
  add("toast-card", 356, 74);
  return boxes;
}
export async function bundle(entry, name) {
  const [{ output }] = await build({
    root: fileURLToPath(new URL("../../../authoring/", import.meta.url)),
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      write: false,
      cssMinify: false,
      lib: { entry, name, formats: ["iife"], fileName: name },
    },
  });
  return {
    code: output.find((o) => o.type === "chunk").code,
    css: output.find((o) => o.fileName.endsWith(".css"))?.source,
  };
}
export async function studio(browser) {
  const { css, code } = await bundle(
    fileURLToPath(new URL("stage.tsx", import.meta.url)),
    "Source",
  );
  return async (id, scheme, mode = "art", reduced = false, density = 1) => {
    const page = await browser.newPage({
      offline: true,
      deviceScaleFactor: density,
      viewport: { width: 1550, height: 920 },
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    const boxes = ornaments(id);
    await page.setContent(`<!doctype html><html data-theme="${scheme}"><style>${css}
 body{margin:0;--app-sidebar-outer-width:430px;--seasonal-intensity:1}
 section{position:relative;width:2600px;height:1300px;overflow:clip}
 #strip{width:430px;height:210px}
 .kit-piece,.kit-corner-piece{transition:none}
 .seasonal-scene{position:relative;width:360px;height:34px;overflow:hidden}
 </style><body class="seasonal-layer"></body></html>`);
    await page.addScriptTag({ content: code });
    const source = await page.evaluate(
      (args) => window.Source.draw(...args),
      [id, mode, boxes],
    );
    return { page, boxes, ...source };
  };
}
