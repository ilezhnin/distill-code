import { afterEach, expect, it, vi } from "vitest";
import type { Layer, Picture } from "../contract";
import type { ActiveDecoration } from "../store";
import { Images } from "./images";
import { drawing } from "./layout";
import { Painter, releaseMipmaps } from "./paint";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Surface = ImageBitmap | HTMLCanvasElement;

// WebView2 uses the same four taps for every smoothing quality. Keep only
// alpha, with texel centres at half-integers and clamped texture edges.
function bilinear(source: Surface, pixels: Uint8Array, x: number, y: number) {
  const { width, height } = source;
  const u = Math.max(0, Math.min(width - 1, x - 0.5));
  const v = Math.max(0, Math.min(height - 1, y - 0.5));
  const left = Math.floor(u);
  const top = Math.floor(v);
  const row = (j: number) =>
    pixels[j * width + left] * (1 - (u - left)) +
    pixels[j * width + Math.min(left + 1, width - 1)] * (u - left);
  return Math.round(
    row(top) * (1 - (v - top)) + row(Math.min(top + 1, height - 1)) * (v - top),
  );
}

// Single, axis-aligned sprite. Rasterize all intermediate canvases and
// sample the target on a horizontal scanline through the uniform thread.
function fixture() {
  const target = document.createElement("canvas");
  Object.defineProperty(target, "currentCSSZoom", { value: 1 });
  const atlas = {
    width: 60,
    height: 204,
    close: vi.fn(),
  } as unknown as ImageBitmap;
  const data = new Uint8Array(atlas.width * atlas.height).fill(255);
  for (let y = 2; y < 202; y++) {
    const start = y * atlas.width + 2;
    data.fill(0, start, start + 26);
    data.fill(255, start + 12, start + 14);
    data.fill(0, start + 30, start + 56);
  }
  const alpha = new Map<Surface, Uint8Array>([[atlas, data]]);
  const stages: Surface[] = [];
  // Model the transfer in jsdom. The next draw reuses the same canvas,
  // but each cached bitmap owns its pixels until close().
  function makeOffscreen(width: number, height: number) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return Object.assign(canvas, {
      transferToImageBitmap() {
        const pixels = alpha.get(canvas);
        if (!pixels) throw new Error("Missing reduction");
        const bitmap = {
          width: canvas.width,
          height: canvas.height,
          close() {
            this.width = this.height = 0;
          },
        };
        alpha.set(bitmap, pixels);
        alpha.delete(canvas);
        stages.push(bitmap);
        return bitmap;
      },
    });
  }
  const offscreen = vi.fn(makeOffscreen);
  vi.stubGlobal("OffscreenCanvas", offscreen);
  const lost = vi.fn(() => releaseMipmaps(atlas));
  const painter = new Painter(lost);
  const noop = () => {};
  const cache = new Images(noop);
  const active = { pack: {}, key: { revision: "1" } } as ActiveDecoration;
  cache.update(active, new Set(["atlas"]));
  cache.ready.set("atlas", atlas);
  let peak = 0;
  let final: Surface = atlas;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    function (this: HTMLCanvasElement) {
      const canvas = this;
      let a = 1,
        d = 1,
        e = 0,
        f = 0;
      return {
        canvas,
        isContextLost: () => false,
        reset: noop,
        save: noop,
        restore: noop,
        beginPath: noop,
        rect: noop,
        clip: noop,
        rotate: noop,
        transform: noop,
        globalAlpha: 1,
        translate(x: number, y: number) {
          e += a * x;
          f += d * y;
        },
        scale(x: number, y: number) {
          a *= x;
          d *= y;
        },
        getTransform: () => ({ a, b: 0, c: 0, d, e, f }),
        drawImage(source: Surface, ...args: number[]) {
          const [x, y, w, h, dx, dy, dw, dh] =
            args.length === 8
              ? args
              : [0, 0, source.width, source.height, ...args];
          const pixels = alpha.get(source);
          if (!pixels) throw new Error("Unknown texture");
          const sample = (i: number, j: number) =>
            bilinear(
              source,
              pixels,
              x + (((i + 0.5 - e) / a - dx) * w) / dw,
              y + (((j + 0.5 - f) / d - dy) * h) / dh,
            );
          if (canvas === target) {
            final = source;
            peak = 0;
            for (let i = Math.ceil(e - 0.5); i + 0.5 < e + a * dw; i++)
              peak = Math.max(peak, sample(i, Math.floor(f + (d * dh) / 2)));
            return;
          }
          if (!("transferToImageBitmap" in canvas)) stages.push(canvas);
          const out = new Uint8Array(canvas.width * canvas.height);
          for (let j = 0; j < canvas.height; j++)
            for (let i = 0; i < canvas.width; i++)
              out[j * canvas.width + i] = sample(i, j);
          alpha.set(canvas, out);
        },
      } as unknown as CanvasRenderingContext2D;
    },
  );
  const thread: Picture = {
    kind: "image",
    image: "atlas",
    x: -6.5,
    y: -6,
    source: [2, 2, 26, 200],
    width: 13,
    height: 100,
  };
  function draw(
    width: number,
    scale: number,
    offset: number,
    zoom: number,
    sprite = thread,
    fit = 1,
  ) {
    vi.stubGlobal("devicePixelRatio", scale);
    const layer: Layer = {
      when: {},
      width: width / fit,
      height: 796 / fit,
      fit: "stretch",
      anchor: [0, 0],
      root: {
        kind: "group",
        x: (offset * width) / Math.ceil(width * scale),
        y: 0,
        base: { sx: zoom, sy: zoom },
        children: [{ kind: "group", x: 166, y: 0, children: [sprite] }],
      },
    };
    painter.paint(
      drawing(
        target,
        "chat-background",
        { width, height: 796, rise: 0, scheme: "light" },
        [layer],
        1,
      ),
      cache.ready,
      [],
      1,
      null,
    );
    return { peak, final };
  }
  return { draw, thread, stages, cache, active, atlas, alpha, offscreen, lost };
}

it("discards lost reduction surfaces and regenerates levels from the same atlas", () => {
  const { draw, offscreen, lost, atlas } = fixture();
  const first = draw(1200, 1, 0, 0.45);
  const reduction = offscreen.mock.results[0].value;
  reduction.dispatchEvent(new Event("contextlost"));
  expect(lost).toHaveBeenCalledOnce();
  expect(first.final.width).toBe(0);
  expect(atlas.close).not.toHaveBeenCalled();
  const next = draw(1200, 1, 0, 0.45);
  expect(next.final).not.toBe(first.final);
  expect(next.peak).toBeGreaterThan(0);
  expect(offscreen).toHaveBeenCalledTimes(2);
  reduction.dispatchEvent(new Event("contextlost"));
  expect(lost).toHaveBeenCalledOnce();
});

const offsets = [0, 0.25, 0.5, 0.75];

it("reproduces the WebView2 two-texel probe within two alpha levels", () => {
  const pixels = new Uint8Array(26 * 200);
  const tile = { width: 26, height: 200 } as ImageBitmap;
  for (let y = 0; y < 200; y++) pixels.fill(255, 26 * y + 12, 26 * y + 14);
  const k = 148 / 330 / 1.98;
  const observed = [0, 39, 255, 162];
  for (const [index, offset] of offsets.entries()) {
    let peak = 0;
    for (let i = 20; i < 26; i++)
      peak = Math.max(
        peak,
        bilinear(tile, pixels, (i + 0.5 - 20 - offset) / k, 20.5 / k),
      );
    expect(Math.abs(peak - observed[index])).toBeLessThanOrEqual(2);
  }
});

it.each([
  1, 1.25, 1.5, 2, 3,
])("keeps the thread visible at scale %s across chat widths and pixel phases", (scale) => {
  const { draw } = fixture();
  const failures: number[][] = [];
  for (const offset of offsets) {
    const lost = [];
    for (let width = 1180; width <= 1300; width += 5) {
      const zoom = ((width - 860) / 2 - 24) / 330;
      const { peak } = draw(width, scale, offset, zoom);
      // Red 122 on white, opacity 0.8. Acceptance floor: 35% of 78.
      if (Math.round((peak / 255) * 133 * 0.8) < 27) lost.push(width);
    }
    failures.push(lost);
  }
  expect(failures).toEqual([[], [], [], []]);
});

it("keeps overlapping crops warm across zoom changes within a two-atlas pixel budget", () => {
  const { draw, thread, atlas, stages, cache, offscreen } = fixture();
  const crop = (x: number, y: number): Picture => ({
    ...thread,
    width: 28,
    source: [x, y, 56, 200],
  });
  const frame = (zoom: number, y: number) => {
    for (let x = 0; x < 4; x++) draw(1200, 1, 0, zoom, crop(x, y));
  };
  // Four crops at 28x100 and 14x50 use 14,000 pixels on a 12,240px atlas.
  frame(0.45, 0);
  const create = vi.spyOn(document, "createElement");
  const warmed = stages.length;
  for (const zoom of [0.9, 0.45, 0.9, 0.45]) frame(zoom, 0);
  expect(stages).toHaveLength(warmed);

  // A second set no longer fits. Exclude the reusable full-resolution tile.
  frame(0.45, 1);
  expect(create).not.toHaveBeenCalledWith("canvas");
  expect(offscreen).toHaveBeenCalledOnce();
  const levels = stages.filter((canvas) => canvas !== stages[0]);
  const pixels = () => levels.reduce((sum, c) => sum + c.width * c.height, 0);
  expect(pixels()).toBeLessThanOrEqual(2 * atlas.width * atlas.height);
  expect(pixels()).toBeGreaterThan(atlas.width * atlas.height);
  cache.clear();
  expect(pixels()).toBe(0);
});

it("isolates atlas crops before reducing, reuses levels and releases them on pack replacement and clear", () => {
  const { draw, thread, stages, cache, active, atlas, alpha } = fixture();
  const first = draw(1200, 1, 0, 0.45);
  expect(stages.map((c) => [c.width, c.height])).toEqual([
    [26, 200],
    [13, 100],
    [7, 50],
  ]);
  expect(draw(1200, 1, 0.5, 0.45, { ...thread }).final).toBe(first.final);
  expect(stages).toHaveLength(3);
  const empty = draw(1200, 1, 0, 0.45, { ...thread, source: [32, 2, 26, 200] });
  expect(empty.final).not.toBe(first.final);
  expect(alpha.get(empty.final)).toEqual(new Uint8Array(7 * 50));
  cache.update({ ...active, pack: { ...active.pack } }, new Set(["atlas"]));
  expect(atlas.close).toHaveBeenCalledOnce();
  expect(cache.ready.size).toBe(0);
  expect(
    stages.filter((c) => c !== stages[0]).every((c) => c.width === 0),
  ).toBe(true);
  const replacement = { ...atlas, close: vi.fn() };
  alpha.set(replacement, new Uint8Array(atlas.width * atlas.height));
  cache.ready.set("atlas", replacement);
  const next = draw(1200, 1, 0, 0.45);
  expect(next.peak).toBe(0);
  cache.clear();
  expect(next.final.width).toBe(0);
  expect(replacement.close).toHaveBeenCalledOnce();
});

it.each([
  1, 1.25, 1.5, 2, 3,
])("selects the 3x sprite level from the fitted layer at scale %s", (scale) => {
  const { draw, thread } = fixture();
  const sprite: Picture = {
    ...thread,
    width: 8,
    height: 66,
    source: [3, 3, 24, 198],
  };
  for (const fit of [1, 0.4]) {
    const { final } = draw(1200, scale, 0, 1, sprite, fit);
    if (scale >= 2) {
      expect([final.width, final.height]).toEqual([24, 198]);
    } else {
      expect(final.width / (sprite.width * scale * fit)).toBeLessThanOrEqual(
        1.5,
      );
      expect(final.height / (sprite.height * scale * fit)).toBeLessThanOrEqual(
        1.5,
      );
    }
  }
});
