import { expect, it, vi } from "vitest";
import type { Layer, Picture } from "../contract";
import { type Box, drawing } from "./layout";
import { Painter } from "./paint";

const tile: Picture = {
  kind: "image",
  image: "tile",
  source: [0, 0, 1, 1],
  x: 0,
  y: 0,
  width: 10,
  height: 10,
};
const layer: Layer = {
  when: {},
  width: 10,
  height: 10,
  fit: "stretch",
  anchor: [0, 0],
  root: tile,
};

it.each([
  36, 160,
])("protects the round centre of a %dpx avatar without clipping the frame to a square hole", (size) => {
  const canvas = document.createElement("canvas");
  Object.defineProperty(canvas, "currentCSSZoom", { value: 1.25 });
  const ctx = {
    isContextLost: () => false,
    reset: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    moveTo: vi.fn(),
    ellipse: vi.fn(),
    clip: vi.fn(),
  };
  using context = vi
    .spyOn(canvas, "getContext")
    .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  const box: Box = { width: size, height: size, rise: 0, scheme: "light" };
  new Painter().paint(
    drawing(canvas, "avatar", box, [], 1),
    new Map(),
    [],
    1,
    null,
  );
  expect(context).toHaveBeenCalledOnce();
  expect(ctx.rect).toHaveBeenCalledOnce();
  expect(ctx.moveTo).toHaveBeenCalledWith(size * 0.75, size / 2);
  expect(ctx.ellipse).toHaveBeenCalledWith(
    size / 2,
    size / 2,
    size / 4,
    size / 4,
    0,
    0,
    2 * Math.PI,
  );
  expect(ctx.clip).toHaveBeenCalledWith("evenodd");
});

it("masks overlapping children together, between unmasked sibling layers", () => {
  const canvas = document.createElement("canvas");
  Object.defineProperty(canvas, "currentCSSZoom", { value: 1.25 });
  const bitmap = { width: 1, height: 1 } as ImageBitmap;
  const images = new Map([["tile", bitmap]]);
  const box: Box = { width: 212, height: 20, rise: 0, scheme: "light" };
  const masked: Layer = {
    ...layer,
    edgeFade: { rightPx: 22, belowWidth: 370 },
    root: { kind: "group", x: 0, y: 0, children: [tile, tile] },
  };
  const calls: unknown[] = [];
  const noop = () => {};
  using context = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(function (this: HTMLCanvasElement) {
      const surface = this === canvas ? "target" : "buffer";
      return {
        canvas: this,
        isContextLost: () => false,
        globalAlpha: 1,
        globalCompositeOperation: "source-over",
        reset: noop,
        save: noop,
        restore: noop,
        scale: noop,
        translate: noop,
        rotate: noop,
        transform: noop,
        setTransform: noop,
        resetTransform: noop,
        getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
        beginPath: noop,
        rect: noop,
        clip: noop,
        drawImage(this: CanvasRenderingContext2D, source: CanvasImageSource) {
          calls.push([surface, source === bitmap ? "tile" : "layer"]);
        },
        createLinearGradient(...coordinates: number[]) {
          calls.push(coordinates);
          return { addColorStop: (...stop: unknown[]) => calls.push(stop) };
        },
        fillRect(this: CanvasRenderingContext2D, ...rect: number[]) {
          calls.push([surface, this.globalCompositeOperation, ...rect]);
        },
      } as unknown as CanvasRenderingContext2D;
    });
  const painter = new Painter();
  const draw = (width: number) => {
    const scene = drawing(
      canvas,
      "scene",
      { ...box, width },
      [layer, masked, layer],
      1,
    );
    painter.paint(scene, images, [], 1, null);
  };
  draw(212);
  expect(calls).toEqual([
    ["target", "tile"],
    ["buffer", "tile"],
    ["buffer", "tile"],
    [237.5, 0, 265, 0],
    [0, "black"],
    [1, "transparent"],
    ["buffer", "destination-in", 0, 0, 265, 25],
    ["target", "layer"],
    ["target", "tile"],
  ]);
  const buffer = context.mock.contexts[1];
  calls.length = 0;
  draw(12);
  expect(calls).toContainEqual([-12.5, 0, 15, 0]);
  expect(context.mock.contexts[3]).toBe(buffer);
  calls.length = 0;
  draw(370);
  expect(calls).toEqual(Array(4).fill(["target", "tile"]));
  painter.clear();
  expect(buffer).toMatchObject({ width: 0 });
});
