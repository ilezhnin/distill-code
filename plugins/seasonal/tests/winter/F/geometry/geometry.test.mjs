// node --test tests/winter/F/geometry/geometry.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import {
  cornerPlacement,
  marginPlacement,
} from "../../../../tooling/winter/F/geometry.mjs";
import {
  pinCornerMoon,
  resizeSurface,
  studio,
} from "../../../../tooling/winter/F/studio.mjs";

const home = {
  view: "home",
  width: 1440,
  height: 1060,
  sidebarWidth: 212,
  queue: false,
};
const lamp = { slot: "shell-left", width: 330, height: 336, least: 0.29 };
const village = { slot: "chat-right", width: 344, height: 250, least: 0.28 };
const bursts = { ...village, height: 504 };

test("Home and chat use different available space for the same drawings", () => {
  const place = (p, box) => marginPlacement(p, { ...home, ...box });
  assert.equal(place(lamp).width, 330);
  assert.equal(place(lamp).stillScale, 0.78);
  assert.equal(place(village).width, 330);
  assert.equal(place(bursts).height, 340);
  assert.equal(place(lamp, { height: 979 }).width, 258);
  assert.equal(place(lamp, { height: 980 }).height, 300);
  assert.equal(place(lamp, { queue: true }).width, 258);
  assert.equal(place(lamp, { queue: true }).stillScale, 1);
  assert.equal(place(village, { view: "chat" }).width, 266);
  assert.equal(place(village, { width: 1328 }).width, 324);
  assert.equal(place(village, { width: 1329 }).width, 324.45);
  assert.equal(place(lamp, { width: 1599 }).stillScale, 0.78);
  assert.equal(place(lamp, { width: 1600 }).stillScale, 1);
  // Same 258px host strip, different shell widths.
  assert.equal(place(village, { width: 1600, sidebarWidth: 372 }).width, 258);
  assert.equal(place(village, { height: 70 }), null);
  assert.equal(place(village, { height: 71 }).height, 71);
});

test("corner conditions cannot use sidebar width as a viewport proxy", () => {
  const box = { width: 430, height: 183 };
  assert.throws(() => cornerPlacement("afterglow", box), /viewport/);
  const sky = (windowWidth, stage = "afterglow") =>
    cornerPlacement(stage, { ...box, windowWidth }).moon;
  assert.equal(sky(1539), true);
  assert.equal(sky(1540), false);
  assert.equal(sky(1539, "new-year"), false);
});

// Read source dimensions and actual CSS layout independently of the fit.
function measureMargins(view) {
  const section = document.getElementById(view);
  return [...section.querySelectorAll(".kit-margin")].map((el) => {
    const { side, anchor } = el.dataset;
    const style = getComputedStyle(el);
    const value = (name) => parseFloat(style.getPropertyValue(`--kit-${name}`));
    const piece = el.querySelector(".kit-piece");
    const still = piece.querySelector(".kit-lamp-still");
    const { x, y, width, height } = piece.getBoundingClientRect();
    return {
      anchor,
      slot: `${view === "home" ? "shell" : "chat"}-${side}`,
      width: value("width"),
      height: value("height"),
      least: value("least"),
      actual: width ? { x, y, width, height } : null,
      still: still && getComputedStyle(still).scale,
    };
  });
}

const stages = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
];

async function checkMargins(page, box) {
  // Keep the window wider than 1600 even when the kit container is narrow.
  await resizeSurface(page, { windowWidth: 1800, ...box });
  const pieces = await page.evaluate(measureMargins, box.view);
  assert(pieces.length >= 3);
  for (const piece of pieces) {
    const left = piece.slot.endsWith("-left");
    assert.equal(piece.anchor, left ? "top-corner" : "bottom-corner");
    const expected = marginPlacement(piece, box);
    const label = JSON.stringify({ box, piece, expected });
    assert.equal(!!piece.actual, !!expected, label);
    if (!expected) continue;
    // Spare and piece dimensions each snap to Chromium layout units.
    for (const key of ["x", "y", "width", "height"]) {
      assert(Math.abs(expected[key] - piece.actual[key]) < 0.05, label);
    }
    if (piece.still)
      assert.equal(
        piece.still,
        expected.stillScale === 1 ? "none" : "0.78",
        label,
      );
  }
}

async function checkCorner(page, stage, box) {
  const { width, height, windowWidth } = box;
  await resizeSurface(page, {
    view: "strip",
    windowWidth,
    width: 1300,
    height: height + 40,
    sidebarWidth: width,
    sidebarHeight: 40,
  });
  const actual = await page.evaluate(() => {
    const corner = document.querySelector("#strip .kit-corner");
    const piece = corner.querySelector(".kit-corner-piece");
    const moon = piece.querySelector(".christmas-corner-moon");
    const { x, y, height } = piece.getBoundingClientRect();
    if (!height) return null;
    const mask = getComputedStyle(piece).maskImage;
    return {
      x,
      y: y - corner.getBoundingClientRect().y,
      mask,
      moon: !!moon && getComputedStyle(moon).display !== "none",
    };
  });
  const expected = cornerPlacement(stage, box);
  assert.equal(!!actual, !!expected);
  if (!actual) return;
  assert.equal(actual.moon, expected.moon);
  assert.equal(actual.x, expected.x);
  assert.equal(actual.y, expected.y);
  if (!expected.fade) assert.equal(actual.mask, "none");
  else assert(actual.mask.includes(`${width - expected.fade}px`), actual.mask);
}

test("placement matches the authored CSS in Chromium", async (t) => {
  const session = await studio();
  t.after(() => session.browser.close());
  for (const stage of stages) {
    for (const scheme of ["dark", "light"]) {
      await t.test(`${stage} ${scheme}`, async (t) => {
        const page = await session.original(stage, scheme);
        t.after(() => page.close());
        for (const change of [
          {},
          { height: 979 },
          { height: 980 },
          { width: 1599 },
          { width: 1600 },
          { queue: true },
          { view: "chat" },
        ])
          await checkMargins(page, { ...home, ...change });
        if (stage === "new-year") {
          // Overshoot cap, minimum sizes, natural sizes and both gap clamps.
          for (const width of [1328, 1329, 1614, 1615, 2106, 2107])
            await checkMargins(page, { ...home, width });
          for (const width of [1115, 1116, 1117, 1583, 1584, 1611, 1612])
            await checkMargins(page, { ...home, width, height: 979 });
          for (const height of [
            70, 71, 97, 98, 141, 142, 1051, 1052, 1387, 1388,
          ])
            await checkMargins(page, { ...home, height, sidebarWidth: 0 });
          await checkMargins(page, { ...home, sidebarWidth: 430 });
        }
        for (const windowWidth of [1539, 1540]) {
          for (const [width, height] of [
            [212, 183],
            [369, 162],
            [369, 163],
            [370, 163],
            [430, 183],
          ])
            await checkCorner(page, stage, { width, height, windowWidth });
        }
        if (stage === "afterglow") {
          for (const windowWidth of [1540, 1539]) {
            await pinCornerMoon(page, windowWidth);
            await page.setViewportSize({
              width: windowWidth === 1540 ? 512 : 1900,
              height: 900,
            });
            const display = await page
              .locator("#strip .christmas-corner-moon")
              .evaluate((el) => getComputedStyle(el).display);
            assert.equal(display, windowWidth === 1540 ? "none" : "inline");
          }
        }
      });
    }
  }
});
