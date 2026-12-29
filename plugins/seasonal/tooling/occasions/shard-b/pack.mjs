import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PNG } from "playwright-core/lib/utilsBundle";

// Discard empty borders after rendering the paper, including transparent
// regions in the SVG viewBoxes. Keep the grid in whole logical pixels.
function crop(bitmap, [x, y, w, h]) {
  let l = w,
    r = -1,
    t = h,
    b = -1;
  for (let j = 0; j < h; j++) {
    let p = 4 * ((j + y) * bitmap.width + x) + 3;
    for (let i = 0; i < w; i++, p += 4)
      if (bitmap.data[p]) {
        l = Math.min(l, i);
        r = Math.max(r, i);
        t = Math.min(t, j);
        b = Math.max(b, j);
      }
  }
  if (r < 0) return null;
  const left = Math.max(0, Math.floor(l / 3) - 1);
  const top = Math.max(0, Math.floor(t / 3) - 1);
  const width = Math.min(w / 3, Math.ceil((r + 1) / 3) + 1) - left;
  const height = Math.min(h / 3, Math.ceil((b + 1) / 3) + 1) - top;
  const png = new PNG({ width: width * 3, height: height * 3 });
  PNG.bitblt(
    bitmap,
    png,
    x + left * 3,
    y + top * 3,
    png.width,
    png.height,
    0,
    0,
  );
  return { left, top, width, height, png };
}

function place(tiles, width) {
  const sheets = [];
  for (const tile of tiles) {
    const w = tile.width + 1,
      h = tile.height + 1;
    if (w > width) return null;
    let best;
    for (const sheet of sheets) {
      for (const x of sheet.starts) {
        if (x + w > width) continue;
        let y = 0;
        for (let i = x; i < x + w; i++) y = Math.max(y, sheet.line[i]);
        if (y + h > Math.min(1365, Math.floor(5400000 / 9 / width))) continue;
        if (!best || y < best.y) best = { x, y, sheet };
      }
      if (best) break;
    }
    if (!best) {
      const sheet = {
        starts: new Set([0]),
        line: new Uint16Array(width),
        parts: [],
        height: 0,
        width: 0,
      };
      best = { x: 0, y: 0, sheet };
      sheets.push(sheet);
    }
    const { x, y, sheet } = best;
    sheet.parts.push({ tile, x, y });
    sheet.width = Math.max(sheet.width, x + w);
    sheet.height = Math.max(sheet.height, y + h);
    sheet.line.fill(y + h, x, x + w);
    for (const start of sheet.starts)
      if (start > x && start < x + w) sheet.starts.delete(start);
    sheet.starts.add(x + w);
  }
  return {
    sheets,
    cost: sheets.reduce((n, s) => n + s.width * s.height * 9, 0),
  };
}

export function repack(slots, scenes, resources, prefix) {
  const cache = new Map(),
    unique = new Map();
  const sheets = new Map(
    Array.from(resources, ([id, bytes]) => [id, PNG.sync.read(bytes)]),
  );
  const seen = new Set();
  function trim(n) {
    if (seen.has(n)) return true;
    seen.add(n);
    if (n.kind === "group") {
      n.children = n.children.filter(trim);
      return n.children.length > 0;
    }
    const key = [n.image, ...n.source].join("/");
    if (!cache.has(key)) cache.set(key, crop(sheets.get(n.image), n.source));
    const tile = cache.get(key);
    if (!tile) return false;
    const { width, height, left, top, png } = tile;
    const hash = `${width}-${createHash("sha256").update(png.data).digest("hex")}`;
    if (!unique.has(hash)) unique.set(hash, { width, height, png, refs: [] });
    unique.get(hash).refs.push(n);
    const step = (n.width * 3) / n.source[2];
    n.x += left * step;
    n.y += top * step;
    if (n.pivot) n.pivot = [n.pivot[0] - left, n.pivot[1] - top];
    n.width = width * step;
    n.height = height * step;
    return true;
  }
  // Field elements may share a source object between multiple placements.
  const roots = [...slots, ...scenes].flatMap((s) => s.layers ?? []);
  for (const l of roots) {
    l.root = structuredClone(l.root);
    assert(trim(l.root), `Empty ${JSON.stringify(l.when)}`);
  }
  const tiles = [...unique.values()].sort(
    (a, b) => b.height - a.height || b.width - a.width,
  );
  let best;
  for (const order of [
    tiles,
    tiles.toSorted((a, b) => b.width - a.width),
    tiles.toSorted((a, b) => b.height * b.width - a.height * a.width),
  ])
    for (let width = 650; width <= 1060; width += 3) {
      const result = place(order, width);
      if (result && (!best || best.cost > result.cost)) best = result;
    }
  const images = [],
    out = new Map();
  for (const sheet of best.sheets) {
    const image = {
      id: `${prefix}-${images.length}`,
      width: sheet.width * 3,
      height: sheet.height * 3,
    };
    const bitmap = new PNG({ ...image });
    bitmap.data.fill(0);
    for (const { x, y, tile } of sheet.parts) {
      const { png } = tile;
      PNG.bitblt(png, bitmap, 0, 0, png.width, png.height, x * 3, y * 3);
      for (const n of tile.refs) {
        n.image = image.id;
        n.source = [x * 3, y * 3, png.width, png.height];
      }
    }
    out.set(image.id, PNG.sync.write(bitmap));
    images.push(image);
  }
  return { images, resources: out };
}
