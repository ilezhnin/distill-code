import { z } from "zod";

function check(valid: boolean): asserts valid {
  if (!valid) throw new Error("Invalid decoration data");
}

const unit = z.number().min(0).max(1);
const minute = z.int().min(1).max(120);
const time = z.int().min(0).max(8640000000000000).nullable();
const token = z
  .string()
  .regex(/^[1-9][0-9]{0,19}$/)
  .refine(
    (s) => s.length < 20 || (s.length === 20 && s <= "18446744073709551615"),
  );
const slug = z.string().regex(/^[a-z0-9-]{1,32}$/);
const fileId = slug.refine(
  (id) => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id),
);

function plainText(limit: number) {
  return z
    .string()
    .min(1)
    .max(limit * 2)
    .refine(
      (s) =>
        s === s.trim() &&
        [...s].length <= limit &&
        !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}<>\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(
          s,
        ),
    );
}
const label = plainText(80).nullable();
const message = plainText(200).refine(
  (s) => !/\\|file:|(?:^|\s)(?:[a-z]:|~|\.{0,2})\//i.test(s),
);
const identity = { pluginId: fileId, contributionId: fileId };
const key = z.strictObject({
  ...identity,
  activationId: token,
  revision: token,
});
export type Key = z.infer<typeof key>;
export type ResourceKind = "image" | "cue";

export function sameKey(a: Key, b: Key): boolean {
  return (
    a.pluginId === b.pluginId &&
    a.contributionId === b.contributionId &&
    a.activationId === b.activationId &&
    a.revision === b.revision
  );
}

export const resourceRequest = z.strictObject({
  key,
  kind: z.enum(["image", "cue"]),
  id: fileId,
});
export const decorationError = z.strictObject({
  code: z.enum(["stale", "denied", "invalid", "unavailable", "conflict"]),
  message,
});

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
  .refine((c) => c.minMinutes <= c.maxMinutes);
export type Controls = z.infer<typeof controls>;

const selection = z.strictObject({
  key,
  packId: fileId,
  nextChangeMs: time,
  controls,
});
export type Selection = z.infer<typeof selection>;
const provider = z.strictObject({
  ...identity,
  status: z.enum(["resolving", "inactive", "active", "error", "conflict"]),
  currentLabel: label,
  nextLabel: label,
  nextChangeMs: time,
  message: message.nullable(),
});
export type Provider = z.infer<typeof provider>;
const snapshot = z.strictObject({
  sequence: token,
  active: selection.nullable(),
  providers: z.array(provider),
});
export type Snapshot = z.infer<typeof snapshot>;

export function parseSnapshot(value: unknown): Snapshot {
  const result = snapshot.parse(value);
  const { providers, active } = result;
  check(new Set(providers.map((p) => p.pluginId)).size === providers.length);
  let matched = false;
  for (const p of providers) {
    const owner =
      active !== null &&
      active.key.pluginId === p.pluginId &&
      active.key.contributionId === p.contributionId;
    if (owner) {
      check(p.status === "active" || p.status === "resolving");
      matched = true;
    }
    check(
      (p.message !== null) ===
        (p.status === "error" || p.status === "conflict"),
    );
    if (p.status === "conflict") check(!active);
    if (p.status === "active") {
      check(
        owner &&
          p.currentLabel !== null &&
          p.nextChangeMs === active.nextChangeMs,
      );
    } else if (p.status !== "conflict") {
      check(p.currentLabel === null);
      if (p.status !== "inactive") check(p.nextChangeMs === null);
    }
    if (p.nextChangeMs === null) check(p.nextLabel === null);
  }
  check(active === null || matched);
  return result;
}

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
export type DrawingSlot = z.infer<typeof drawingSlot>;
const color = z.tuple([
  unit,
  z.number().min(0).max(0.4),
  z.number().min(0).lt(360),
  unit,
]);
export type Color = z.infer<typeof color>;
const card = z.strictObject({ tint: color, line: color });
export type Card = z.infer<typeof card>;

const bound = z.number().min(0).max(16384);
function ordered(min = 0, max = Infinity) {
  return min < max;
}
const condition = z
  .strictObject({
    scheme: z.enum(["light", "dark"]).optional(),
    view: z.enum(["home", "page", "chat"]).optional(),
    minWidth: bound.optional(),
    maxWidth: bound.positive().optional(),
    minHeight: bound.optional(),
    maxHeight: bound.positive().optional(),
    minViewportWidth: bound.optional(),
    maxViewportWidth: bound.positive().optional(),
    minViewportHeight: bound.optional(),
    maxViewportHeight: bound.positive().optional(),
    minPanelWidth: bound.optional(),
    maxPanelWidth: bound.positive().optional(),
    composer: z.boolean().optional(),
    clear: z.boolean().optional(),
  })
  .refine(
    (c) =>
      ordered(c.minWidth, c.maxWidth) &&
      ordered(c.minHeight, c.maxHeight) &&
      ordered(c.minViewportWidth, c.maxViewportWidth) &&
      ordered(c.minPanelWidth, c.maxPanelWidth) &&
      ordered(c.minViewportHeight, c.maxViewportHeight),
  );
export type Condition = z.infer<typeof condition>;

const scalar = z.number().min(-16384).max(16384);
const rowIndex = z.int().nonnegative();
const source = z.union([
  z.enum([
    "width",
    "height",
    "viewportWidth",
    "viewportHeight",
    "insetLeft",
    "availableWidth",
    "availableHeight",
  ]),
  rowIndex,
]);
export type Source = z.infer<typeof source>;
const term = z.tuple([source, scalar]);
export type Term = z.infer<typeof term>;
const row = z
  .strictObject({
    range: z.tuple([scalar, scalar]),
    terms: z.array(term).max(4),
    bias: scalar.optional(),
    when: condition.optional(),
  })
  .refine(
    ({ range: [lo, hi], when }) => lo <= hi && (!when || (lo <= 0 && hi >= 0)),
  );
export type Row = z.infer<typeof row>;
const binding = z
  .strictObject({
    x: rowIndex.optional(),
    y: rowIndex.optional(),
    pivotX: rowIndex.optional(),
    pivotY: rowIndex.optional(),
    sx: rowIndex.optional(),
    sy: rowIndex.optional(),
    txGain: rowIndex.optional(),
    tyGain: rowIndex.optional(),
    above: z.tuple([rowIndex, scalar]).optional(),
  })
  .refine((bind) => Object.keys(bind).length > 0);
export type Binding = z.infer<typeof binding>;

const ordinate = z.number().min(-2).max(3);
const curve = z.union([
  z.enum(["linear", "hold", "jump"]),
  z.strictObject({ steps: z.int().min(1).max(512) }),
  z.tuple([unit, ordinate, unit, ordinate]),
  z
    .array(z.tuple([unit, ordinate]))
    .min(2)
    .max(512)
    .refine(
      (points) =>
        points[0]?.[0] === 0 &&
        points.at(-1)?.[0] === 1 &&
        points.every(([x], i) => !i || x > points[i - 1][0]),
    ),
]);
export type Curve = z.infer<typeof curve>;
export const limits = Object.freeze({
  tx: 8192,
  ty: 8192,
  ux: 4,
  uy: 4,
  angle: 36000,
  tiltX: 36000,
  turnY: 36000,
  innerX: 36000,
  sx: 10,
  sy: 10,
  skewX: 75,
  dy: 8192,
  opacity: 1,
});
export type Channel = keyof typeof limits;
const channel = z.enum(Object.keys(limits) as [Channel, ...Channel[]]);
const pose = z.partialRecord(channel, z.number());
export type Pose = z.infer<typeof pose>;
const frame = z.tuple([unit, z.int().min(0).max(255)], z.number());
export type Keyframe = z.infer<typeof frame>;
const track = z.strictObject({
  fields: z.array(channel).min(1).max(channel.options.length),
  durationMs: z.int().min(100).max(3600000),
  delayMs: z.int().min(-3600000).max(3600000),
  loop: z.boolean(),
  direction: z
    .enum(["normal", "reverse", "alternate", "alternate-reverse"])
    .optional(),
  keys: z.array(frame).min(2).max(512),
});
export type Track = z.infer<typeof track>;

const size = z.number().positive().max(8192);
const coordinate = z.number().min(-8192).max(8192);
const threshold = z.number().min(-1).max(1);
const response = z.enum([
  "constant",
  "linear",
  "saturate",
  "offset",
  "quadratic",
  "gentle",
]);
export type Response = z.infer<typeof response>;
const placement = {
  x: coordinate,
  y: coordinate,
  when: condition.optional(),
  bind: binding.optional(),
  pivot: z.tuple([coordinate, coordinate]).optional(),
  base: pose.optional(),
  tracks: z.array(track).max(8).optional(),
  response: response.optional(),
  appear: z
    .tuple([threshold, threshold])
    .refine(([lo, hi]) => lo <= hi)
    .optional(),
  face: z.enum(["both", "front", "back"]).optional(),
};
const picture = z.strictObject({
  ...placement,
  kind: z.literal("image"),
  image: fileId,
  source: z.tuple([
    z.int().nonnegative(),
    z.int().nonnegative(),
    z.int().positive(),
    z.int().positive(),
  ]),
  width: size,
  height: size,
});
export type Picture = z.infer<typeof picture>;
const groupShape = z.strictObject({
  ...placement,
  kind: z.literal("group"),
  clip: z.tuple([coordinate, coordinate, size, size]).optional(),
});
export type Group = z.infer<typeof groupShape> & { children: Node[] };
export type Node = Group | Picture;
const node: z.ZodType<Node> = z.discriminatedUnion("kind", [
  picture,
  groupShape.extend({
    children: z
      .array(z.lazy(() => node))
      .min(1)
      .max(128),
  }),
]);
const edgeFade = z.strictObject({
  rightPx: z.number().positive().max(64),
  belowWidth: bound.positive(),
  mode: z.enum(["fixed", "shrink"]).optional(),
});
export type EdgeFade = z.infer<typeof edgeFade>;
const layer = z.strictObject({
  when: condition,
  layout: z.array(row).min(1).max(512).optional(),
  width: size,
  height: size,
  fit: z.enum(["contain", "cover", "stretch", "fixed"]),
  anchor: z.tuple([unit, unit]),
  edgeFade: edgeFade.optional(),
  root: node,
});
export type Layer = z.infer<typeof layer>;
const layers = z.array(layer).min(1).max(16);
const slot = z.discriminatedUnion("slot", [
  z.strictObject({ slot: drawingSlot, layers }),
  z.strictObject({ slot: z.literal("toast-card"), light: card, dark: card }),
]);
export type Slot = z.infer<typeof slot>;
const scene = z.strictObject({
  id: slug,
  durationMs: z.int().min(10000).max(60000),
  layers,
});
export type Scene = z.infer<typeof scene>;
const completion = z.strictObject({
  id: slug,
  cues: z.array(fileId).min(1).max(4),
});
export type Completion = z.infer<typeof completion>;
const axis = z.int().min(1).max(4096);
const image = z.strictObject({ id: fileId, width: axis, height: axis });
export type Image = z.infer<typeof image>;
const packSchema = z.strictObject({
  format: z.literal("DecorationPack/1"),
  id: fileId,
  images: z.array(image).max(128),
  curves: z.array(curve).max(256),
  slots: z.array(slot).max(drawingSlot.options.length + 1),
  scenes: z.array(scene).max(8),
  completion: completion.nullable(),
});
export type Pack = z.infer<typeof packSchema>;

// The easing's vertical range bounds every interpolated sample. Cubic
// extrema are the interior roots of the derivative, not its control points.
function range(easing: Curve): [number, number] {
  if (!Array.isArray(easing)) return [0, 1];
  if (typeof easing[0] !== "number") {
    const ys = (easing as [number, number][]).map(([, y]) => y);
    return [Math.min(0, ...ys), Math.max(1, ...ys)];
  }
  const [, p, , q] = easing as [number, number, number, number];
  const a = 1 + 3 * (p - q);
  const b = q - 2 * p;
  const d = Math.sqrt(b * b - a * p);
  const r = -b - (b < 0 ? -d : d);
  const roots = [r / a, p / r];
  const ys = roots
    .filter((t) => t > 0 && t < 1)
    .map((t) => t * (3 * p + t * (3 * b + t * a)));
  return [Math.min(0, ...ys), Math.max(1, ...ys)];
}

function distinct(ids: string[]) {
  check(new Set(ids).size === ids.length);
}

function checkCondition(c: Condition, slot: DrawingSlot | undefined) {
  if (!slot?.startsWith("shell-")) check(c.view === undefined);
  if (slot !== "shell-background") check(c.clear === undefined);
  if (slot !== "composer" && slot !== "composer-hang")
    check(c.minPanelWidth === undefined && c.maxPanelWidth === undefined);
  if (slot) check(c.composer === undefined);
  if (!slot) {
    check(
      c.minViewportWidth === undefined &&
        c.maxViewportWidth === undefined &&
        c.minViewportHeight === undefined &&
        c.maxViewportHeight === undefined,
    );
  }
}

function checkLayout(entry: Layer, slot: DrawingSlot | undefined) {
  checkCondition(entry.when, slot);
  if (!slot) check(entry.layout === undefined);
  // Every destination must tolerate both endpoints, regardless of visibility.
  return (entry.layout ?? []).map(({ when, terms, range: [lo, hi] }, i) => {
    if (when) checkCondition(when, slot);
    for (const [input] of terms) check(typeof input !== "number" || input < i);
    return Math.max(Math.abs(lo), Math.abs(hi));
  });
}

function magnitude(peaks: number[], index: number, limit: number) {
  check(index < peaks.length && peaks[index] <= limit);
  return peaks[index];
}

function checkValue(
  field: Channel,
  value: number,
  txGain: number,
  tyGain: number,
) {
  check(
    Math.abs(value) <= limits[field] && (field !== "opacity" || value >= 0),
  );
  if (field === "tx") check(Math.abs(value) * txGain <= limits.tx);
  if (field === "ty") check(Math.abs(value) * tyGain <= limits.ty);
}

export function parsePack(value: unknown, packId: string): Pack {
  // Native also bounds the original bytes and rejects duplicate JSON keys.
  // Charge tables before the recursive schema allocates any parsed rows.
  let values = 0;
  let rows = 0;
  function visit(item: unknown, depth: number) {
    check(item !== undefined && ++values <= 1_000_000);
    if (item === null || typeof item !== "object") return;
    check(depth <= 48);
    if (Array.isArray(item)) {
      check(item.length <= 512);
      for (const child of item) visit(child, depth + 1);
      return;
    }
    // Zod record parsing skips this own key instead of rejecting it in poses.
    check(!Object.hasOwn(item, "__proto__"));
    const children = Object.values(item);
    check(children.length <= 16);
    if ("layout" in item && Array.isArray(item.layout)) {
      rows += item.layout.length;
      check(rows <= 4096);
    }
    for (const child of children) visit(child, depth + 1);
  }
  visit(value, 1);
  check(
    new TextEncoder().encode(JSON.stringify(value)).length <= 4 * 1024 * 1024,
  );
  const pack = packSchema.parse(value);
  check(pack.id === packId && pack.slots.length + pack.scenes.length > 0);
  distinct(pack.slots.map((s) => s.slot));
  distinct(pack.scenes.map((s) => s.id));
  if (pack.completion) distinct(pack.completion.cues);

  const images = new Map<string, Image>();
  const used = new Set<string>();
  let pixels = 0;
  for (const img of pack.images) {
    const count = img.width * img.height;
    pixels += count;
    check(count <= 8388608 && pixels <= 25165824 && !images.has(img.id));
    images.set(img.id, img);
  }
  const ranges = pack.curves.map(range);
  let nodes = 0;
  let layerNodes = 0;
  let tracks = 0;
  let keys = 0;
  let samples = 0;
  function validateNode(
    item: Node,
    depth: number,
    scale: number,
    slot: DrawingSlot | undefined,
    rowPeaks: number[],
  ) {
    check(depth <= 12 && ++nodes <= 4096 && ++layerNodes <= 512);
    if (item.when) {
      check(slot !== undefined);
      checkCondition(item.when, slot);
    }
    const sceneRoot = !slot && depth === 1;
    const writers = new Set<Channel>();
    const peak = {
      sx: Math.abs(item.base?.sx ?? 1),
      sy: Math.abs(item.base?.sy ?? 1),
      skewX: Math.abs(item.base?.skewX ?? 0),
    };
    let txGain = 1;
    let tyGain = 1;
    const { bind } = item;
    if (bind) {
      for (const index of [bind.x, bind.y, bind.pivotX, bind.pivotY]) {
        if (index !== undefined) magnitude(rowPeaks, index, 8192);
      }
      if (bind.above) check(bind.above[0] < rowPeaks.length);
      if (bind.txGain !== undefined)
        txGain = magnitude(rowPeaks, bind.txGain, limits.tx);
      if (bind.tyGain !== undefined)
        tyGain = magnitude(rowPeaks, bind.tyGain, limits.ty);
      for (const axis of ["sx", "sy"] as const) {
        const index = bind[axis];
        if (index === undefined) continue;
        check(item.base?.[axis] === undefined);
        peak[axis] = magnitude(rowPeaks, index, limits[axis]);
        writers.add(axis);
      }
    }
    for (const [name, value] of Object.entries(item.base ?? {}))
      checkValue(name as Channel, value, txGain, tyGain);
    for (const t of item.tracks ?? []) {
      keys += t.keys.length;
      samples += t.keys.length * t.fields.length;
      check(++tracks <= 4096 && keys <= 65536 && samples <= 196608);
      for (const field of t.fields) {
        check(!writers.has(field) && !(sceneRoot && field === "opacity"));
        writers.add(field);
      }
      check(t.keys[0][0] === 0 && t.keys.at(-1)?.[0] === 1);
      for (const [index, frame] of t.keys.entries()) {
        const [offset, curveIndex] = frame;
        check(
          curveIndex < ranges.length && frame.length === t.fields.length + 2,
        );
        const prev = t.keys[index - 1];
        check(!prev || offset > prev[0]);
        for (const [j, field] of t.fields.entries()) {
          const value = frame[j + 2];
          checkValue(field, value, txGain, tyGain);
          if (field !== "sx" && field !== "sy" && field !== "skewX") continue;
          peak[field] = Math.max(peak[field], Math.abs(value));
          if (prev) {
            const from = prev[j + 2];
            for (const y of ranges[prev[1]]) {
              peak[field] = Math.max(
                peak[field],
                Math.min(limits[field], Math.abs(from + y * (value - from))),
              );
            }
          }
        }
      }
    }
    const next =
      scale *
      Math.max(peak.sx, peak.sy) *
      (1 + Math.tan((peak.skewX * Math.PI) / 180));
    check(next <= 64);
    if (item.kind === "group") {
      for (const child of item.children)
        validateNode(child, depth + 1, next, slot, rowPeaks);
    } else {
      const img = images.get(item.image);
      const [x, y, w, h] = item.source;
      check(!!img && x + w <= img.width && y + h <= img.height);
      used.add(item.image);
    }
  }
  function validateLayers(entries: Layer[], slot?: DrawingSlot) {
    for (const entry of entries) {
      layerNodes = 0;
      const rowPeaks = checkLayout(entry, slot);
      if (slot === "shell-corner") {
        check(
          entry.fit === "fixed" &&
            entry.anchor[0] === 0 &&
            entry.anchor[1] === 1,
        );
      }
      validateNode(entry.root, 1, 1, slot, rowPeaks);
    }
  }
  for (const entry of pack.slots) {
    if (entry.slot !== "toast-card") validateLayers(entry.layers, entry.slot);
  }
  for (const entry of pack.scenes) validateLayers(entry.layers);
  check(used.size === images.size);
  return pack;
}
