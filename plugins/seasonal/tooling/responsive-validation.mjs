import assert from "node:assert/strict";
import { z } from "zod";

const limit = z.number().min(0).max(16384).optional();
export const condition = z.strictObject({
  scheme: z.enum(["light", "dark"]).optional(),
  view: z.enum(["home", "page", "chat"]).optional(),
  minWidth: limit,
  maxWidth: limit,
  minHeight: limit,
  maxHeight: limit,
  minViewportWidth: limit,
  maxViewportWidth: limit,
  minViewportHeight: limit,
  maxViewportHeight: limit,
  minPanelWidth: limit,
  maxPanelWidth: limit,
  composer: z.boolean().optional(),
  clear: z.boolean().optional(),
});

function checkCondition(when, slot) {
  assert(!when.view || slot?.startsWith("shell-"), "Invalid view");
  assert(
    when.clear === undefined || slot === "shell-background",
    "Invalid clearance",
  );
  assert(!slot || when.composer === undefined, "Scene-only composer condition");
  if (slot !== "composer" && slot !== "composer-hang")
    assert(
      when.minPanelWidth === undefined && when.maxPanelWidth === undefined,
      "Panel width requires composer",
    );
  for (const axis of [
    "Width",
    "Height",
    "ViewportWidth",
    "ViewportHeight",
    "PanelWidth",
  ]) {
    const min = when[`min${axis}`],
      max = when[`max${axis}`];
    if (!slot && axis.startsWith("Viewport"))
      assert(
        min === undefined && max === undefined,
        "Scene viewport condition",
      );
    assert((min ?? 0) < (max ?? Infinity), "Empty condition");
  }
}

const index = z.int().nonnegative();
const scalar = z.number().min(-16384).max(16384);
const source = z.union([
  index,
  z.enum([
    "width",
    "height",
    "viewportWidth",
    "viewportHeight",
    "insetLeft",
    "availableWidth",
    "availableHeight",
  ]),
]);
const maxTerms = 4;
const maxRows = 512;

// Keep dependencies ahead of their users and reuse the first identical
// row within a layer. Shard A writes the terms before the range on disk.
export function table({ termsFirst = false } = {}) {
  const layout = [];
  const rows = new Map();
  function row(terms, range = [0, 16384], bias = 0, when) {
    const data = termsFirst ? { terms, range } : { range, terms };
    if (bias) data.bias = bias;
    if (when) data.when = when;
    const key = JSON.stringify(data);
    if (!rows.has(key)) {
      assert(
        terms.length <= maxTerms && layout.length < maxRows,
        "Layout budget",
      );
      rows.set(key, layout.push(data) - 1);
    }
    return rows.get(key);
  }
  return { layout, row };
}

const row = z.strictObject({
  range: z.tuple([scalar, scalar]),
  terms: z.array(z.tuple([source, scalar])).max(maxTerms),
  bias: scalar.optional(),
  when: condition.optional(),
});
// Charge the entire layer before parsing its rows, including unused ones.
export const layout = z.array(z.unknown()).min(1).max(maxRows);
export function checkLayout(layer, slot, stats) {
  checkCondition(layer.when, slot);
  if (!layer.layout) return;
  assert(slot, "Scene layout");
  stats.layoutRows += layer.layout.length;
  assert(stats.layoutRows <= 4096, "Layout budget");
  for (const [i, entry] of layer.layout.entries()) {
    const {
      range: [lo, hi],
      terms,
      when,
    } = row.parse(entry);
    assert(lo <= hi, "Inverted layout range");
    if (when) {
      checkCondition(when, slot);
      assert(lo <= 0 && hi >= 0, "Gated range must include zero");
    }
    stats.layoutTerms += terms.length;
    for (const [input] of terms)
      assert(
        typeof input !== "number" || input < i,
        "Expected earlier layout row",
      );
  }
}

const bounds = {
  x: 8192,
  y: 8192,
  pivotX: 8192,
  pivotY: 8192,
  sx: 10,
  sy: 10,
  txGain: 8192,
  tyGain: 8192,
};
export const binding = z.strictObject({
  ...Object.fromEntries(
    Object.keys(bounds).map((key) => [key, index.optional()]),
  ),
  above: z.tuple([index, scalar]).optional(),
});

// Prove every destination against its full declared range, independently of
// runtime visibility. Scale peaks and gain checks use these same magnitudes.
export function checkBindings(node, slot, rows) {
  if (node.when) {
    assert(slot, "Scene node condition");
    checkCondition(node.when, slot);
  }
  const peaks = {};
  if (!node.bind) return peaks;
  assert(
    slot && rows && Object.keys(node.bind).length,
    "Expected nonempty binding and local layout",
  );
  for (const [key, value] of Object.entries(node.bind)) {
    const i = key === "above" ? value[0] : value;
    assert(i < rows.length, "Invalid layout reference");
    if (key === "above") continue;
    const [lo, hi] = rows[i].range;
    const peak = Math.max(Math.abs(lo), Math.abs(hi));
    assert(peak <= bounds[key], "Binding range");
    peaks[key] = peak;
  }
  return peaks;
}
