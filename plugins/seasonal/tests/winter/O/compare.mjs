// node tests/winter/O/compare.mjs <baseline checkout> <new evidence directory>
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { validate } from "../../../tooling/validate.mjs";
import { compile } from "../../../tooling/winter/O/index.mjs";
import { studio } from "../../../tooling/winter/O/studio.mjs";
import { sheet } from "../../export/sheet.mjs";
import { player } from "../../pack-format/player.mjs";
import { fragment } from "../complete.mjs";
import { arrange, install } from "./render.mjs";

const [, , baseline, dir] = process.argv;
assert(
  baseline && dir,
  "Expected baseline checkout and new evidence directory",
);
const sizes = [
  ["ambient", 188, 859, 240],
  ["buildup", 379, 1075, 360],
  ["celebration", 380, 1076, 550],
  ["new-year-countdown", 212, 1555, 630],
  ["new-year", 430, 1556, 800],
  ["afterglow", 164, 860, 420],
];
const png = (bytes) => `data:image/png;base64,${bytes.toString("base64")}`;

function layout(side, chat, composer) {
  const boxes = [];
  function add(slot, width, height) {
    boxes.push({ id: `${slot}-${width}`, slot, width, height });
  }
  add("sidebar-rim", side, 9);
  add("chat-rim", chat, 9);
  if (chat === 860) add("chat-rim", 859, 9);
  add("chat-hang", chat, 17);
  add("composer", composer, 9);
  add("avatar", 36, 36);
  add("avatar", 160, 160);
  add("toast-rim", 330, 9);
  add("toast-card", side < 212 ? 252 : 356, side < 212 ? 96 : 74);
  add("toast-emblem", 28, 28);
  return boxes;
}

function checkTracks(pack) {
  function* tracks(node) {
    yield* node.tracks ?? [];
    for (const child of node.children ?? []) yield* tracks(child);
  }
  const layers = (slot) => pack.slots.find((s) => s.slot === slot).layers;
  for (const { root } of layers("toast-emblem")) {
    const [land, ...others] = tracks(root);
    assert.deepEqual(others, []);
    assert.deepEqual(
      [
        land.fields,
        land.delayMs,
        land.durationMs,
        land.loop,
        land.keys[0][2],
        land.keys.at(-1)[2],
      ],
      [["angle"], 120, 1400, false, -20, 0],
    );
    assert.deepEqual(root.pivot, [14, 3.36]);
  }
  for (const { root, when } of layers("chat-hang")) {
    const turns = [...tracks(root)].filter((t) => t.fields.includes("angle"));
    const gust = turns.filter((t) => t.durationMs === 576000);
    assert.equal(turns.length, 2 * gust.length);
    if (when.maxWidth === 1076) assert(gust.length);
    for (const t of gust) {
      // The shared exporter splits closed curves at their peak. Count the
      // common knot once and check the actual values at the loop boundary.
      const knots = t.keys
        .slice(0, -1)
        .reduce((n, [, index]) => n + pack.curves[index].length - 1, 1);
      assert.equal(knots, 508);
      assert.equal(t.keys[0][2], t.keys.at(-1)[2]);
    }
  }
  for (const { root } of layers("sidebar-rim").filter(
    (l) => l.anchor[0] === 0,
  )) {
    assert([...tracks(root)].some((t) => t.fields.includes("skewX")));
  }
}

const reference = await studio(resolve(baseline));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
const metrics = [],
  stats = {};
async function compare(stage, pack, resources, palette, layout) {
  const source = await browser.newPage({
    offline: true,
    deviceScaleFactor: 3,
    viewport: { width: 1600, height: 450 },
  });
  const target = await browser.newPage({ offline: true });
  try {
    await reference(source, stage, palette, layout);
    const card = pack.slots.find((s) => s.slot === "toast-card")[palette];
    const boxes = await source.evaluate(arrange, { boxes: layout, card });
    const images = Object.fromEntries(
      [...resources].map(([id, b]) => [id, png(b)]),
    );
    await target.addScriptTag({
      content: `window.player=${player.toString()}`,
    });
    await target.evaluate(install, { pack, images, palette, boxes });
    for (const ms of [0, 120, 280, 820, 1520, 17321, null]) {
      if (ms === null) await source.emulateMedia({ reducedMotion: "reduce" });
      await source.evaluate((time) => {
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = time ?? 0;
        }
      }, ms);
      const src = png(await source.screenshot({ omitBackground: true }));
      const rows = (preview) =>
        target.evaluate(
          ([src, ms, preview]) => window.rows(src, ms, preview),
          [src, ms, preview],
        );
      const options = { palette, intensity: 1, zoom: 3 };
      const result = await target.evaluate(sheet, {
        ...options,
        originals: await rows(false),
      });
      for (const row of result.metrics) metrics.push({ stage, ...row });
      if (ms === 280 && ["ambient", "new-year"].includes(stage)) {
        const preview = await target.evaluate(sheet, {
          ...options,
          originals: await rows(true),
          capture: true,
        });
        await writeFile(
          join(dir, `${stage}-${palette}.png`),
          Buffer.from(preview.image, "base64"),
          { flag: "wx" },
        );
      }
    }
  } finally {
    await source.close();
    await target.close();
  }
}
try {
  await mkdir(dir);
  for (const [stage, ...widths] of sizes) {
    const { resources, ...drawing } = process.env.WINTER_ROOT
      ? fragment(stage, "O")
      : await compile(stage, browser);
    const pack = {
      format: "DecorationPack/1",
      id: `w-${stage}`,
      ...drawing,
      scenes: [],
      completion: null,
    };
    stats[stage] = validate(pack, resources);
    checkTracks(pack);
    for (const palette of ["dark", "light"])
      await compare(stage, pack, resources, palette, layout(...widths));
  }
  await writeFile(
    join(dir, "checks.json"),
    JSON.stringify({ browser: browser.version(), stats, metrics }, null, 2),
    { flag: "wx" },
  );
  const worst = {};
  for (const row of metrics) {
    const slot = row.name.replace(/-\d+$/, "");
    if (!worst[slot] || row.rgbMAE > worst[slot].rgbMAE) worst[slot] = row;
  }
  for (const { name, rgbMAE } of Object.values(worst))
    console.log(`${name} worst RGB MAE ${rgbMAE.toFixed(3)}`);
  for (const row of metrics)
    assert(
      row.reference && row.painted && row.rgbMAE <= 4 && row.alphaMAE <= 4,
      JSON.stringify(row),
    );
  console.log(`${metrics.length} comparisons passed`);
} finally {
  await browser.close();
}
