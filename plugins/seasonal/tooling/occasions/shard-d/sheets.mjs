import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
const { PNG } = createRequire(import.meta.url)(
  "playwright-core/lib/utilsBundle",
);

// Rain streaks and glints can share a single SVG. Keep every mark and its
// offset, separating them only across two fully transparent CSS pixels.
function spans(ink, paper) {
  const ranges = [];
  let start = -1,
    last = -1;
  for (let i = 0; i < ink.length; i++) {
    if (!ink[i]) continue;
    if (paper && last >= 0 && i - last > 6) {
      ranges.push([start, last + 1]);
      start = -1;
    }
    if (start < 0) start = i;
    last = i;
  }
  if (last >= 0) ranges.push([start, last + 1]);
  return ranges;
}

function trim(png, x, y, width, height, paper) {
  const parts = [];
  function cut(left, top, w, h) {
    const rows = new Uint8Array(h);
    const columns = new Uint8Array(w);
    for (let j = 0; j < h; j++) {
      let i = 4 * ((y + top + j) * png.width + x + left) + 3;
      for (let k = 0; k < w; k++, i += 4) {
        if (png.data[i]) rows[j] = columns[k] = 1;
      }
    }
    const ys = spans(rows, paper);
    const xs = spans(columns, paper);
    assert(xs.length && ys.length, "Empty sprite");
    if (ys.length > 1) {
      for (const [a, b] of ys) cut(left, top + a, w, b - a);
    } else if (xs.length > 1) {
      for (const [a, b] of xs) cut(left + a, top, b - a, h);
    } else {
      const [[a, b]] = xs;
      const [[c, d]] = ys;
      parts.push({ dx: left + a, dy: top + c, w: b - a, h: d - c });
    }
  }
  cut(0, 0, width, height);
  return parts;
}

export function compact(data) {
  const items = new Map(),
    seen = new Set();
  const source = new Map(
    [...data.resources].map(([id, b]) => [id, PNG.sync.read(b)]),
  );
  function visit(node) {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);
    if (node.kind !== "image") {
      for (const child of Object.values(node)) visit(child);
      return;
    }
    const png = source.get(node.image);
    const [x, y, width, height] = node.source;
    const density = width / node.width;
    assert([1, 3].includes(density) && height === density * node.height);
    const parts = trim(png, x, y, width, height, density === 3);
    const children = parts.map(({ dx, dy, w, h }) => {
      const pixels = new PNG({ width: w, height: h });
      PNG.bitblt(png, pixels, x + dx, y + dy, w, h, 0, 0);
      const key = `${w}-${createHash("sha256").update(pixels.data).digest("hex")}`;
      if (!items.has(key)) items.set(key, { pixels, leaves: [] });
      const leaf = parts.length === 1 ? node : { kind: "image", x: 0, y: 0 };
      leaf.x += dx / density;
      leaf.y += dy / density;
      leaf.width = w / density;
      leaf.height = h / density;
      items.get(key).leaves.push(leaf);
      return leaf;
    });
    if (parts.length > 1) {
      delete node.image;
      delete node.width;
      delete node.height;
      delete node.source;
      node.kind = "group";
      node.children = children;
    }
  }
  for (const root of [data.pieces, data.winds, data.ornaments]) visit(root);
  data.resources.clear();
  data.images = [];
  const sorted = [...items.values()].sort(
    (a, b) => b.pixels.height - a.pixels.height,
  );
  // Choose the row width per palette. Two large cutouts side by side
  // can otherwise strand most of a row in the last atlas.
  let sheets,
    best = Infinity;
  for (let limit = 2048; limit <= 3072; limit += 64) {
    if (sorted.some((item) => item.pixels.width > limit)) continue;
    const candidate = [];
    for (const item of sorted) {
      const { width: w, height: h } = item.pixels;
      let sheet = candidate.find(
        (s) => s.rows.some((r) => r.x + w <= limit) || s.height + h <= 2048,
      );
      if (!sheet) {
        sheet = { rows: [], width: 0, height: 0 };
        candidate.push(sheet);
      }
      let row = sheet.rows.find((r) => r.x + w <= limit);
      if (!row) {
        row = { x: 0, y: sheet.height, items: [] };
        sheet.rows.push(row);
        sheet.height += h;
      }
      row.items.push({ ...item, x: row.x });
      row.x += w;
      sheet.width = Math.max(sheet.width, row.x);
    }
    const area = candidate.reduce((n, s) => n + s.width * s.height, 0);
    if (area < best) {
      best = area;
      sheets = candidate;
    }
  }
  assert(sheets, "Oversized crop");
  for (const [i, { width, height, rows }] of sheets.entries()) {
    const id = data.sheets[0].id.slice(0, -1) + i;
    const png = new PNG({ width, height });
    png.data.fill(0);
    for (const { y, items } of rows)
      for (const { x, pixels, leaves } of items) {
        const { width: w, height: h } = pixels;
        PNG.bitblt(pixels, png, 0, 0, w, h, x, y);
        for (const leaf of leaves)
          Object.assign(leaf, { image: id, source: [x, y, w, h] });
      }
    data.images.push({ id, width, height });
    data.resources.set(id, PNG.sync.write(png));
  }
}
