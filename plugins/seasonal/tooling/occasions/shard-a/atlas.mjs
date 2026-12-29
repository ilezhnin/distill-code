import { crc32, deflateSync, inflateSync } from "node:zlib";
import assert from "node:assert/strict";
import { mapTrack } from "../../motion.mjs";
import { collect } from "../../paper.mjs";
import { prepare, measure } from "./measure.mjs";

export async function analyze(source, mode) {
  const { page, boxes, scenes } = source;
  const { names, card } = await page.evaluate(prepare, { boxes, mode });
  const { curves, groups, tracks } = await page.evaluate(collect, null);
  assert.equal(names.length, groups.length);
  let index = 0;
  const motions = groups.map((group, i) =>
    group.map(({ count, rest }) => {
      const result = {};
      if (rest) result.base = rest;
      if (count)
        result.tracks = Array.from({ length: count }, () =>
          mapTrack(tracks[index++], names[i]),
        );
      return result;
    }),
  );
  assert.equal(index, tracks.length);
  return {
    ...(await page.evaluate(measure, { boxes, mode, motions, scenes })),
    curves,
    card,
  };
}

// Use the lowest free skyline. No crop overlaps another tile.
export function arrange(tiles, width = 1024, height = 890) {
  const sheets = [];
  for (const tile of tiles
    .map((t, index) => ({ ...t, index }))
    .sort((a, b) => b.height - a.height || b.width - a.width)) {
    const { width: w, height: h, index } = tile;
    assert(w <= width && h <= height, JSON.stringify(tile));
    let best;
    for (const sheet of sheets) {
      for (const { u } of sheet.starts) {
        if (u + w > width) continue;
        let v = 0;
        for (let i = u; i < u + w; i++) v = Math.max(v, sheet.sky[i]);
        if (v + h <= height && (!best || v < best.v)) best = { u, v, sheet };
      }
    }
    if (!best) {
      const sheet = {
        sky: new Uint16Array(width),
        starts: [{ u: 0 }],
        placements: [],
        width: 0,
        height: 0,
      };
      sheets.push(sheet);
      best = { sheet, u: 0, v: 0 };
    }
    const { u, v, sheet } = best;
    sheet.sky.fill(v + h, u, u + w);
    sheet.starts = sheet.starts.filter((p) => p.u <= u || p.u > u + w);
    sheet.starts.push({ u: u + w });
    sheet.width = Math.max(sheet.width, u + w);
    sheet.height = Math.max(sheet.height, v + h);
    sheet.placements.push({ u, v, index });
  }
  return sheets;
}
// Keep the decoded input sheets inside Chromium. Trim empty borders and
// share identical painted tiles between surfaces at their native densities.
async function harvest({ encoded, placements, tiles, density }) {
  const raw = await fetch(`data:image/png;base64,${encoded}`);
  const bmp = await createImageBitmap(await raw.blob());
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  window.sprites ??= new Map();
  const sprites = window.sprites;
  const result = [];
  for (const { index, u, v } of placements) {
    const { width, height, name } = tiles[index];
    const w = width * density,
      h = height * density;
    const { data } = ctx.getImageData(u * density, v * density, w, h);
    let l = w,
      t = h,
      r = -1,
      b = -1;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (!data[(y * w + x) * 4 + 3]) continue;
        l = Math.min(l, x);
        r = Math.max(r, x);
        t = Math.min(t, y);
        b = Math.max(b, y);
      }
    if (r < 0) throw Error(`Empty tile ${name} ${index}`);
    const left = Math.max(0, Math.floor(l / density) - 1);
    const top = Math.max(0, Math.floor(t / density) - 1);
    const tile = document.createElement("canvas");
    tile.width =
      (Math.min(width, Math.ceil((r + 1) / density) + 1) - left) * density;
    tile.height =
      (Math.min(height, Math.ceil((b + 1) / density) + 1) - top) * density;
    tile
      .getContext("2d")
      .drawImage(c, -(u + left) * density, -(v + top) * density);
    const dataUrl = tile.toDataURL();
    if (!sprites.has(dataUrl)) sprites.set(dataUrl, { id: sprites.size, tile });
    result.push({
      index,
      left,
      top,
      id: sprites.get(dataUrl).id,
      width: tile.width,
      height: tile.height,
      density,
    });
  }
  return result;
}

function render({ placements, width, height }) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  const ctx = c.getContext("2d");
  const items = Array.from(window.sprites.values());
  for (const { u, v, index } of placements)
    ctx.drawImage(items[index].tile, u, v);
  return c.toDataURL().split(",")[1];
}

function png(encoded) {
  const bytes = Buffer.from(encoded, "base64");
  const chunks = [bytes.subarray(0, 8)];
  for (let i = 8; i < bytes.length; ) {
    const next = i + 12 + bytes.readUInt32BE(i);
    if (
      ["IHDR", "IDAT", "IEND"].includes(bytes.toString("ascii", i + 4, i + 8))
    )
      chunks.push(bytes.subarray(i, next));
    i = next;
  }
  const compressed = deflateSync(
    inflateSync(
      Buffer.concat(chunks.slice(2, -1).map((b) => b.subarray(8, -4))),
    ),
    { level: 6 },
  );
  const data = Buffer.alloc(compressed.length + 12);
  data.writeUInt32BE(compressed.length);
  data.write("IDAT", 4);
  compressed.copy(data, 8);
  data.writeUInt32BE(crc32(data.subarray(4, -4)), data.length - 4);
  return Buffer.concat([chunks[0], chunks[1], data, chunks.at(-1)]);
}

export async function raster(page, data, prefix) {
  const { tiles } = data;
  await page.setViewportSize({ width: 1300, height: 1150 });
  const cuts = [],
    unique = [];
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setDefaultBackgroundColorOverride", {
    color: { r: 0, g: 0, b: 0, a: 0 },
  });
  // Capture a whole light in one pass. Paper and puppets retain 3x sampling.
  for (const density of [1, 3]) {
    const batch = tiles
      .map((tile, index) => ({ ...tile, index }))
      .filter((t) => t.density === density);
    for (const { width, height, placements: local } of arrange(
      batch,
      1120,
      1024,
    )) {
      const placements = local.map((p) => ({
        ...p,
        index: batch[p.index].index,
      }));
      await page.evaluate(async (list) => {
        window.placeTiles(list);
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }, placements);
      const { data: encoded } = await session.send("Page.captureScreenshot", {
        format: "png",
        clip: { x: 0, y: 0, width, height, scale: density },
      });
      for (const cut of await page.evaluate(harvest, {
        encoded,
        placements,
        tiles,
        density,
      })) {
        cuts[cut.index] = cut;
        unique[cut.id] = cut;
      }
    }
  }
  const images = [],
    resources = new Map(),
    sources = [];
  const variants = [];
  for (let width = 1860; width <= 3600; width += 60) {
    if (unique.some((t) => t.width > width)) continue;
    for (
      let height = 1080;
      height <= Math.min(3450, 4800000 / width);
      height += 60
    ) {
      if (unique.every((t) => t.height <= height))
        variants.push(arrange(unique, width, height));
    }
  }
  assert(variants.length, "No valid atlas layout");
  const cost = (sheets) =>
    sheets.reduce((s, item) => s + item.width * item.height, 0);
  const sheets = variants.sort((a, b) => cost(a) - cost(b))[0];
  for (const { width, height, placements } of sheets) {
    const id = prefix + images.length;
    images.push({ id, width, height });
    resources.set(
      id,
      png(await page.evaluate(render, { width, height, placements })),
    );
    for (const { index, u, v } of placements) {
      const { width, height } = unique[index];
      sources[index] = { image: id, source: [u, v, width, height] };
    }
  }
  function apply(node) {
    if (node.kind === "image") {
      const cut = cuts[node.image];
      node.x += cut.left;
      node.y += cut.top;
      Object.assign(node, sources[cut.id], {
        width: cut.width / cut.density,
        height: cut.height / cut.density,
      });
    } else node.children.forEach(apply);
  }
  for (const node of Object.values(data.drawings)) apply(node);
  for (const p of data.pieces) {
    apply(p.root);
    if (p.edge) apply(p.edge);
  }
  for (const wind of data.winds)
    for (const path of wind.paths) path.faces.forEach(apply);
  return { images, resources };
}
