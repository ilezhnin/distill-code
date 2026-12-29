import assert from "node:assert/strict";
import { capture } from "../../winter/O/capture.mjs";

// Try several widths offline and retain the least expensive rectangular cover.
function layout(tiles, width) {
  const sheets = [];
  function add(tile, sheet) {
    const { width: w, height: h } = tile;
    const cell = sheet.free
      .filter((f) => f.w >= w && f.h >= h)
      .sort((a, b) => a.y - b.y || a.x - b.x)[0];
    if (!cell) return false;
    const { x, y } = cell;
    sheet.boxes.push({ ...tile, x, y });
    sheet.height = Math.max(sheet.height, y + h);
    sheet.width = Math.max(sheet.width, x + w);
    const next = [];
    for (const f of sheet.free) {
      const right = f.x + f.w,
        bottom = f.y + f.h;
      if (right <= x || bottom <= y || f.x >= x + w || f.y >= y + h) {
        next.push(f);
        continue;
      }
      if (f.x < x) next.push({ ...f, w: x - f.x });
      if (f.y < y) next.push({ ...f, h: y - f.y });
      if (right > x + w) next.push({ ...f, x: x + w, w: right - x - w });
      if (bottom > y + h) next.push({ ...f, y: y + h, h: bottom - y - h });
    }
    sheet.free = next.filter(
      (a, i) =>
        !next.some(
          (b, j) =>
            i !== j &&
            a.x >= b.x &&
            a.y >= b.y &&
            a.x + a.w <= b.x + b.w &&
            a.y + a.h <= b.y + b.h &&
            (i > j || a.w < b.w || a.h < b.h),
        ),
    );
    return true;
  }
  for (const tile of tiles) {
    if (sheets.some((s) => add(tile, s))) continue;
    const sheet = {
      width: 0,
      height: 0,
      boxes: [],
      free: [
        {
          x: 0,
          y: 0,
          w: width,
          h: Math.min(1365, Math.floor(8388608 / 9 / width)),
        },
      ],
    };
    if (!add(tile, sheet)) return null;
    sheets.push(sheet);
  }
  return { sheets, area: sheets.reduce((n, s) => n + s.width * s.height, 0) };
}

export function packTiles(tiles) {
  const items = tiles
    .map((tile, index) => ({ ...tile, index }))
    .sort((a, b) => b.height - a.height || b.width - a.width);
  const best = Array.from({ length: 35 }, (_, i) => layout(items, 550 + 23 * i))
    .filter(Boolean)
    .sort((a, b) => a.area - b.area)[0];
  assert(best, "Cannot fit artwork");
  return best;
}

function arrange(boxes) {
  for (const { e, left, top, index } of window.tiles) {
    const tile = boxes.find((b) => b.index === index);
    if (!tile) {
      e.style.display = "none";
      continue;
    }
    const { x, y, width, height, factor } = tile;
    Object.assign(e.style, {
      display: "block",
      left: `${x - left / factor}px`,
      top: `${y - top / factor}px`,
      transformOrigin: "0 0",
      scale: String(1 / factor),
      clipPath: e.matches(".lunar-flash")
        ? getComputedStyle(e).clipPath
        : "polygon(" +
          [
            [0, 0],
            [width, 0],
            [width, height],
            [0, height],
          ]
            .map(([u, v]) => `${left + u * factor}px ${top + v * factor}px`)
            .join(",") +
          ")",
    });
  }
  for (const { e, index, left, top } of window.tiles) {
    const tile = boxes.find((t) => t.index === index);
    if (!tile) continue;
    const r = e.getBoundingClientRect();
    if (
      Math.abs(r.x + left / tile.factor - tile.x) > 0.1 ||
      Math.abs(r.y + top / tile.factor - tile.y) > 0.1
    )
      throw Error(
        "Atlas shift: " +
          e.getAttribute("class") +
          " " +
          JSON.stringify([index, r.x, r.y, left, top, tile]),
      );
  }
}

export async function raster(page, tiles, prefix) {
  const { sheets } = packTiles(tiles);
  const images = [],
    resources = new Map();
  for (const [i, { width, height, boxes }] of sheets.entries()) {
    const id = `${prefix}-${i}`;
    images.push({ id, width: 3 * width, height: 3 * height });
    for (const b of boxes)
      Object.assign(tiles[b.index], {
        image: id,
        source: [b.x, b.y, b.width, b.height].map((n) => 3 * n),
      });
    await page.setViewportSize({ width, height: height + 100 });
    await page.evaluate(arrange, boxes);
    resources.set(id, await capture(page, { width, height }, 3));
  }
  return { images, resources };
}
