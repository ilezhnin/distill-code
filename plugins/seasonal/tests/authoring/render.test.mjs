// node --test tests/authoring/render.test.mjs
import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build, normalizePath } from "vite";

const root = fileURLToPath(new URL("../../authoring/", import.meta.url));
const entry = fileURLToPath(new URL("./stage.tsx", import.meta.url));
const stages = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
];

test("winter art resolves locally and paints in both palettes", async (t) => {
  const result = await build({
    root,
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      write: false,
      lib: { entry, name: "Stage", formats: ["iife"], fileName: "stage" },
    },
  });
  const { output } = Array.isArray(result) ? result[0] : result;
  const chunk = output.find((file) => file.type === "chunk");
  for (const id of chunk.moduleIds.filter(isAbsolute).map(normalizePath)) {
    assert.ok(
      id === normalizePath(entry) ||
        id.startsWith(normalizePath(root)) ||
        /\/node_modules\/(react|react-dom|scheduler)\//.test(id),
      `Unexpected source outside authoring: ${id}`,
    );
  }
  const css = output.find((file) => file.fileName.endsWith(".css")).source;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({
    offline: true,
    viewport: { width: 1660, height: 1260 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setContent(`<!doctype html><style>${css}
    body { margin: 0; --app-sidebar-outer-width: 430px }
    section { position: relative; overflow: clip; margin-bottom: 6px }
    [data-seasonal-slot] { overflow: visible; margin-top: 18px }
    [data-seasonal-chat-atmosphere] { container: seasonal-chat / size }
    .kit-corner-piece, .kit-piece { transition: none }
  </style><body class="seasonal-layer"></body>`);
  await page.addScriptTag({ content: chunk.code });

  const ids = new Set();
  for (const stage of stages) {
    const frames = [];
    for (const palette of ["light", "dark"]) {
      const info = await page.evaluate(
        ([name, colors]) => {
          window.Stage.draw(name, colors);
          const sections = [...document.querySelectorAll("section")];
          const scenes = [...document.querySelectorAll(".seasonal-scene")];
          return {
            drawn: sections.filter((s) => s.querySelector("svg, .kit-tint"))
              .length,
            scenes: scenes.map((s) => [
              s.id,
              [
                ...new Set(
                  s
                    .getAnimations({ subtree: true })
                    .map((a) => a.effect.getTiming())
                    .filter((timing) => timing.iterations === 1)
                    .map((timing) => timing.duration),
                ),
              ],
            ]),
            pins: scenes.every((s) =>
              s
                .querySelector(".kit-ledge")
                .getAnimations({ subtree: true })
                .some((a) => a.effect.target.matches(".kit-part")),
            ),
            loops: document
              .getAnimations()
              .some((a) => a.effect.getTiming().iterations === Infinity),
          };
        },
        [stage, palette],
      );
      assert.equal(info.drawn, 13, stage);
      assert.equal(info.scenes.length, 3);
      assert.ok(info.pins && info.loops);
      for (const [id, times] of info.scenes) {
        assert.deepEqual(times, [id === "bullfinch" ? 12800 : 14000], id);
        ids.add(id);
      }
      frames.push(await page.screenshot({ omitBackground: true }));
    }
    assert.ok(!frames[0].equals(frames[1]), `${stage} ignored palette`);
  }
  assert.deepEqual([...ids].sort(), [
    "bullfinch",
    "fox-pounce",
    "midnight-clock",
    "sleigh-delivery",
    "snowman-build",
  ]);
  assert.deepEqual(errors, []);
});
