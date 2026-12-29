// node --test tests/winter/F/parity/controls.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { studio } from "../../../../tooling/winter/F/studio.mjs";
import { replay } from "../replay.mjs";
import { failures } from "./checks.mjs";
import { capture } from "./reference.mjs";

// Replay snapshots as in-memory layers. Only the candidate is clipped or
// given a wrong condition. Never change the reference CSS or a shipped pack.
function layer(image, width, height, when = {}, clip) {
  return {
    when,
    width,
    height,
    fit: "fixed",
    anchor: [0, 1],
    root: {
      kind: "group",
      x: 0,
      y: 0,
      clip,
      children: [
        {
          kind: "image",
          x: 0,
          y: 0,
          image,
          width,
          height,
          source: [0, 0, width, height],
        },
      ],
    },
  };
}

test("winter comparison discriminates defects from identical pixels", async (t) => {
  const session = await studio();
  t.after(() => session.browser.close());
  const page = await session.original("new-year", "dark");
  const cdp = await page.context().newCDPSession(page);
  const settings = { scheme: "dark", scale: 1, ms: 2000, intensity: 1 };
  async function compare(frame, ref, layers, images = [["clean", ref]]) {
    const slot = frame.view === "chat" ? "chat-background" : "shell-background";
    await page.evaluate(replay, {
      slots: [{ slot, layers }],
      curves: [],
      images,
    });
    const result = await page.evaluate((opts) => window.compare(opts), {
      ...frame,
      ref,
      savePair: false,
    });
    const issues = failures({ ...frame, ...result });
    // Each flattened snapshot has the right pixels but no travel tracks.
    assert(issues.includes("particle density"));
    return {
      ...result,
      visual: issues.filter((s) => s !== "particle density"),
    };
  }

  const chat = { ...settings, view: "chat", width: 1204, height: 796 };
  const ref = await capture(page, cdp, chat);
  const clean = await compare(chat, ref, [layer("clean", 1204, 796)]);
  assert.deepEqual(clean.visual, []);
  assert.equal(clean.rel, 0);
  assert.equal(clean.particles.missing, 10);
  assert.equal(clean.particles.pack, 0);

  await t.test("empty replacement loses exactly one frame of ink", async () => {
    const empty = await compare(chat, ref, []);
    assert.equal(empty.rel, 1);
    assert(empty.mae < 4);
    assert(empty.visual.includes("visible ink"));
  });
  await t.test("removing just the two illuminated hairlines", async () => {
    const cut = await compare(chat, ref, [
      layer("clean", 1204, 796, {}, [1, 1, 1203, 795]),
    ]);
    assert.deepEqual(cut.visual, ["top edge light", "left edge light"]);
  });
  await t.test("light cut at the 148 px strip boundary", async () => {
    const cut = await compare(chat, ref, [
      layer("clean", 1204, 796, {}, [0, 0, 148, 796]),
      layer("clean", 1204, 796, {}, [600, 0, 604, 796]),
    ]);
    assert(cut.visual.includes("glow seam"));
  });
  await t.test("Home enlargement delayed from 980 to 981 px", async () => {
    const home = { ...settings, view: "home", width: 1440, height: 980 };
    const small = await capture(page, cdp, { ...home, height: 979 });
    const tall = await capture(page, cdp, home);
    const at = (height) =>
      compare(
        home,
        tall,
        [
          layer("small", 1440, 979, { maxHeight: height }),
          layer("tall", 1440, 980, { minHeight: height }),
        ],
        [
          ["small", small],
          ["tall", tall],
        ],
      );
    assert.deepEqual((await at(980)).visual, []);
    const shifted = await at(981);
    assert(shifted.visual.includes("Home lamp sizing"));
    assert(shifted.visual.includes("Home village sizing"));
  });
});
