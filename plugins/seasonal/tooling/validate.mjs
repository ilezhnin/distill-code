// Build-time checks on compiler objects and their exact resource sets.
// Raw JSON, package IO and runtime authorization remain host responsibilities.
import assert from "node:assert/strict";
import { crc32, inflateSync } from "node:zlib";
import { z } from "zod";
import { fileId as isFileId } from "../backend/catalog.mjs";
import {
  binding,
  checkBindings,
  checkLayout,
  condition,
  layout,
} from "./responsive-validation.mjs";

const slug = z.string().regex(/^[a-z0-9-]{1,32}$/);
const fileId = z.string().refine(isFileId);
const bound = (lo, hi) => z.number().min(lo).max(hi);
const size = z.number().positive().max(8192);
const unit = bound(0, 1),
  coord = bound(-8192, 8192),
  angle = bound(-36000, 36000);
const pair = (t) => z.tuple([t, t]);
const scale = bound(-10, 10),
  relative = bound(-4, 4);
const channels = {
  tx: coord,
  ty: coord,
  ux: relative,
  uy: relative,
  angle,
  tiltX: angle,
  turnY: angle,
  innerX: angle,
  sx: scale,
  sy: scale,
  skewX: bound(-75, 75),
  dy: coord,
  opacity: unit,
};
const ordered = (points) =>
  points.length >= 2 &&
  points[0][0] === 0 &&
  points.at(-1)[0] === 1 &&
  points.every(([x], i) => !i || x > points[i - 1][0]);
const ordinate = bound(-2, 3);
const curve = z.union([
  z.enum(["linear", "hold", "jump"]),
  z.strictObject({ steps: z.int().min(1).max(512) }),
  z.tuple([unit, ordinate, unit, ordinate]),
  z
    .array(z.tuple([unit, ordinate]))
    .min(2)
    .max(512)
    .refine(ordered),
]);
const track = z.strictObject({
  fields: z
    .array(z.enum(Object.keys(channels)))
    .min(1)
    .max(Object.keys(channels).length),
  durationMs: z.int().min(100).max(3600000),
  delayMs: z.int().min(-3600000).max(3600000),
  loop: z.boolean(),
  direction: z
    .enum(["normal", "reverse", "alternate", "alternate-reverse"])
    .optional(),
  keys: z
    .array(z.tuple([unit, z.int().nonnegative()], z.number()))
    .min(2)
    .max(512)
    .refine(ordered),
});
const common = {
  x: coord,
  y: coord,
  when: condition.optional(),
  bind: binding.optional(),
  pivot: pair(coord).optional(),
  base: z.strictObject(channels).partial().optional(),
  response: z
    .enum(["constant", "linear", "saturate", "offset", "quadratic", "gentle"])
    .optional(),
  appear: pair(bound(-1, 1))
    .refine(([a, b]) => a <= b)
    .optional(),
  face: z.enum(["both", "front", "back"]).optional(),
  tracks: z.array(track).max(8).optional(),
};
const node = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    kind: z.literal("image"),
    image: fileId,
    width: size,
    height: size,
    source: z.tuple([
      z.int().nonnegative(),
      z.int().nonnegative(),
      z.int().positive(),
      z.int().positive(),
    ]),
  }),
  z.strictObject({
    ...common,
    kind: z.literal("group"),
    children: z.array(z.unknown()).min(1).max(128),
    clip: z.tuple([coord, coord, size, size]).optional(),
  }),
]);
const layers = z
  .array(
    z.strictObject({
      when: condition,
      layout: layout.optional(),
      width: size,
      height: size,
      fit: z.enum(["fixed", "contain", "cover", "stretch"]),
      anchor: pair(unit),
      edgeFade: z
        .strictObject({
          rightPx: z.number().positive().max(64),
          belowWidth: z.number().positive().max(16384),
          mode: z.enum(["fixed", "shrink"]).optional(),
        })
        .optional(),
      root: z.unknown(),
    }),
  )
  .min(1)
  .max(16);
const color = z.tuple([unit, bound(0, 0.4), z.number().min(0).lt(360), unit]);
// C7 fixes both gradients in the host. Only their OKLCH colors are inputs.
const card = z.strictObject({ tint: color, line: color });
const drawingSlot = z.enum([
  "shell-background",
  "shell-corner",
  "chat-background",
  "shell-left",
  "shell-right",
  "chat-left",
  "chat-right",
  "sidebar-rim",
  "chat-rim",
  "chat-hang",
  "composer",
  "composer-hang",
  "avatar",
  "toast-rim",
  "toast-emblem",
]);
const axis = z.int().min(1).max(4096);
const packSchema = z.strictObject({
  format: z.literal("DecorationPack/1"),
  id: fileId,
  images: z
    .array(z.strictObject({ id: fileId, width: axis, height: axis }))
    .max(128),
  curves: z.array(curve).max(256),
  slots: z
    .array(
      z.discriminatedUnion("slot", [
        z.strictObject({ slot: drawingSlot, layers }),
        z.strictObject({
          slot: z.literal("toast-card"),
          light: card,
          dark: card,
        }),
      ]),
    )
    .max(drawingSlot.options.length + 1),
  scenes: z
    .array(
      z.strictObject({
        id: slug,
        durationMs: z.int().min(10000).max(60000),
        layers,
      }),
    )
    .max(8),
  completion: z
    .strictObject({
      id: slug,
      cues: z
        .array(fileId)
        .min(1)
        .max(4)
        .refine((ids) => new Set(ids).size === ids.length, "Duplicate cue"),
    })
    .nullable(),
});

const minute = z.int().min(1).max(120);
const controls = z
  .strictObject({
    atmosphere: z.boolean(),
    surfaceDecoration: z.boolean(),
    avatarDecoration: z.boolean(),
    rareScenes: z.boolean(),
    intensity: unit,
    minMinutes: minute,
    maxMinutes: minute,
    soundEnabled: z.boolean(),
    volume: unit,
  })
  .refine((c) => c.minMinutes <= c.maxMinutes, "Inverted scene interval");
const selection = z.strictObject({
  packId: fileId,
  permissions: z.array(z.string()),
  controls,
});
const resourcesByKind = z.strictObject({
  images: z.instanceof(Map),
  cues: z.instanceof(Map),
});

function verifyWav(bytes) {
  assert(
    Buffer.isBuffer(bytes) && bytes.length > 44 && bytes.length <= 1048576,
    "Invalid WAV size",
  );
  const length = bytes.length - 44;
  assert(
    length % 4 === 0 && length <= 5 * 192000,
    "Invalid WAV duration or frame",
  );
  assert(
    bytes.toString("latin1", 0, 4) === "RIFF" &&
      bytes.readUInt32LE(4) === bytes.length - 8 &&
      bytes.toString("latin1", 8, 16) === "WAVEfmt " &&
      bytes.readUInt32LE(16) === 16 &&
      bytes.readUInt16LE(20) === 1 &&
      bytes.readUInt16LE(22) === 2 &&
      bytes.readUInt32LE(24) === 48000 &&
      bytes.readUInt32LE(28) === 192000 &&
      bytes.readUInt16LE(32) === 4 &&
      bytes.readUInt16LE(34) === 16 &&
      bytes.toString("latin1", 36, 40) === "data" &&
      bytes.readUInt32LE(40) === length,
    "Expected canonical stereo PCM WAV",
  );
}

function verifyPng(bytes, { width, height }) {
  assert(
    Buffer.isBuffer(bytes) &&
      bytes.length <= 8388608 &&
      bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
    "Invalid PNG",
  );
  const data = [];
  let channels,
    at = 8;
  for (;;) {
    assert(at + 12 <= bytes.length, "Truncated PNG chunk");
    const len = bytes.readUInt32BE(at);
    const end = at + 8 + len;
    assert(end + 4 <= bytes.length, "Truncated PNG");
    assert.equal(
      crc32(bytes.subarray(at + 4, end)),
      bytes.readUInt32BE(end),
      "PNG checksum",
    );
    const type = bytes.toString("latin1", at + 4, at + 8),
      chunk = bytes.subarray(at + 8, end);
    at = end + 4;
    if (!channels) {
      assert(
        type === "IHDR" &&
          len === 13 &&
          chunk.readUInt32BE() === width &&
          chunk.readUInt32BE(4) === height &&
          chunk[8] === 8 &&
          [2, 6].includes(chunk[9]) &&
          !chunk[10] &&
          !chunk[11] &&
          !chunk[12],
        "Invalid IHDR",
      );
      channels = chunk[9] === 6 ? 4 : 3;
    } else if (type === "IDAT") data.push(chunk);
    else {
      assert(
        type === "IEND" && len === 0 && at === bytes.length,
        "Unexpected PNG content",
      );
      break;
    }
  }
  const compressed = Buffer.concat(data),
    stride = 1 + channels * width;
  assert(compressed.length > 0, "Missing PNG data");
  const { buffer, engine } = inflateSync(compressed, {
    info: true,
    maxOutputLength: stride * height,
  });
  assert.equal(engine.bytesWritten, compressed.length, "Extra zlib bytes");
  assert.equal(buffer.length, stride * height, "Wrong scanline count");
  for (let i = 0; i < buffer.length; i += stride)
    assert(buffer[i] <= 4, "Invalid filter");
}

// Match both host validators. Cubic control points can exceed the actual
// peak, so evaluate the interior roots of y'(t)/3 = a*t*t + 2*b*t + p.
function curveRange(curve) {
  if (!Array.isArray(curve)) return [0, 1];
  if (Array.isArray(curve[0])) {
    const ys = curve.map(([, y]) => y);
    return [Math.min(0, ...ys), Math.max(1, ...ys)];
  }
  const [, p, , q] = curve;
  const a = 1 + 3 * (p - q);
  const b = q - 2 * p;
  const d = b * b - a * p;
  if (d < 0) return [0, 1];
  const r = -b - (b < 0 ? -Math.sqrt(d) : Math.sqrt(d));
  const ys = [r / a, p / r]
    .filter((t) => t > 0 && t < 1)
    .map((t) => t * (3 * p + t * (3 * b + t * a)));
  return [Math.min(0, ...ys), Math.max(1, ...ys)];
}

// The visual exporter passes Map<imageId, Buffer> before packaging.
// For a complete pack pass {images, cues} (two independent maps) and
// {packId, permissions, controls} from the expected selection.
export function validate(pack, resources, context) {
  packSchema.parse(pack);
  const cueIds = pack.completion?.cues ?? [];
  if (resources instanceof Map) {
    assert(
      context === undefined && !pack.completion,
      "Expected visual pack only",
    );
    resources = { images: resources, cues: new Map() };
  } else {
    resourcesByKind.parse(resources);
    const { packId, permissions, controls } = selection.parse(context);
    assert.equal(pack.id, packId, "Wrong pack id");
    assert(permissions.includes("decoration.render"), "Missing render grant");
    if (pack.completion || controls.soundEnabled)
      assert(
        permissions.includes("decoration.completion"),
        "Missing completion grant",
      );
  }
  assert.equal(resources.cues.size, cueIds.length, "Cue resource count");
  for (const id of cueIds) verifyWav(resources.cues.get(id));
  const ranges = pack.curves.map(curveRange);
  const stats = {
    nodes: 0,
    depth: 0,
    tracks: 0,
    keys: 0,
    samples: 0,
    layoutRows: 0,
    layoutTerms: 0,
    pixels: 0,
    encoded: 0,
    maxScale: 0,
  };
  const images = new Map(pack.images.map((i) => [i.id, i])),
    used = new Set();
  assert.equal(images.size, pack.images.length, "Duplicate image");
  assert.equal(resources.images.size, images.size, "Resource count");
  for (const image of pack.images) {
    const pixels = image.width * image.height;
    const bytes = resources.images.get(image.id);
    assert(
      Buffer.isBuffer(bytes) && pixels <= 8388608,
      "Missing or oversized image",
    );
    stats.pixels += pixels;
    stats.encoded += bytes.length;
    assert(
      stats.pixels <= 25165824 && stats.encoded <= 33554432,
      "Image budget",
    );
    verifyPng(bytes, image);
  }
  let layerNodes;
  function visit(n, depth, parentScale, slot, rows) {
    assert(++layerNodes <= 512, "Layer budget");
    assert(depth <= 12 && ++stats.nodes <= 4096, "Tree budget");
    stats.depth = Math.max(stats.depth, depth);
    node.parse(n);
    const bound = checkBindings(n, slot, rows);
    const writers = new Set();
    for (const axis of ["sx", "sy"]) {
      if (bound[axis] === undefined) continue;
      assert(n.base?.[axis] === undefined, "Duplicate scale binding");
      writers.add(axis);
    }
    const gains = { tx: bound.txGain, ty: bound.tyGain };
    for (const axis of ["tx", "ty"])
      if (gains[axis] !== undefined)
        assert(
          gains[axis] * Math.abs(n.base?.[axis] ?? 0) <= 8192,
          "Base gain",
        );
    const peaks = {
      sx: bound.sx ?? Math.abs(n.base?.sx ?? 1),
      sy: bound.sy ?? Math.abs(n.base?.sy ?? 1),
      skewX: Math.abs(n.base?.skewX ?? 0),
    };
    for (const { fields, keys } of n.tracks ?? []) {
      stats.tracks++;
      stats.keys += keys.length;
      stats.samples += keys.length * fields.length;
      assert(
        stats.tracks <= 4096 && stats.keys <= 65536 && stats.samples <= 196608,
        "Track budget",
      );
      for (const f of fields) {
        assert(!writers.has(f), "Duplicate channel");
        assert(!(depth === 1 && !slot && f === "opacity"), "Scene envelope");
        writers.add(f);
      }
      for (const [i, key] of keys.entries()) {
        const range = ranges[key[1]];
        assert(
          range && key.length === fields.length + 2,
          "Invalid curve or key width",
        );
        fields.forEach((f, j) => {
          const a = channels[f].parse(key[j + 2]);
          if (gains[f] !== undefined)
            assert(gains[f] * Math.abs(a) <= 8192, "Key gain");
          if (Object.hasOwn(peaks, f)) {
            peaks[f] = Math.max(peaks[f], Math.abs(a));
            if (!i) return;
            const prev = keys[i - 1],
              from = prev[j + 2];
            for (const y of ranges[prev[1]]) {
              const peak = Math.abs(from + (a - from) * y);
              peaks[f] = Math.max(
                peaks[f],
                Math.min(channels[f].maxValue, peak),
              );
            }
          }
        });
      }
    }
    const factor =
      parentScale *
      Math.max(peaks.sx, peaks.sy) *
      (1 + Math.tan((peaks.skewX * Math.PI) / 180));
    assert(factor <= 64, "Branch scale");
    stats.maxScale = Math.max(stats.maxScale, factor);
    if (n.kind === "group") {
      for (const child of n.children)
        visit(child, depth + 1, factor, slot, rows);
    } else {
      const image = images.get(n.image),
        [x, y, w, h] = n.source;
      assert(
        image && x + w <= image.width && y + h <= image.height,
        "Image reference or crop",
      );
      used.add(n.image);
    }
  }
  assert(pack.slots.length + pack.scenes.length, "Empty pack");
  assert.equal(
    new Set(pack.slots.map((s) => s.slot)).size,
    pack.slots.length,
    "Duplicate slot",
  );
  assert.equal(
    new Set(pack.scenes.map((s) => s.id)).size,
    pack.scenes.length,
    "Duplicate scene",
  );
  for (const item of [...pack.slots, ...pack.scenes]) {
    if (item.slot === "toast-card") continue;
    for (const layer of item.layers) {
      checkLayout(layer, item.slot, stats);
      const { fit, anchor, root } = layer;
      if (item.slot === "shell-corner")
        assert(
          fit === "fixed" && anchor[0] === 0 && anchor[1] === 1,
          "Corner placement",
        );
      layerNodes = 0;
      visit(root, 1, 1, item.slot, layer.layout);
    }
  }
  assert.equal(used.size, images.size, "Orphan image");
  stats.bytes = serializePack(pack).length;
  return stats;
}

export function serializePack(pack) {
  // The closed shapes and tree depth imply the raw member and nesting
  // caps. Count actual JSON values, including repeated object instances.
  let values = 0;
  const json = JSON.stringify(pack, (_, value) => {
    if (value !== undefined && ++values > 1000000)
      assert.fail("JSON value budget");
    return value;
  });
  const bytes = Buffer.from(json);
  assert(bytes.length <= 4194304, "Pack size");
  return bytes;
}
