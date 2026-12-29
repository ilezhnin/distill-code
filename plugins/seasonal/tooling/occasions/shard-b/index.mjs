// node tooling/occasions/shard-b/index.mjs OUTPUT_ROOT
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import {
  EASE,
  easeCss,
  valueAt,
} from "../../../authoring/scripts/seasonal-scenes/keys.mjs";
import { readVisual } from "../../../build/pack.mjs";
import { addForeground } from "../foreground.mjs";
import { assemble } from "../../winter/index.mjs";
import { measure, raster } from "./capture.mjs";
import { atmosphere } from "./layout.mjs";
import { repack } from "./pack.mjs";
import { occasions, studio } from "./studio.mjs";

const eases = new Map(Object.keys(EASE).map((name) => [easeCss(name), name]));
function still(n, curves, at) {
  for (const t of n.tracks ?? []) {
    if (t.loop) continue;
    const keys = t.keys.map(([offset, , ...values], i) => {
      const c = i ? curves[t.keys[i - 1][1]] : "linear";
      const css = Array.isArray(c) ? `cubic-bezier(${c.join(", ")})` : c;
      const ease = c === "hold" ? "cut" : eases.get(css);
      assert(ease, `Unknown scene ease ${css}`);
      return [offset, values, ease];
    });
    const values = valueAt(keys, (at - t.delayMs) / t.durationMs);
    n.base ??= {};
    t.fields.forEach((f, i) => {
      n.base[f] = values[i];
    });
  }
  for (const child of n.children ?? []) still(child, curves, at);
}
async function palette(draw, id, scheme) {
  const data = await measure(draw, id, scheme);
  const { page, curves, sheets, card } = data;
  try {
    const slots = atmosphere(data, scheme),
      scenes = [];
    for (const {
      slot,
      side,
      when,
      root,
      width,
      height,
      id: scene,
      durationMs,
    } of data.trim) {
      if (durationMs) {
        still(root, curves, durationMs / 2);
        scenes.push({
          id: scene,
          durationMs,
          layers: [
            {
              when: { scheme },
              width: 360,
              height: 34,
              fit: "fixed",
              anchor: [0, 1],
              root,
            },
          ],
        });
        continue;
      }
      const scale = slot === "avatar" || slot === "toast-emblem";
      const layer = {
        when: { scheme, ...when },
        width,
        height,
        fit: scale ? "contain" : side === "run" ? "stretch" : "fixed",
        anchor: scale ? [0.5, 0.5] : [side === "right" ? 1 : 0, 1],
        root,
      };
      if (slot === "sidebar-rim" && side === "left")
        layer.edgeFade = { rightPx: 32, belowWidth: 380, mode: "shrink" };
      slots[slot] ??= [];
      slots[slot].push(layer);
    }
    const list = Object.entries(slots).map(([slot, layers]) => ({
      slot,
      layers,
    }));
    const { resources } = await raster(page, sheets);
    return {
      slots: list,
      scenes,
      card,
      curves,
      ...repack(list, scenes, resources, `${id}-${scheme[0]}`),
    };
  } finally {
    await page.close();
  }
}
export async function compile(draw, id) {
  assert(occasions.includes(id));
  const dark = await palette(draw, id, "dark");
  const light = await palette(draw, id, "light");
  const { pack, images } = assemble(id, [dark, light], new Map());
  for (const key of ["slots", "scenes"]) {
    const entries = new Map();
    for (const item of pack[key]) {
      const label = item.slot ?? item.id;
      const previous = entries.get(label);
      if (previous) {
        assert.equal(previous.durationMs, item.durationMs);
        previous.layers.push(...item.layers);
      } else entries.set(label, item);
    }
    pack[key] = [...entries.values()];
  }
  pack.slots.push({ slot: "toast-card", dark: dark.card, light: light.card });
  addForeground(pack);
  return { pack, images };
}
export async function run(emit) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
    // Keep subpixel SVG coverage stable across independent atlas renders.
    args: [
      "--num-raster-threads=1",
      "--disable-partial-raster",
      "--disable-gpu",
    ],
  });
  try {
    const draw = await studio(browser);
    for (const id of occasions) await emit(id, await compile(draw, id));
  } finally {
    await browser.close();
  }
}
if (import.meta.main) {
  const root = process.argv[2];
  const dir = join(root, "decorations/paper");
  for (const name of ["packs", "images"])
    mkdirSync(join(dir, name), { recursive: true });
  await run((id, { pack, images }) => {
    for (const [name, bytes] of images)
      writeFileSync(join(dir, "images", `${name}.png`), bytes, { flag: "wx" });
    writeFileSync(join(dir, "packs", `${id}.json`), JSON.stringify(pack), {
      flag: "wx",
    });
    console.log(id, JSON.stringify(readVisual(root, id).stats));
  });
}
