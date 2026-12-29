// Keep every connected drawing intact. Even an exact shared crop
// boundary is a visible joint after a fractional transform.
export async function scan({ id, encoded }) {
  const source = await createImageBitmap(
    await (await fetch(`data:image/png;base64,${encoded}`)).blob(),
  );
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  source.close();
  for (const tile of window.tiles.filter((t) => t.el.dataset.sheet === id)) {
    const [x, y, w, h] = tile.cell.source;
    const { data } = ctx.getImageData(x, y, w, h);
    let l = w,
      t = h,
      r = 0,
      b = 0;
    for (let v = 0; v < h; v++) {
      for (let u = 0; u < w; u++) {
        if (!data[(v * w + u) * 4 + 3]) continue;
        if (u < l) l = u;
        if (u >= r) r = u + 1;
        if (v < t) t = v;
        if (v >= b) b = v + 1;
      }
    }
    if (l >= r || t >= b)
      throw Error(`Empty artwork ${tile.el.getAttribute("class")}`);
    l = Math.max(0, l - 2);
    t = Math.max(0, t - 2);
    r = Math.min(w, r + 2);
    b = Math.min(h, b + 2);
    tile.rect = {
      l,
      t,
      w: r - l,
      h: b - t,
      pixels: ctx.getImageData(x + l, y + t, r - l, b - t),
    };
  }
  canvas.width = 0;
}

export function compact(prefix) {
  const tiles = window.tiles;
  const rects = tiles.map((t) => t.rect);
  const sheets = [];
  rects.sort((a, b) => b.h - a.h || b.w - a.w);
  // Try shelf widths against the actual drawing sizes. Keeping whole
  // sprites on a shelf avoids seams without paying for many empty rows.
  function arrange(limit) {
    const rows = [];
    for (const rect of rects) {
      let row = rows.find((r) => r.w + rect.w <= limit);
      if (!row) {
        row = { w: 0, h: rect.h, items: [] };
        rows.push(row);
      }
      row.items.push(rect);
      row.w += rect.w;
    }
    rows.sort((a, b) => b.w - a.w);
    const pages = [];
    for (const row of rows) {
      let page = pages.at(-1);
      if (
        !page ||
        page.height + row.h > 4096 ||
        page.width * (page.height + row.h) > 2800000
      ) {
        page = { width: row.w, height: 0, rows: [] };
        pages.push(page);
      }
      page.rows.push(row);
      page.height += row.h;
    }
    return {
      pages,
      area: pages.reduce((sum, p) => sum + p.width * p.height, 0),
    };
  }
  let best;
  for (
    let limit = Math.max(...rects.map((r) => r.w));
    limit <= 3072;
    limit += 8
  ) {
    const next = arrange(limit);
    if (!best || next.area < best.area) best = next;
  }
  for (const { width, height, rows } of best.pages) {
    const sheet = {
      width,
      height,
      id: `${prefix}-${sheets.length}`,
      items: [],
    };
    sheets.push(sheet);
    let y = 0;
    for (const row of rows) {
      let x = 0;
      for (const rect of row.items) {
        rect.source = [x, y, rect.w, rect.h];
        rect.image = sheet.id;
        sheet.items.push(rect);
        x += rect.w;
      }
      y += row.h;
    }
  }
  const bySource = new Map(tiles.map((t) => [t.cell.source, t.rect]));
  function place(node) {
    const r = bySource.get(node.source);
    const [, , w, h] = node.source;
    const dx = (r.l * node.width) / w,
      dy = (r.t * node.height) / h;
    if (node.pivot) {
      node.pivot[0] -= dx;
      node.pivot[1] -= dy;
    }
    node.x += dx;
    node.y += dy;
    node.width *= r.w / w;
    node.height *= r.h / h;
    node.source = r.source;
    node.image = r.image;
  }
  function walk(item) {
    if (!item || typeof item !== "object") return;
    if (item.kind === "image") place(item);
    else {
      for (const child of Object.values(item)) walk(child);
    }
  }
  walk(window.plan);
  window.sheets = sheets;
  return {
    ...window.plan,
    images: sheets.map(({ id, width, height }) => ({ id, width, height })),
  };
}

export function encode(index) {
  const { width, height, items } = window.sheets[index];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  for (const {
    source: [x, y],
    pixels,
  } of items)
    ctx.putImageData(pixels, x, y);
  return canvas.toDataURL("image/png").split(",")[1];
}
