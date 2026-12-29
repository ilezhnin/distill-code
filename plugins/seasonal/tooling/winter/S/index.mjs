import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import {
  EASE,
  easeCss,
  valueAt,
} from "../../../authoring/scripts/seasonal-scenes/keys.mjs";
import { mapTrack } from "../../motion.mjs";
import { collect } from "../../paper.mjs";
import { studio } from "./studio.mjs";

// A readable pose from each score, before the puppets exit. The host skips
// scenes entirely in reduced motion. The still is for inspecting the art.
const stillMs = {
  "snowman-build": 9800,
  "sleigh-delivery": 3800,
  "fox-pounce": 3500,
  bullfinch: 3200,
  "midnight-clock": 10900,
};

// All five scenes have the same foreground. Compare the drawing with local
// React SVG ids normalized before allocating a single crop for the wing.
function shareWing() {
  const wings = [...document.querySelectorAll(".seasonal-scene")].map((el) => {
    const wing = el.lastElementChild;
    if (
      !wing.matches(".kit-ledge-wing") ||
      wing.getAnimations({ subtree: true }).length
    )
      throw Error(`${el.id}: expected a static composer wing`);
    return wing;
  });
  const markup = (el) =>
    [...el.querySelectorAll("[id]")].reduce(
      (html, node, i) => html.replaceAll(node.id, `local-${i}`),
      el.outerHTML,
    );
  const first = markup(wings[0]);
  for (const wing of wings.slice(1)) {
    if (markup(wing) !== first)
      throw Error(`${wing.parentElement.id}: distinct foreground`);
    wing.remove();
  }
  const holder = document.createElement("div");
  holder.id = "wing";
  holder.style.cssText = "position:relative;width:360px;height:34px";
  holder.append(wings[0]);
  document.body.append(holder);
}

// The score helper takes the incoming ease on the next key. Wire keys
// specify the outgoing ease. Match the rounded CSS actually emitted.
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

async function palette(draw, scheme) {
  const { page, stages, scenes } = await draw(scheme, 3);
  try {
    await page.evaluate(shareWing);
    const { drawings, curves, size } = await page.evaluate(collect, [
      ...scenes.map((scene) => scene.id),
      "wing",
    ]);
    const image = {
      id: `winter-scenes-${scheme}`,
      width: size.width * 3,
      height: size.height * 3,
    };
    const wing = convert(drawings.wing.root, image.id, curves, 0, "wing");
    assert.equal(wing.kind, "image");
    const layers = scenes.map(({ id, durationMs }) => {
      const { root, w, h, sceneDuration } = drawings[id];
      const path = `${scheme}/${id}`;
      assert(
        w === 360 &&
          h === 34 &&
          sceneDuration === durationMs &&
          root.response === "puppet" &&
          !root.tracks &&
          Object.hasOwn(stillMs, id),
        `${path}: unexpected stage, timing or puppet root`,
      );
      const puppet = convert(root, image.id, curves, stillMs[id], path);
      return {
        when: { scheme },
        width: w,
        height: h,
        fit: "fixed",
        anchor: [0, 1],
        root: { kind: "group", x: 0, y: 0, children: [puppet, wing] },
      };
    });
    await page.setViewportSize(size);
    await page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      if (document.getAnimations().length) throw Error("Scene atlas is moving");
    });
    const png = await page.screenshot({ omitBackground: true });
    return { stages, scenes, layers, curves, image, png };
  } finally {
    await page.close();
  }
}

// stages[stage] is an ordered Scene[]. Each selection references the same
// two images and local curve table. Treat the shared scene trees as immutable.
export async function compile() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    const draw = await studio(browser);
    const dark = await palette(draw, "dark");
    const light = await palette(draw, "light");
    assert.deepEqual(dark.stages, light.stages);
    assert.deepEqual(dark.scenes, light.scenes);
    assert.deepEqual(dark.curves, light.curves);
    const scenes = new Map(
      dark.scenes.map((scene, i) => [
        scene.id,
        { ...scene, layers: [dark.layers[i], light.layers[i]] },
      ]),
    );
    return {
      stages: Object.fromEntries(
        Object.entries(dark.stages).map(([stage, ids]) => [
          stage,
          ids.map((id) => scenes.get(id)),
        ]),
      ),
      images: [dark.image, light.image],
      resources: new Map([
        [dark.image.id, dark.png],
        [light.image.id, light.png],
      ]),
      curves: dark.curves,
    };
  } finally {
    await browser.close();
  }
}
