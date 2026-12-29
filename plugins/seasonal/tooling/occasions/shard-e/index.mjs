import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { readVisual } from "../../../build/pack.mjs";
import { mapTrack } from "../../motion.mjs";
import { collect } from "../../paper.mjs";
import { addForeground } from "../foreground.mjs";
import { assemble } from "../../winter/index.mjs";
import { showSheet } from "../../winter/F/atlas.mjs";
import { compact, encode, scan } from "./atlas.mjs";
import { inventory, packSheets, prepare } from "./capture.mjs";
import { validate } from "../../validate.mjs";
import { layers } from "./layers.mjs";
import { mounts, occasions, studio } from "./studio.mjs";

import { crc32, deflateSync, inflateSync } from "node:zlib";

function chunk(type, bytes) {
  const result = Buffer.alloc(12 + bytes.length);
  result.writeUInt32BE(bytes.length);
  result.write(type, 4);
  bytes.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}

// Chromium encodes canvas snapshots for speed. Keep the exact scanlines,
// including their filter bytes, with the archive's normal compression.
function compress(png) {
  const parts = [];
  let at = 33;
  while (at < png.length - 12) {
    const length = png.readUInt32BE(at);
    assert.equal(png.toString("ascii", at + 4, at + 8), "IDAT");
    parts.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  return Buffer.concat([
    png.subarray(0, 33),
    chunk("IDAT", deflateSync(inflateSync(Buffer.concat(parts)), { level: 9 })),
    png.subarray(at),
  ]);
}

async function palette(browser, render, id, scheme) {
  const page = await browser.newPage({
    offline: true,
    viewport: { width: 1100, height: 1000 },
  });
  try {
    const scenes = await render(page, scheme);
    const targets = await page.evaluate(prepare, mounts(id, scenes));
    const { curves, tracks, groups } = await page.evaluate(collect, null);
    assert.equal(targets.length, groups.length);
    let i = 0;
    const motions = groups.map((group, j) =>
      group.map(({ count, rest }) => {
        const item = {};
        if (rest) item.base = rest;
        if (count)
          item.tracks = Array.from({ length: count }, () =>
            mapTrack(tracks[i++], `${id}/${targets[j]}`),
          );
        return item;
      }),
    );
    assert.equal(i, tracks.length);
    await page.evaluate(inventory, { motions, boxes: mounts(id, scenes) });
    const prefix = `${id}-${scheme[0]}`;
    const sheets = await page.evaluate(packSheets, prefix);
    const resources = new Map();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });
    for (const { id, width, height, scale } of sheets) {
      await page.evaluate(showSheet, id);
      const { data: encoded } = await cdp.send("Page.captureScreenshot", {
        format: "png",
        clip: { x: 0, y: 0, width, height, scale },
      });
      await page.evaluate(scan, { id, encoded });
    }
    const data = await page.evaluate(compact, prefix);
    const { images } = data;
    const part = layers(id, data, scheme, curves, scenes);
    for (const [i, image] of images.entries()) {
      resources.set(
        image.id,
        compress(Buffer.from(await page.evaluate(encode, i), "base64")),
      );
    }
    return { images, resources, curves, ...part };
  } finally {
    await page.close();
  }
}

export async function compile(browser, id) {
  const render = await studio(id);
  const dark = await palette(browser, render, id, "dark");
  const light = await palette(browser, render, id, "light");
  const { pack, images } = assemble(id, [dark, light], new Map());
  for (const key of ["scenes", "slots"]) {
    const items = pack[key].splice(pack[key].length / 2);
    items.forEach((item, i) => {
      assert.equal(item.id ?? item.slot, pack[key][i].id ?? pack[key][i].slot);
      pack[key][i].layers.push(...item.layers);
    });
  }
  pack.slots.push({ slot: "toast-card", dark: dark.card, light: light.card });
  addForeground(pack);
  const body = Buffer.from(JSON.stringify(pack));
  const stats = validate(JSON.parse(body), images);
  assert.equal(pack.slots.length, 11);
  assert.equal(stats.bytes, body.length);
  return { body, images };
}

// node tooling/occasions/shard-e/index.mjs OUTPUT_ROOT [--compare]
if (import.meta.main) {
  assert(
    process.argv[2] && (!process.argv[3] || process.argv[3] === "--compare"),
    "Expected output root and optional --compare",
  );
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    for (const id of occasions) {
      try {
        const { body, images } = await compile(browser, id);
        const root = process.argv[2];
        const dir = join(root, "decorations/paper");
        for (const sub of ["packs", "images"])
          mkdirSync(join(dir, sub), { recursive: true });
        for (const [key, bytes] of [...images]
          .map(([k, v]) => [`images/${k}.png`, v])
          .concat([[`packs/${id}.json`, body]])) {
          const file = join(dir, key);
          if (process.argv.includes("--compare"))
            assert(bytes.equals(readFileSync(file)), `${key} changed`);
          else writeFileSync(file, bytes, { flag: "wx" });
        }
        const { stats } = readVisual(root, id);
        console.log(
          id,
          images.size,
          "images",
          stats.pixels,
          "pixels",
          stats.nodes,
          "nodes",
          process.argv.includes("--compare") ? "identical" : "written",
        );
      } catch (e) {
        process.exitCode = 1;
        console.log(id, String(e.stack).slice(0, 600));
      }
    }
  } finally {
    await browser.close();
  }
}
