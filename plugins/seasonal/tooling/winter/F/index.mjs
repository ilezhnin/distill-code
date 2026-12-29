import assert from "node:assert/strict";
import { collect } from "../../paper.mjs";
import { mapTrack } from "../../motion.mjs";
import { arrange, prepare, showSheet } from "./atlas.mjs";
import { fieldAt } from "./fields.mjs";
import { cornerPlacement, marginPlacement, moonMaxWidth } from "./geometry.mjs";
import { background } from "./responsive.mjs";
import { lightingAt } from "./lighting.mjs";
import { pinCornerMoon, studio } from "./studio.mjs";

function cornerLayer(pieces, scheme) {
  const corner = pieces.find((p) => p.slot === "shell-corner");
  assert(
    corner.width === 430 && corner.height === 150,
    "Corner dimensions changed",
  );
  return {
    when: { scheme, view: "chat" },
    width: corner.width,
    height: corner.height,
    fit: "fixed",
    anchor: [0, 1],
    edgeFade: { rightPx: 22, belowWidth: 370 },
    root: corner.root,
  };
}

function place(data) {
  const { pieces, scheme, wide } = data;
  const corner = cornerLayer(pieces, scheme);
  if (wide) {
    const sky = corner.root.children[0];
    assert.equal(sky.kind, "image");
    assert(!sky.tracks);
    corner.root = {
      ...corner.root,
      children: [
        { ...sky, when: { maxViewportWidth: moonMaxWidth } },
        { ...sky, image: wide, when: { minViewportWidth: moonMaxWidth } },
        ...corner.root.children.slice(1),
      ],
    };
  }
  return {
    "shell-background": [
      ...background(data, "home"),
      ...background(data, "page"),
    ],
    "shell-corner": [corner, ...background(data, "strip")],
    "chat-background": background(data, "chat"),
  };
}

// Resolve a single measured surface offline. This drawing is valid only
// for that box and never substitutes for a resizable installed pack.
export function placeAt(
  { pieces, winds, stage, scheme, windowWidth },
  view,
  box,
) {
  const home = view === "home";
  const strip = view === "strip";
  const slot = strip
    ? "shell-corner"
    : view === "chat"
      ? "chat-background"
      : "shell-background";
  const layers = lightingAt(pieces, view, scheme, box);
  if (strip && cornerPlacement(stage, { ...box, windowWidth }))
    layers.push(cornerLayer(pieces, scheme));
  layers.push(...fieldAt(winds, view, scheme, box));
  if (home || view === "chat") {
    for (const piece of pieces) {
      if (
        piece.center ||
        ![home ? "shell-left" : "chat-left", "chat-right"].includes(piece.slot)
      )
        continue;
      const pos = marginPlacement(piece, { ...box, view });
      if (!pos) continue;
      const { x, y, scale } = pos;
      layers.push({
        when: home ? { view, scheme } : { scheme },
        width: 1,
        height: 1,
        anchor: [0, 0],
        fit: "fixed",
        root: {
          kind: "group",
          x,
          y,
          base: { sx: scale, sy: scale },
          children: [piece.root],
        },
      });
    }
  }
  return layers.length ? [{ slot, layers }] : [];
}

export async function capturePalette(
  session,
  stage,
  scheme,
  windowWidth,
  variants = false,
) {
  const resources = new Map(),
    images = [];
  const page = await session.original(stage, scheme);
  try {
    if (stage === "afterglow") await pinCornerMoon(page, windowWidth);
    const targets = await page.evaluate(prepare);
    const { curves, groups, tracks } = await page.evaluate(collect, null);
    assert.equal(targets.length, groups.length, "Unbound winter animation");
    let at = 0;
    const motions = groups.map((group, i) =>
      group.map(({ count, rest }) => {
        assert(count && !rest, `Unsupported transform on ${targets[i]}`);
        return Array.from({ length: count }, () =>
          mapTrack(tracks[at++], `${stage}/${targets[i]}`),
        );
      }),
    );
    assert.equal(at, tracks.length);
    const prefix = `f-${stage}-${scheme}`;
    const data = await page.evaluate(arrange, {
      motions,
      paper: `${prefix}-art`,
      lights: `${prefix}-lit`,
      corner: `${prefix}-c`,
    });
    let wide;
    const cdp = await page.context().newCDPSession(page);
    for (const [id, { width, height, density }] of Object.entries(
      data.sheets,
    )) {
      await page.setViewportSize({ width, height });
      await page.evaluate(showSheet, id);
      await cdp.send("Emulation.setDefaultBackgroundColorOverride", {
        color: { r: 0, g: 0, b: 0, a: 0 },
      });
      async function save(name) {
        const { data: encoded } = await cdp.send("Page.captureScreenshot", {
          format: "png",
          clip: { x: 0, y: 0, width, height, scale: density },
        });
        const png = Buffer.from(encoded, "base64");
        resources.set(name, png);
        images.push({
          id: name,
          width: width * density,
          height: height * density,
        });
      }
      await save(id);
      if (variants && stage === "afterglow" && id === `${prefix}-c`) {
        await pinCornerMoon(page, moonMaxWidth);
        await page.setViewportSize({ width, height });
        await page.evaluate(showSheet, id);
        wide = `${prefix}-w`;
        await save(wide);
        assert(!resources.get(wide).equals(resources.get(id)));
      }
    }
    return {
      ...data,
      wide,
      stage,
      scheme,
      windowWidth,
      curves,
      resources,
      images,
    };
  } finally {
    await page.close();
  }
}

// One stage, both palettes. Curve indices are local to this fragment.
// Like pack.mjs, keep binary data separate from all wire objects.
export async function compile(stage) {
  const session = await studio();
  try {
    const dark = await capturePalette(
      session,
      stage,
      "dark",
      moonMaxWidth - 1,
      true,
    );
    const light = await capturePalette(
      session,
      stage,
      "light",
      moonMaxWidth - 1,
      true,
    );
    const resources = new Map([...dark.resources, ...light.resources]);
    const images = [...dark.images, ...light.images];
    assert.deepEqual(
      dark.curves,
      light.curves,
      "Palette changed animation curves",
    );
    const night = place(dark);
    const day = place(light);
    const slots = Object.entries(night).map(([slot, layers]) => ({
      slot,
      layers: [...layers, ...day[slot]],
    }));
    return { slots, images, curves: dark.curves, resources };
  } finally {
    await session.browser.close();
  }
}
