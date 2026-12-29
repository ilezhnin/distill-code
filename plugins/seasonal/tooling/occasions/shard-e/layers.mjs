import assert from "node:assert/strict";
import {
  EASE,
  easeCss,
  valueAt,
} from "../../../authoring/scripts/seasonal-scenes/keys.mjs";
import { backgrounds } from "./responsive.mjs";

const eases = new Map(Object.keys(EASE).map((name) => [easeCss(name), name]));
function still(track, curves, at, where) {
  assert(
    !track.loop && !track.delayMs && track.direction === "normal",
    `${where}: expected a one-shot puppet track`,
  );
  const keys = track.keys.map(([offset, , ...values], i) => {
    const c = i ? curves[track.keys[i - 1][1]] : "linear";
    const css = Array.isArray(c) ? `cubic-bezier(${c.join(", ")})` : c;
    const ease = c === "hold" ? "cut" : eases.get(css);
    assert(ease, `${where}: unsupported score easing ${css}`);
    return [offset, values, ease];
  });
  return valueAt(keys, at / track.durationMs);
}

// A child crop with no transform can carry its parent pin directly.
// Translate the pivot by the opposite amount, preserving the rotation.
function flatten(node) {
  if (!node.children) return node;
  node.children = node.children.map(flatten);
  const [leaf] = node.children;
  if (
    node.response === "saturate" &&
    node.children.length === 1 &&
    !node.tracks &&
    !leaf.response
  ) {
    return {
      ...leaf,
      x: node.x + leaf.x,
      y: node.y + leaf.y,
      response: node.response,
    };
  }
  if (
    node.children.length !== 1 ||
    leaf.kind !== "image" ||
    leaf.base ||
    leaf.tracks ||
    leaf.response ||
    node.clip ||
    node.bind
  )
    return node;
  const [px, py] = node.pivot ?? [0, 0];
  const { children, ...parent } = node;
  return {
    ...parent,
    ...leaf,
    x: node.x + leaf.x,
    y: node.y + leaf.y,
    pivot: [px - leaf.x, py - leaf.y],
  };
}

function freeze(node, curves, at, path) {
  for (const track of node.tracks ?? []) {
    if (track.loop) continue;
    const v = still(track, curves, at, path);
    node.base ??= {};
    track.fields.forEach((f, i) => {
      node.base[f] = v[i];
    });
  }
  for (const child of node.children ?? []) freeze(child, curves, at, path);
}

export function layers(id, data, scheme, curves, scenes) {
  const slots = backgrounds(id, data, scheme);
  const cast = [];
  for (const { name, slot, width, height, run, side, root } of data.layers) {
    const right = side === "right" || side === "light";
    const scale = slot === "avatar" || slot === "toast-emblem";
    const layer = {
      when: { scheme },
      width,
      height,
      root,
      fit: run ? "stretch" : scale ? "contain" : "fixed",
      anchor: scale ? [0.5, 0.5] : [right ? 1 : 0, 1],
    };
    if (slot === "scene") {
      const scene = scenes.find((s) => s.id === name);
      const at =
        { "snowman-build": 9800, "fox-pounce": 3500, bullfinch: 3200 }[name] ??
        scene.durationMs / 2;
      freeze(root, curves, at, name);
      layer.root = flatten(root);
      cast.push({ ...scene, layers: [layer] });
      continue;
    }
    if (slot === "sidebar-rim" && !run) {
      if (side === "right") layer.when.minWidth = 380;
      else layer.edgeFade = { rightPx: 32, belowWidth: 380, mode: "shrink" };
    }
    if (slot === "chat-rim" && right) layer.when.minWidth = 860;
    if (slot === "avatar")
      layer.when[width === 36 ? "maxWidth" : "minWidth"] = 72 + 2 ** -46;
    let item = slots.find((s) => s.slot === slot);
    if (!item) {
      item = { slot, layers: [] };
      slots.push(item);
    }
    item.layers.push(layer);
  }
  assert.equal(cast.length, scenes.length);
  return { slots, scenes: cast, card: data.card };
}
