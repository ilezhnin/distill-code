import assert from "node:assert/strict";
import {
  EASE,
  easeCss,
  valueAt,
} from "../../../authoring/scripts/seasonal-scenes/keys.mjs";
import { mapTrack } from "../../motion.mjs";
import { collect } from "../../paper.mjs";
import { capture } from "../../winter/O/capture.mjs";

// Mid-performance poses for the inspector. Runtime reduced motion hides scenes.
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

function convert(node, image, curves, at, where) {
  const { x, y, u, v, w, h, children, origin, response, tracks } = node;
  if (!children)
    return {
      kind: "image",
      image,
      x,
      y,
      width: w,
      height: h,
      source: [u * 3, v * 3, w * 3, h * 3],
    };
  assert(
    !node.faces && !node.rest && (!response || response === "puppet"),
    `${where}: unsupported puppet geometry or intensity`,
  );
  const group = {
    kind: "group",
    x,
    y,
    children: children.map((child, i) =>
      convert(child, image, curves, at, `${where}/${i}`),
    ),
  };
  if (response) group.response = "saturate";
  if (origin) group.pivot = origin;
  if (tracks) {
    group.base = {};
    group.tracks = tracks.map((t, i) => {
      const path = `${where}/track ${i}`;
      const track = mapTrack(t, path);
      const values = still(track, curves, at, path);
      track.fields.forEach((field, j) => {
        assert(
          !Object.hasOwn(group.base, field),
          `${path}: duplicate ${field}`,
        );
        group.base[field] = values[j];
      });
      return track;
    });
  }
  return group;
}

export async function scenes(draw, id, scheme) {
  const { page, scenes } = await draw(id, scheme, null);
  try {
    await page.evaluate(() => {
      // Reuse the composer atlas for the optional foreground.
      for (const wing of document.querySelectorAll(".kit-ledge-wing"))
        wing.remove();
    });
    const { drawings, curves, size } = await page.evaluate(
      collect,
      scenes.map((s) => s.id),
    );
    // collect packs the scene SVGs edge to edge. Clip each filtered result
    // to its own atlas rectangle without changing the SVG viewport.
    await page.evaluate((drawings) => {
      for (const [id, { root }] of Object.entries(drawings)) {
        const sprites = document
          .getElementById(id)
          .querySelectorAll("svg:not(svg svg)");
        let index = 0;
        function isolate(node) {
          if (node.children) return node.children.forEach(isolate);
          const el = sprites[index++];
          if (getComputedStyle(el).clipPath !== "none")
            throw Error("Unexpected scene clip");
          const { x, y } = el.getBoundingClientRect();
          const { u, v, w, h } = node;
          el.style.clipPath = `xywh(${u - x}px ${v - y}px ${w}px ${h}px) border-box`;
        }
        isolate(root);
        if (index !== sprites.length) throw Error("Unmatched scene sprite");
      }
    }, drawings);
    const image = {
      id: `${id}-${scheme}-scenes`,
      width: size.width * 3,
      height: size.height * 3,
    };
    const png = await capture(page, size, 3);
    return {
      images: [image],
      resources: new Map([[image.id, png]]),
      curves,
      scenes: scenes.map(({ id, durationMs }) => {
        const { root, w, h, sceneDuration } = drawings[id];
        assert(w === 360 && h === 34 && sceneDuration === durationMs);
        const puppet = convert(root, image.id, curves, durationMs / 2, id);
        return {
          id,
          durationMs,
          layers: [
            {
              when: { scheme },
              width: w,
              height: h,
              fit: "fixed",
              anchor: [0, 1],
              root: puppet,
            },
          ],
        };
      }),
    };
  } finally {
    await page.close();
  }
}
