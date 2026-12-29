// node tooling/occasions/shard-d/index.mjs OUTPUT
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { readVisual } from "../../../build/pack.mjs";
import { addForeground } from "../foreground.mjs";
import { assemble } from "../../winter/index.mjs";
import { extract } from "./capture.mjs";
import { slots } from "./layout.mjs";
import { scenes } from "./scenes.mjs";
import { compact } from "./sheets.mjs";
import { occasions, studio } from "./studio.mjs";

export function finish(id, parts) {
  const { pack, images } = assemble(id, parts, new Map());
  function merge(list, key) {
    const result = new Map();
    for (const item of list) {
      const name = item[key];
      if (!result.has(name)) result.set(name, item);
      else {
        const entry = result.get(name);
        if (!item.layers) Object.assign(entry, item);
        else {
          assert.equal(entry.durationMs, item.durationMs);
          entry.layers.push(...item.layers);
        }
      }
    }
    return [...result.values()];
  }
  pack.slots = merge(pack.slots, "slot");
  pack.scenes = merge(pack.scenes, "id");
  assert.equal(pack.slots.length, 11);
  assert.equal(pack.scenes.length, 2);
  for (const image of images.keys()) assert(image.startsWith(`${id}-`));
  addForeground(pack);
  return { pack, images };
}

export async function compile(draw, id) {
  assert(occasions.includes(id));
  const parts = [];
  for (const scheme of ["dark", "light"]) {
    const data = await extract(draw, id, scheme);
    compact(data);
    parts.push(
      { ...data, slots: slots({ ...data, id }) },
      await scenes(draw, id, scheme),
    );
  }
  return finish(id, parts);
}

export function save(output, { pack, images }) {
  const paper = join(output, "decorations/paper");
  for (const folder of ["packs", "images"])
    mkdirSync(join(paper, folder), { recursive: true });
  for (const [id, bytes] of images)
    writeFileSync(join(paper, "images", `${id}.png`), bytes, { flag: "wx" });
  writeFileSync(join(paper, "packs", `${pack.id}.json`), JSON.stringify(pack), {
    flag: "wx",
  });
  return readVisual(output, pack.id);
}

// Keep SVG filters on a single raster worker and avoid reusing partially
// painted tiles after the switch from layout to atlas coordinates.
export function launch() {
  return chromium.launch({
    executablePath: process.env.CHROMIUM,
    args: [
      "--num-raster-threads=1",
      "--disable-partial-raster",
      // A single tile covers even a padded 960px sheet at 3x. Otherwise
      // Skia can round a filtered edge differently on a tile boundary.
      "--default-tile-width=3072",
      "--default-tile-height=3328",
      "--disable-gpu",
    ],
  });
}

if (import.meta.main) {
  const output = process.argv[2];
  assert(output);
  const browser = await launch();
  try {
    const draw = await studio(browser);
    for (const id of occasions) {
      const { stats } = save(output, await compile(draw, id));
      console.log(id, stats.bytes, stats.pixels, stats.nodes);
    }
  } finally {
    await browser.close();
  }
}
