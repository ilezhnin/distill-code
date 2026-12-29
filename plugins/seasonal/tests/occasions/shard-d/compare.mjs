// node tests/occasions/shard-d/compare.mjs OUTPUT HOST EMPTY_PREVIEW_DIRECTORY
import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { build, normalizePath } from "vite";
import { chromium } from "playwright-core";
import { readVisual } from "../../../build/pack.mjs";
import {
  studio,
  occasions,
} from "../../../tooling/occasions/shard-d/studio.mjs";

const { PNG } = createRequire(import.meta.url)(
  "playwright-core/lib/utilsBundle",
);
const [output, host, preview] = process.argv.slice(2);
const root = join(host, "src/shared/decorations");
const { parsePack } = await import(pathToFileURL(join(root, "contract.ts")));
const entry = normalizePath(join(root, "visuals/compare.ts"));
const result = await build({
  root,
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: "error",
  plugins: [
    {
      name: "compare-host",
      resolveId(s) {
        if (normalizePath(s) === entry) return entry;
      },
      load(id) {
        if (id === entry)
          return `
export {Painter} from './paint'
export {drawing,matches} from './layout'
export {cardPaint} from './card'`;
      },
    },
  ],
  build: {
    write: false,
    lib: { entry, formats: ["iife"], name: "Host", fileName: "host" },
  },
});
const code = (Array.isArray(result) ? result[0] : result).output.find(
  (f) => f.type === "chunk",
).code;
const slots = [
  ["sidebar-rim", 430, 9, 10],
  ["chat-rim", 1220, 9, 10],
  ["chat-hang", 1220, 17],
  ["composer", 540, 9, 17],
  ["avatar", 160, 160],
  ["avatar", 36, 36],
  ["toast-rim", 180, 9],
  ["toast-emblem", 28, 28],
  ["toast-card", 356, 74],
  ["sidebar-rim", 300, 9, 10],
  ["chat-rim", 920, 9, 10],
  ["chat-hang", 920, 17],
  ["chat-rim", 957, 9, 10],
  ["chat-hang", 957, 17],
  ["chat-rim", 859, 9, 10],
  ["chat-hang", 1076, 17],
  ["composer", 240, 9, 17],
  ["sidebar-rim", 379, 9, 10],
  ["avatar", 72, 72],
  ["avatar", 73, 73],
].map(([slot, width, height, rise = 0], i) => ({
  id: `art${i}`,
  slot,
  width,
  height,
  rise,
}));
const views = [
  {
    id: "home",
    slot: "shell-background",
    view: "home",
    width: 1650,
    height: 860,
    insetLeft: 236,
  },
  { id: "chat", slot: "chat-background", width: 1800, height: 860 },
  { id: "strip", slot: "shell-corner", view: "chat", width: 430, height: 240 },
  ...slots,
];
function mount({ list, pack, scheme }) {
  const painter = new window.Host.Painter();
  const rows = [];
  let y = 0;
  const width = Math.max(...list.map((t) => t.width));
  const px = (v) => `${v}px`;
  document.body.style.background = scheme === "dark" ? "#191921" : "#f6f5f2";
  for (const item of list) {
    const {
      id,
      slot,
      view,
      width: w,
      height: h,
      rise = 0,
      insetLeft = 0,
    } = item;
    const box = {
      scheme,
      width: w,
      height: h,
      rise,
      view,
      clear: view === "home",
      insetLeft,
      availableWidth: w - insetLeft,
      availableHeight: h,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
    };
    const artwork =
      slot === "scene"
        ? pack.scenes.find((s) => s.id === id)
        : pack.slots.find((s) => s.slot === slot);
    const original = document.getElementById(id);
    const total = rise + h - (rise === 10 ? 1 : 0);
    const holder = document.createElement("aside");
    Object.assign(holder.style, {
      position: "absolute",
      left: "0",
      top: px(y),
      width: px(w),
      height: px(total),
      overflow: "hidden",
    });
    document.body.append(holder);
    holder.append(
      slot === "scene" || original.hasAttribute("data-seasonal-slot")
        ? original.parentElement
        : original,
    );
    Object.assign(original.style, {
      top: px(rise),
      width: px(slot === "scene" ? Math.min(360, w) : w),
      height: px(h),
    });
    if (slot === "scene") {
      const wing = original.querySelector(".kit-ledge-wing");
      if (!wing || getComputedStyle(wing).display !== "none")
        throw Error("React did not hide the duplicate wing");
      // Mirror the player's data-behind-composer stacking rule.
      box.composer = true;
      const live = document.createElement("canvas");
      if (artwork.layers.some((l) => l.when.composer !== undefined))
        live.style.zIndex = "1";
      document.body.append(live);
      Object.assign(live.style, {
        position: "absolute",
        left: px(width),
        top: px(y + 8),
        width: px(w),
        height: "26px",
      });
      const composer = pack.slots.find((s) => s.slot === "composer");
      const area = { ...box, height: 9, rise: 17 };
      const layers = composer.layers.filter((l) =>
        window.Host.matches(l, area, "composer"),
      );
      rows.push({
        drawing: window.Host.drawing(live, "composer", area, layers, 1),
        artwork: composer,
      });
      box.width = Math.min(w, 360);
    }
    if (slot === "sidebar-rim") {
      holder.style.maskImage = getComputedStyle(original).maskImage;
      original.style.maskImage = "none";
    }
    if (view === "home")
      original.style.setProperty("--app-sidebar-outer-width", px(insetLeft));
    if (view === "home")
      original.style.setProperty("--app-sidebar-outer-height", px(h));
    if (slot === "chat-rim")
      original.style.clipPath =
        "polygon(0 -10px,calc(100% - 378px) -10px,calc(100% - 378px) 6px,100% 6px,100% 8px,0 8px)";
    const canvas = document.createElement(
      slot === "toast-card" ? "div" : "canvas",
    );
    document.body.append(canvas);
    Object.assign(canvas.style, {
      position: "absolute",
      left: px(width),
      top: px(y),
      width: px(box.width),
      height: px(total),
    });
    if (slot === "toast-card") {
      const { background, line } = window.Host.cardPaint(artwork[scheme]);
      canvas.style.background = background;
      const border = document.createElement("div");
      Object.assign(border.style, {
        position: "absolute",
        inset: "0",
        padding: "1px",
        background: line,
        mask: "linear-gradient(black 0 0) content-box exclude,linear-gradient(black 0 0)",
      });
      canvas.append(border);
    } else {
      const layers = artwork.layers.filter((l) =>
        window.Host.matches(l, box, slot),
      );
      const drawing = window.Host.drawing(canvas, slot, box, layers, 1);
      if (!drawing.nodes) throw Error(`Empty ${slot}`);
      rows.push({ drawing, artwork });
    }
    item.y = y;
    item.total = total;
    y += total + 5;
  }
  window.paintFrame = ({ still, phase }) => {
    const now = (artwork) =>
      artwork.durationMs
        ? artwork.durationMs * phase
        : artwork.slot === "toast-emblem"
          ? 820
          : 12345;
    for (const a of document.getAnimations()) {
      const scene = a.effect.target.closest(".seasonal-scene");
      const emblem = a.effect.target.closest(
        '[data-seasonal-slot="toast-emblem"]',
      );
      a.pause();
      a.currentTime = scene
        ? now(pack.scenes.find((s) => s.id === scene.id))
        : emblem
          ? 820
          : 12345;
    }
    for (const { drawing, artwork } of rows) {
      if (artwork.durationMs && phase === 0) continue;
      if (
        !painter.paint(
          drawing,
          window.images,
          pack.curves,
          1,
          still ? null : now(artwork),
        )
      )
        throw Error("Nothing painted");
    }
  };
  return { width, height: y, list };
}

async function compare(draw, id, scheme, pack, scene, narrow = false) {
  const { page } = await draw(id, scheme, scene ? null : slots, 1, scene);
  try {
    await page.setViewportSize({
      width: scene ? 1080 : 3600,
      height: scene ? 90 : 3020,
    });
    await page.addScriptTag({ content: code });
    await page.evaluate(() => {
      window.images = new Map();
    });
    for (const image of pack.images) {
      if (!image.id.includes(`-${scheme}-`)) continue;
      const base64 = readFileSync(
        join(output, "decorations/paper/images", `${image.id}.png`),
        "base64",
      );
      await page.evaluate(
        async ([id, data]) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          window.images.set(id, await createImageBitmap(image));
        },
        [image.id, base64],
      );
    }
    const list = scene
      ? pack.scenes.map(({ id }) => ({
          id,
          slot: "scene",
          width: narrow ? 240 : 540,
          height: 34,
        }))
      : narrow
        ? [
            { ...views[0], width: 1440, height: 1020, insetLeft: 300 },
            { ...views[1], width: 1040, height: 590 },
            ...views.slice(2),
          ]
        : views;
    const sheet = await page.evaluate(mount, { list, pack, scheme });
    const errors = [];
    let baseline;
    for (const phase of scene ? [0, 0.1, 0.4, 0.5, 0.7, 0.85] : [1, 0]) {
      const still = !scene && !phase;
      if (still) {
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.addStyleTag({
          content: "body * {animation:none!important}",
        });
      }
      await page.evaluate((args) => window.paintFrame(args), { still, phase });
      const png = await page.screenshot({
        clip: { x: 0, y: 0, width: 2 * sheet.width, height: sheet.height },
      });
      const { data, width, height } = PNG.sync.read(png);
      assert.equal(width, 2 * sheet.width);
      assert.equal(height, sheet.height);
      const name = [
        id,
        scheme,
        scene
          ? `combined-${narrow ? 240 : 540}-${phase * 100}`
          : (narrow ? "narrow-" : "") + (still ? "still" : "motion"),
      ].join("-");
      writeFileSync(join(preview, `${name}.png`), png, { flag: "wx" });
      if (scene && !phase) baseline = data;
      for (const item of sheet.list) {
        let delta = 0,
          change = 0;
        for (let y = item.y; y < item.y + item.total; y++)
          for (let x = 0; x < item.width; x++) {
            const i = (y * width + x) * 4;
            for (let c = i; c < i + 3; c++) {
              const other = c + 4 * sheet.width;
              const diff = data[c] - data[other];
              delta += Math.abs(diff);
              // Measure the scene's contribution independently of the
              // two trims' static SVG/canvas resampling differences.
              if (baseline)
                change += Math.abs(diff - (baseline[c] - baseline[other]));
            }
          }
        const channels = item.total * item.width * 3;
        if (scene && phase)
          errors.push(["scene", +(change / channels).toFixed(2)]);
        errors.push([
          scene ? "combined" : item.slot,
          +(delta / channels).toFixed(2),
        ]);
      }
    }
    return errors;
  } finally {
    await page.close();
  }
}
mkdirSync(preview);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const failures = [];
try {
  const draw = await studio(browser);
  for (const id of occasions) {
    const { content } = readVisual(output, id);
    const pack = parsePack(JSON.parse(content), id);
    for (const scheme of ["dark", "light"]) {
      const errors = [
        ...(await compare(draw, id, scheme, pack, false)),
        ...(await compare(draw, id, scheme, pack, false, true)),
        ...(await compare(draw, id, scheme, pack, true)),
        ...(await compare(draw, id, scheme, pack, true, true)),
      ];
      const peaks = {};
      const limits = {
        "shell-background": 2,
        "chat-background": 2,
        scene: 4,
        combined: 8,
      };
      for (const [slot, error] of errors) {
        peaks[slot] = Math.max(peaks[slot] ?? 0, error);
        if (!(error < (limits[slot] ?? 14)))
          failures.push({ id, scheme, slot, error });
      }
      console.log(id, scheme, errors.length, "peak MAE", JSON.stringify(peaks));
    }
  }
} finally {
  await browser.close();
}
assert.deepEqual(failures, []);
