import assert from "node:assert/strict";
import test from "node:test";
import { table } from "../../../tooling/responsive-validation.mjs";
import { capturePalette, placeAt } from "../../../tooling/winter/F/index.mjs";
import { background } from "../../../tooling/winter/F/responsive.mjs";
import { studio } from "../../../tooling/winter/F/studio.mjs";
import { resolve } from "./resolve.mjs";

test("audit_seasonal_9_control", () => {
  for (const termsFirst of [false, true]) {
    const { row, layout } = table({ termsFirst });
    assert.throws(() => row(Array(5).fill(["width", 1])), /Layout budget/);
    for (let i = 0; i < 512; i++) assert.equal(row([["width", i]]), i);
    assert.equal(row([["width", 0]]), 0);
    assert.throws(() => row([["width", 512]]), /Layout budget/);
    assert.equal(layout.length, 512);
    assert.deepEqual(table({ termsFirst }).layout, []);
  }
});

function near(actual, expected) {
  assert(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
}

test("resize one serialized field with the same inset and different clearance", async (t) => {
  const session = await studio();
  t.after(() => session.browser.close());
  const data = await capturePalette(session, "new-year", "dark", 1440);
  const home = {
    view: "home",
    scheme: "dark",
    width: 1440,
    height: 1060,
    sidebarWidth: 212,
    queue: false,
  };
  const slots = JSON.parse(
    JSON.stringify(
      ["home", "chat"].map((view) => ({
        slot: view === "home" ? "shell-background" : "chat-background",
        layers: background(data, view),
      })),
    ),
  );
  const sample = (box, pack = slots) => resolve(pack, box)[0].layers;
  function check(box, pack = slots) {
    const layers = sample(box, pack);
    const expected = placeAt(data, box.view, box)[0].layers;
    const lamp = layers.find((l) => l.root.response === "offset")?.root;
    const light = expected.find((l) => l.root.response === "offset")?.root;
    assert.equal(!!lamp, !!light);
    if (light) {
      near(lamp.x, light.x);
      assert.equal(lamp.children.length, light.children.length);
      lamp.children.forEach((child, i) => {
        const want = light.children[i];
        if (child.clip) {
          assert.deepEqual(child.clip, want.clip);
          near(child.children[0].x, want.children[0].x);
          near(child.children[0].y, want.children[0].y);
        } else {
          near(child.x, want.x);
          near(child.y, want.y);
          near(child.width * child.base.sx, want.width);
          near(child.height * child.base.sy, want.height);
          assert.deepEqual(child.tracks, want.tracks);
        }
      });
    }
    const paper =
      layers.find(
        (l) => l.root.children[0].children?.[0]?.response === "offset",
      )?.root.children ?? [];
    const pieces = expected.filter(
      (l) => l.root.children[0].response === "offset",
    );
    assert.equal(paper.length, pieces.length);
    pieces.forEach(({ root }, i) => {
      const got = paper[i];
      near(got.x + (got.base.ux ?? 0) * box.width, root.x);
      near(got.y + (got.base.uy ?? 0) * box.height, root.y);
      near(got.base.sx, root.base.sx);
      near(got.base.sy, root.base.sy);
    });
  }
  for (const height of [70, 71, 979.99, 980, 1060])
    for (const width of [1116, 1328.5, 1440, 1599.99, 1600, 2107])
      for (const sidebarWidth of [0, 212, 330, 430])
        for (const queue of [false, true])
          check({ ...home, height, width, sidebarWidth, queue });
  for (const width of [959.99, 960, 1100, 1204.5, 1440, 1900])
    check({ ...home, view: "chat", width });
  assert.deepEqual(sample({ ...home, height: 39.99 }), []);

  const occupied = { ...home, queue: true };
  const wrong = structuredClone(slots);
  for (const row of wrong[0].layers[0].layout)
    if (row.when) delete row.when.clear;
  assert.throws(() => check(occupied, wrong), assert.AssertionError);

  // A regular path must retain both its own tier and its amplitude.
  const [, field] = slots[0].layers;
  const paths = field.root.children.flatMap(
    (w) => w.children[0].children[0].children,
  );
  const path = paths.find(
    (p) => p.when.minWidth > 960 && p.when.minWidth < 1600,
  );
  assert(path);
  const at = (width) =>
    sample({ ...home, width, height: 1160 })[1]
      .root.children.flatMap((w) => w.children[0].children[0].children)
      .filter(
        (p) =>
          p.tracks[0].durationMs === path.tracks[0].durationMs &&
          p.tracks[0].delayMs === path.tracks[0].delayMs,
      );
  const tier = path.when.minWidth;
  assert.equal(at(tier - 0.01).length, 0);
  const travel = at(tier)[0].tracks[0];
  delete path.when.minWidth;
  assert.equal(at(tier - 0.01).length, 1);
  delete path.bind.txGain;
  assert.notDeepEqual(at(tier)[0].tracks[0].keys, travel.keys);
});
