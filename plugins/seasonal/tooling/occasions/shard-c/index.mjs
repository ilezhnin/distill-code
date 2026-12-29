// node tooling/occasions/shard-c/index.mjs OUTPUT_ROOT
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
import { collect } from "../../paper.mjs";
import { mapTrack } from "../../motion.mjs";
import { addForeground } from "../foreground.mjs";
import { assemble } from "../../winter/index.mjs";
import { validate } from "../../validate.mjs";
import { layouts, names, studio } from "./studio.mjs";
import { prepare, measure } from "./capture.mjs";
import { drawingSlots } from "./layout.mjs";
import { raster } from "./atlas.mjs";

const eases = new Map(Object.keys(EASE).map((k) => [easeCss(k), k]));
// Store the middle pose of the score, before the exit. Scene playback
// still belongs to the host, which suppresses it entirely in reduced motion.
function still(track, curves) {
  assert(!track.loop && !track.delayMs && track.direction === "normal");
  const keys = track.keys.map(([offset, , ...values], i) => {
    const c = i ? curves[track.keys[i - 1][1]] : "linear";
    const css = Array.isArray(c) ? `cubic-bezier(${c.join(", ")})` : c;
    const ease = c === "hold" ? "cut" : eases.get(css);
    assert(ease, `Unsupported scene ease ${css}`);
    return [offset, values, ease];
  });
  return valueAt(keys, 0.5);
}

async function palette(browser, render, name, scheme) {
  const page = await browser.newPage({
    offline: true,
    deviceScaleFactor: 3,
    viewport: { width: 1200, height: 800 },
  });
  try {
    const boxes = layouts(name);
    const { slots, scenes } = await render(page, scheme, boxes);
    assert.deepEqual(
      new Set(slots),
      new Set(boxes.filter((b) => b.slot).map((b) => b.slot)),
    );
    const { targets, card } = await page.evaluate(prepare, boxes);
    const { groups, curves, tracks } = await page.evaluate(collect, null);
    assert.equal(targets.length, groups.length);
    let at = 0;
    const motions = groups.map((g, i) =>
      g.map(({ count, rest }) => {
        const [target, scene] = targets[i];
        const base = { ...rest };
        const mapped = Array.from({ length: count }, () => {
          const track = mapTrack(tracks[at++], `${name}/${target}`);
          if (scene && !track.loop) {
            const values = still(track, curves);
            track.fields.forEach((k, j) => {
              base[k] = values[j];
            });
          }
          return track;
        });
        return {
          ...(mapped.length && { tracks: mapped }),
          ...(Object.keys(base).length && { base }),
        };
      }),
    );
    assert.equal(at, tracks.length);
    const data = await page.evaluate(measure, { motions, boxes, scenes });
    const fragment = {
      curves,
      slots: drawingSlots(name, data, scheme, card),
      scenes: scenes.map((s, i) => ({
        ...s,
        layers: [
          {
            when: { scheme },
            width: 360,
            height: 34,
            anchor: [0, 1],
            fit: "fixed",
            root: data.puppets[i],
          },
        ],
      })),
    };
    Object.assign(
      fragment,
      await raster(page, data.tiles, `${name}-${scheme}`),
    );
    const seen = new Set();
    function bind(node) {
      if (seen.has(node)) return;
      seen.add(node);
      if (node.kind === "image") {
        const { image, source } = data.tiles[node.tile];
        delete node.tile;
        Object.assign(node, { image, source });
      } else node.children.forEach(bind);
    }
    for (const item of [...fragment.slots, ...fragment.scenes])
      for (const layer of item.layers ?? []) bind(layer.root);
    return fragment;
  } finally {
    await page.close();
  }
}

export async function compile(browser, name) {
  const render = await studio(name);
  const parts = [];
  for (const scheme of ["dark", "light"])
    parts.push(await palette(browser, render, name, scheme));
  const { pack, images } = assemble(name, parts, new Map());
  for (const key of ["slots", "scenes"]) {
    const n = pack[key].length / 2;
    const light = pack[key].splice(n);
    for (const [i, item] of pack[key].entries()) {
      const other = light[i];
      assert.equal(item.slot ?? item.id, other.slot ?? other.id);
      if (item.layers) item.layers.push(...other.layers);
      else item.light = other.light;
    }
  }
  assert.equal(pack.slots.length, 11);
  assert.equal(pack.scenes.length, 2);
  addForeground(pack);
  const bytes = Buffer.from(JSON.stringify(pack));
  validate(JSON.parse(bytes), images);
  return { bytes, images };
}

export async function save(browser, root, name) {
  const dir = join(root, "decorations/paper");
  const { bytes, images } = await compile(browser, name);
  for (const sub of ["packs", "images"])
    mkdirSync(join(dir, sub), { recursive: true });
  for (const [id, png] of images)
    writeFileSync(join(dir, "images", `${id}.png`), png, { flag: "wx" });
  writeFileSync(join(dir, "packs", `${name}.json`), bytes, { flag: "wx" });
  return readVisual(root, name);
}

// Use one raster thread so the same antialiased pixels reach each atlas.
export function launch() {
  return chromium.launch({
    executablePath: process.env.CHROMIUM,
    args: [
      "--num-raster-threads=1",
      "--disable-partial-raster",
      "--disable-gpu",
      "--run-all-compositor-stages-before-draw",
    ],
  });
}

if (import.meta.main) {
  const browser = await launch();
  try {
    for (const name of names) {
      const { stats } = await save(browser, process.argv[2], name);
      console.log(name, JSON.stringify(stats));
    }
  } finally {
    await browser.close();
  }
}
