import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "vite";

export const occasions = [
  "flock-anniversary",
  "flock-lantern-festival",
  "friday-the-13th",
  "halloween",
];

export function boxes(id) {
  const list = [];
  const add = (slot, width, height, when = {}, side) =>
    list.push({ slot, width, height, when, side, id: `box${list.length}` });
  add("sidebar-rim", 430, 9, {}, "left");
  add("sidebar-rim", 430, 9, { minWidth: 380 }, "right");
  if (id === "flock-anniversary") add("chat-rim", 360, 9, {}, "run");
  add("chat-rim", 1100, 9, {}, "left");
  add(
    "chat-rim",
    1100,
    9,
    { minWidth: id === "halloween" ? 940 : 860 },
    "right",
  );
  add("chat-hang", 1100, 17);
  add("composer", 600, 9, {}, "left");
  add("composer", 600, 9, {}, "right");
  if (id === "halloween") add("composer-hang", 600, 9, {}, "right");
  const large = 72 + 2 ** -46;
  add("avatar", 36, 36, { maxWidth: large });
  add("avatar", 160, 160, { minWidth: large });
  add("toast-rim", 356, 9, {}, id === "flock-anniversary" ? "right" : "left");
  add("toast-emblem", 28, 28);
  add("toast-card", 356, 74);
  return list;
}
export async function studio(browser) {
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
      lib: {
        entry: fileURLToPath(new URL("stage.tsx", import.meta.url)),
        name: "Stage",
        formats: ["iife"],
        fileName: "stage",
      },
    },
  });
  const css = output.find((f) => f.fileName.endsWith(".css")).source;
  const code = output.find((f) => f.type === "chunk").code;
  return async (id, scheme, list = boxes(id), intensity = 1, density = 3) => {
    const page = await browser.newPage({
      offline: true,
      deviceScaleFactor: density,
      viewport: { width: 960, height: 950 },
    });
    await page.setContent(`<!doctype html><html data-theme="${scheme}"><style>${css}
 body{margin:0;--app-sidebar-outer-width:430px}
 section{position:relative;overflow:clip;width:2900px;height:1300px}
 #strip{width:430px;height:300px}
 .kit-piece,.kit-corner-piece{transition:none}
 .seasonal-scene{position:relative;overflow:hidden;height:34px;width:360px}
 </style><body class="seasonal-layer"></body></html>`);
    await page.addScriptTag({ content: code });
    const { slots, scenes } = await page.evaluate(
      (args) => window.Stage.draw(...args),
      [id, list, intensity],
    );
    assert.deepEqual(
      slots.sort(),
      [...new Set(list.map((b) => b.slot))].sort(),
    );
    return { page, scenes, list };
  };
}
