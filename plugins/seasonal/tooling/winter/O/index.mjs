import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { mapTrack } from "../../motion.mjs";
import { collect } from "../../paper.mjs";
import { capture } from "./capture.mjs";
import { prepare } from "./prepare.mjs";
import { studio } from "./studio.mjs";

const density = 3;
const stages = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
];
const authoring = fileURLToPath(
  new URL("../../../authoring/", import.meta.url),
);

// Widths are the allocated inset. The seasonal-chat query sees 24px more.
// Only afterglow keeps the garden when the small lamp is present.
function layout(stage) {
  const boxes = [];
  function add(slot, width, height, when = {}, side) {
    boxes.push({ id: `art${boxes.length}`, slot, width, height, when, side });
  }
  add("sidebar-rim", 430, 9, {}, "left");
  add("sidebar-rim", 430, 9, { minWidth: 380 }, "right");
  for (const slot of ["chat-rim", "chat-hang"]) {
    const rim = slot === "chat-rim";
    const height = rim ? 9 : 17;
    const side = rim ? "left" : undefined;
    add(slot, 1050, height, { maxWidth: 1076 }, side);
    add(slot, 1076, height, { minWidth: 1076, maxWidth: 1556 }, side);
    add(slot, 1556, height, { minWidth: 1556 }, side);
    if (rim)
      add(
        slot,
        1556,
        9,
        { minWidth: stage === "afterglow" ? 860 : 1076 },
        "right",
      );
  }
  add("composer", 550, 9, {}, "left");
  add("composer", 550, 9, {}, "right");
  // CSS uses a strict >72 query. The wire has inclusive lower bounds.
  const large = 72 + 2 ** -46;
  add("avatar", 36, 36, { maxWidth: large });
  add("avatar", 160, 160, { minWidth: large });
  add("toast-rim", 128, 9, {}, "left");
  add("toast-emblem", 28, 28);
  return boxes;
}

function convert(node, image, where) {
  const { x, y, w, h, u, v, children, tracks, origin, still } = node;
  assert(
    !node.rest && !node.faces && !node.response,
    `${where} unsupported group`,
  );
  if (!children) {
    assert(!tracks && !origin && !still && w && h, `${where} unexpected leaf`);
    return {
      kind: "image",
      x,
      y,
      image,
      width: w,
      height: h,
      source: [u, v, w, h].map((n) => n * density),
    };
  }
  assert(children.length, `${where} empty group`);
  const group = {
    kind: "group",
    x,
    y,
    children: children.map((child, i) =>
      convert(child, image, `${where}/${i}`),
    ),
  };
  if (origin) group.pivot = origin;
  if (still) group.base = still;
  if (tracks) {
    group.tracks = tracks.map((track, i) =>
      mapTrack(track, `${where}/track ${i}`),
    );
    const fields = group.tracks.flatMap((t) => t.fields);
    assert.equal(
      new Set(fields).size,
      fields.length,
      `${where} overlapping channels`,
    );
  }
  return group;
}

function layer(box, drawing, image, scheme) {
  const { slot, side, width, height, when, id } = box;
  const where = `${image}/${slot}/${id}`;
  assert(
    drawing.w === width && drawing.h === height && !drawing.sceneDuration,
    `${where} layout changed`,
  );
  const right = side === "right";
  const scale = slot === "avatar" || slot === "toast-emblem";
  const root = convert(drawing.root, image, where);
  const result = {
    when: { scheme, ...when },
    width,
    height,
    fit: scale ? "contain" : "fixed",
    anchor: scale ? [0.5, 0.5] : [right ? 1 : 0, 1],
    root,
  };
  // Right roots retain the measured position (including the 378px reserve)
  // in the sample box. The fixed anchor adds exactly W - sampleWidth.
  if (slot === "sidebar-rim" && !right)
    result.edgeFade = { rightPx: 32, belowWidth: 380, mode: "shrink" };
  return result;
}

// Local curve indices. Merge by remapping track keys when joining other shards.
// An optional caller-owned browser can be reused across all six stages.
export async function compile(stage, browser) {
  assert(stages.includes(stage), "Unknown winter stage");
  const boxes = layout(stage);
  const slots = Array.from(new Set(boxes.map((b) => b.slot)), (slot) => ({
    slot,
    layers: [],
  }));
  const card = { slot: "toast-card" };
  slots.push(card);
  const images = [],
    resources = new Map();
  const render = await studio(authoring);
  const curves = [];
  const indices = new Map();
  const session =
    browser ??
    (await chromium.launch({ executablePath: process.env.CHROMIUM }));
  try {
    for (const scheme of ["dark", "light"]) {
      const image = `o-${stage}-${scheme}`;
      const page = await session.newPage({
        offline: true,
        deviceScaleFactor: density,
        // Lay out the entire atlas in its final viewport from the first paint.
        viewport: { width: 512, height: 720 },
      });
      try {
        const names = await render(page, stage, scheme, [
          ...boxes,
          { id: "card", slot: card.slot, width: 356, height: 74 },
        ]);
        assert.deepEqual(
          names.sort(),
          slots.map((s) => s.slot).sort(),
          "Unexpected winter slots",
        );
        card[scheme] = await page.evaluate(prepare, boxes);
        const data = await page.evaluate(
          collect,
          boxes.map((b) => b.id),
        );
        // The paper exporter retains source curves even after splitting a
        // closed loop. Publish only the segments actually used by this pack.
        const local = data.curves.map((curve) => JSON.stringify(curve));
        function bind(node) {
          for (const track of node.tracks ?? []) {
            for (const key of track.keys) {
              const value = local[key[1]];
              assert(value, `${image} missing curve`);
              if (!indices.has(value))
                indices.set(value, curves.push(data.curves[key[1]]) - 1);
              key[1] = indices.get(value);
            }
          }
          node.children?.forEach(bind);
        }
        for (const box of boxes) {
          const item = layer(box, data.drawings[box.id], image, scheme);
          bind(item.root);
          slots.find((s) => s.slot === box.slot).layers.push(item);
        }
        const { width, height } = data.size;
        assert(height * density <= 4096, `${image} exceeds atlas height`);
        resources.set(image, await capture(page, data.size, density));
        images.push({
          id: image,
          width: width * density,
          height: height * density,
        });
      } catch (error) {
        throw Error(`${image}: ${error.message}`, { cause: error });
      } finally {
        await page.close();
      }
    }
    return { slots, images, curves, resources };
  } finally {
    if (!browser) await session.close();
  }
}
