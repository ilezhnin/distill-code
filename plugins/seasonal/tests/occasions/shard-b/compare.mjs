// node tests/occasions/shard-b/compare.mjs ROOT HOST CHECK_DIR
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { build, normalizePath } from "vite";
import { PNG } from "playwright-core/lib/utilsBundle";
import { readVisual } from "../../../build/pack.mjs";
import { pumpkinGlow } from "./pumpkin.mjs";
import {
  studio,
  occasions,
  boxes,
} from "../../../tooling/occasions/shard-b/studio.mjs";

const [root, host, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const base = normalizePath(join(host, "src/shared/decorations"));
const entry = `${base}/compare.ts`;
const [{ output }] = await build({
  root: host,
  configFile: false,
  envFile: false,
  publicDir: false,
  logLevel: "error",
  plugins: [
    {
      name: "player",
      resolveId(id) {
        if (normalizePath(id) === entry) return entry;
      },
      load(id) {
        if (id === entry)
          return `
 export {parsePack} from "./contract";
 export {drawing,matches} from "./visuals/layout";
 export {Painter} from "./visuals/paint";
 export {cardPaint} from "./visuals/card";
 `;
      },
    },
  ],
  build: {
    write: false,
    lib: { entry, name: "Player", formats: ["iife"], fileName: "player" },
  },
});
const code = output.find((o) => o.type === "chunk").code;
async function compare(draw, id, scheme, still, content) {
  const list = boxes(id).filter(
    (b) =>
      !["right", "run"].includes(b.side) ||
      b.slot === "composer-hang" ||
      b.slot === "toast-rim",
  );
  const intensity = still ? 0.5 : 1;
  const composer = list.find((b) => b.slot === "composer");
  const live = still
    ? []
    : [600, 400].map((width, i) => ({
        ...composer,
        width,
        id: `live${i}`,
      }));
  const { page, scenes } = await draw(
    id,
    scheme,
    [...list, ...live],
    intensity,
    1,
  );
  try {
    await page.addScriptTag({ content: code });
    const names = await page.evaluate(
      ({ id, raw, scheme }) => {
        const pack = window.Player.parsePack(JSON.parse(raw), id);
        window.pack = pack;
        window.bitmaps = new Map();
        return pack.images
          .filter((i) => i.id.startsWith(`${id}-${scheme[0]}-`))
          .map((i) => i.id);
      },
      { id, raw: content.toString(), scheme },
    );
    for (const name of names) {
      const bytes = readFileSync(
        join(root, "decorations/paper/images", `${name}.png`),
      );
      await page.evaluate(
        async ({ name, data }) => {
          const png = new Blob([Uint8Array.fromBase64(data)], {
            type: "image/png",
          });
          window.bitmaps.set(name, await createImageBitmap(png));
        },
        { name, data: bytes.toString("base64") },
      );
    }
    if (still) await page.emulateMedia({ reducedMotion: "reduce" });
    const w = still ? 1460 : 1440;
    await page.setViewportSize({ width: 2 * w, height: 2100 });
    const { areas, height } = await page.evaluate(
      ({ list, live, scenes, scheme, still, intensity, w }) => {
        const { drawing, matches, Painter, cardPaint } = window.Player;
        const { pack, bitmaps } = window;
        const painter = new Painter();
        const areas = [];
        document.body.style.background =
          scheme === "dark" ? "#20232b" : "#f1f2f6";
        const set = (el, x, y, width, height) =>
          Object.assign(el.style, {
            position: "absolute",
            top: `${y}px`,
            left: `${x}px`,
            width: `${width}px`,
            height: `${height}px`,
          });
        const add = (tag, x, y, width, height) => {
          const el = document.createElement(tag);
          document.body.append(el);
          set(el, x, y, width, height);
          return el;
        };
        const elapsed = still ? null : 7280;
        const sceneTime = pack.scenes.some((s) => s.id === "mending-mirror")
          ? scheme === "dark"
            ? 1780
            : 9280
          : scheme === "dark"
            ? 5220
            : 7280;
        const liveTime = 60100 + sceneTime;
        function pair(name, slot, x, y, width, height, view, clock = elapsed) {
          const original = document.getElementById(name);
          const rise =
            slot === "composer"
              ? 17
              : slot === "sidebar-rim" || slot === "chat-rim"
                ? 10
                : 0;
          const visible = height + rise - (rise === 10 ? 1 : 0);
          set(original, x, y + rise, width, height);
          original.style.clipPath = `inset(-${rise}px 0 ${rise === 10 ? 1 : 0}px)`;
          if (slot === "sidebar-rim") {
            // The horizontal fade belongs to the full visible strip. On
            // the inner 9px mount it would also hide the tops of the art.
            const strip = add("div", x, y, width, visible);
            strip.dataset.seasonalSlot = slot;
            original.removeAttribute("data-seasonal-slot");
            strip.append(original);
            set(original, 0, rise, width, height);
          }
          if (slot === "shell-corner")
            original.style.setProperty(
              "--app-sidebar-outer-width",
              `${width}px`,
            );
          const insetLeft = view === "home" ? 212 : 0;
          if (insetLeft)
            original.style.setProperty("--app-sidebar-outer-width", "212px");
          const item =
            slot === "scene"
              ? pack.scenes.find((s) => s.id === name)
              : pack.slots.find((s) => s.slot === slot);
          const box = {
            width,
            height,
            rise,
            scheme,
            view,
            viewportWidth: innerWidth,
            viewportHeight: innerHeight,
            insetLeft,
            availableWidth: width - insetLeft,
            availableHeight: height,
            clear: view === "home",
          };
          if (slot === "toast-card") {
            const { background, line } = cardPaint(item[scheme]);
            add("div", x + w, y, width, height).style.background = background;
            Object.assign(add("div", x + w, y, width, height).style, {
              background: line,
              mask: "linear-gradient(#000 0 0) content-box exclude,linear-gradient(#000 0 0)",
              padding: "1px",
              boxSizing: "border-box",
            });
          } else {
            const canvas = add("canvas", x + w, y, width, visible);
            const layers = item.layers.filter((l) => matches(l, box, slot));
            const d = drawing(canvas, slot, box, layers, intensity);
            if (!painter.paint(d, bitmaps, pack.curves, intensity, clock))
              throw Error(`Empty ${slot}`);
          }
          areas.push({
            name:
              slot === "scene"
                ? name
                : slot === "avatar"
                  ? `avatar-${width}`
                  : slot,
            x,
            y,
            width,
            height: visible,
          });
        }
        const h = still ? 980 : 900;
        pair("home", "shell-background", 0, 0, w, h, "home");
        pair("chat", "chat-background", 0, h, w, 560);
        pair("strip", "shell-corner", 0, h + 560, 430, 220, "chat");
        let y = h + 568;
        for (const b of list) {
          let x = 444,
            top = y;
          if (b.slot === "avatar") {
            x = b.width === 36 ? 12 : 64;
            top = h + 790;
          } else if (b.slot === "toast-card") {
            x = 255;
            top = h + 790;
          } else if (b.slot === "toast-rim") {
            x = 255;
            top = h + 874;
          } else if (b.slot === "toast-emblem") {
            x = 255;
            top = h + 894;
          } else y += b.height + (b.slot === "composer" ? 22 : 15);
          let width = Math.min(b.width, w - x);
          if (still && b.slot === "sidebar-rim") width = 348;
          if (still && b.slot === "chat-rim") width = 859;
          if (still && b.slot.startsWith("composer")) width = 318;
          pair(b.id, b.slot, x, top, width, b.height);
        }
        scenes.forEach(({ id }, i) => {
          const scene = document.getElementById(id);
          if (still) {
            scene.remove();
            return;
          }
          // The window clock keeps running while the scene clock starts
          // at zero. Paint in host DOM order and use the actual kit :has()
          // rules for the live React foreground and fallback visibility.
          const x = 650,
            top = h + 790 + i * 60;
          const { id: trim, width } = live[i];
          pair(trim, "composer", x, top + 8, width, 9, undefined, liveTime);
          areas.pop();
          pair(id, "scene", x, top, 360, 34, undefined, sceneTime);
          areas.at(-1).width = width;
          const surface = add("div", x, top, width, 34);
          surface.dataset.seasonalSlot = "composer";
          const art = document.getElementById(trim);
          art.className = "seasonal-surface-art";
          art.removeAttribute("data-seasonal-slot");
          surface.append(art, scene);
          set(art, 0, 25, width, 9);
          set(scene, 0, 0, 360, 34);
          if (
            getComputedStyle(scene.querySelector(".kit-ledge-wing")).display !==
            "none"
          )
            throw Error("React fallback wing still present");
        });
        for (const a of document.getAnimations()) {
          a.pause();
          const target = a.effect.target;
          a.currentTime =
            target.closest(".seasonal-scene") ||
            a.animationName === "lantern-gust"
              ? sceneTime
              : target.closest(".seasonal-surface-art")
                ? liveTime
                : (elapsed ?? 0);
        }
        return { areas, height: h + 959 };
      },
      { list, live, scenes, scheme, still, intensity, w },
    );
    const bytes = await page.screenshot({
      clip: { x: 0, y: 0, width: 2 * w, height },
    });
    const bitmap = PNG.sync.read(bytes);
    const errors = {};
    for (const area of areas) {
      let error = 0,
        signal = 0;
      for (let y = area.y; y < area.y + area.height; y++)
        for (let x = area.x; x < area.x + area.width; x++) {
          const index = (y * 2 * w + x) * 4;
          for (let i = 0; i < 3; i++) {
            const a = bitmap.data[index + i],
              b = bitmap.data[index + 4 * w + i];
            error += Math.abs(a - b);
            signal += Math.abs(
              a - (scheme === "dark" ? [32, 35, 43] : [241, 242, 246])[i],
            );
          }
        }
      errors[area.name] = Math.round((100 * error) / Math.max(signal, 1));
    }
    const file = `${id}-${scheme}${still ? "-still" : ""}`;
    writeFileSync(join(out, `${file}.png`), bytes);
    console.log(file, "error (% of React contrast)", JSON.stringify(errors));
    if (id === "halloween" && !still) {
      const peaks = await page.evaluate(pumpkinGlow, scheme);
      console.log(file, "peak horizontal step", peaks);
      for (const [view, peak] of Object.entries(peaks))
        assert(peak < 3, `${file} ${view}: horizontal line in pumpkin glow`);
    }
  } finally {
    await page.close();
  }
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const draw = await studio(browser);
  const names = new Set();
  for (const id of occasions) {
    const { content } = readVisual(root, id);
    const pack = JSON.parse(content);
    assert.equal(pack.scenes.length, 2);
    for (const image of pack.images) {
      assert(image.id.startsWith(`${id}-`) && !names.has(image.id));
      names.add(image.id);
    }
    for (const scheme of ["dark", "light"])
      for (const still of [false, true])
        await compare(draw, id, scheme, still, content);
  }
} finally {
  await browser.close();
}
