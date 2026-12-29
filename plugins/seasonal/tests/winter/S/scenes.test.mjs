// node --test tests/winter/S/scenes.test.mjs
// For the full sweep, set SCENE_BASELINE to the archived captures/scenes
// directory and SCENE_EVIDENCE to a fresh output directory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";
import { validate } from "../../../tooling/validate.mjs";
import { compile } from "../../../tooling/winter/S/index.mjs";
import { studio } from "../../../tooling/winter/S/studio.mjs";
import { sheet } from "../../export/sheet.mjs";
import { player } from "../../pack-format/player.mjs";
import { fragment } from "../complete.mjs";

const baseline = process.env.SCENE_BASELINE;
const dir = process.env.SCENE_EVIDENCE;
const png = (bytes) => `data:image/png;base64,${bytes.toString("base64")}`;
const poses = {
  "snowman-build": 9800,
  "sleigh-delivery": 3800,
  "fox-pounce": 3500,
  bullfinch: 3200,
  "midnight-clock": 10900,
};
const expected = {
  ambient: ["snowman-build", "sleigh-delivery", "fox-pounce"],
  buildup: ["snowman-build", "sleigh-delivery", "bullfinch"],
  celebration: ["bullfinch", "sleigh-delivery", "snowman-build"],
  "new-year-countdown": ["snowman-build", "midnight-clock", "sleigh-delivery"],
  "new-year": ["bullfinch", "midnight-clock", "sleigh-delivery"],
  afterglow: ["fox-pounce", "sleigh-delivery", "bullfinch"],
};

function inspect(node, duration) {
  for (const track of node.tracks ?? []) {
    assert.equal(track.durationMs, duration);
    assert.equal(track.loop, false);
    for (const field of track.fields) assert(Number.isFinite(node.base[field]));
  }
  return (
    (node.tracks?.length ?? 0) +
    (node.children ?? []).reduce(
      (sum, child) => sum + inspect(child, duration),
      0,
    )
  );
}

// The slice player has one scene and uses the name "sleigh" for that
// placement. Its fixed non-scene path lets us inspect base poses without
// overriding reduced-motion suppression in the actual scene path.
function adapt(width) {
  const frame = window.frame;
  window.frame = (name, ms, zoom, intensity) => {
    const canvas = frame(
      name.endsWith(" pose") ? "rim" : "sleigh",
      ms,
      zoom,
      intensity,
    );
    if (width === 360) return canvas;
    const crop = document.createElement("canvas");
    crop.width = width * zoom;
    crop.height = canvas.height;
    crop.getContext("2d").drawImage(canvas, 0, 0);
    return crop;
  };
}

async function archived(shots, id, palette) {
  const shot = shots.find(
    (s) => s.theme === palette && s.scene === id && s.sceneMs === poses[id],
  );
  const bytes = await readFile(join(baseline, shot.file));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), shot.sha256);
  return { name: id, ms: poses[id], src: png(bytes), w: 360, h: 34 };
}

async function cropBaseline(row) {
  const image = new Image();
  image.src = row.src;
  await image.decode();
  const c = document.createElement("canvas");
  c.width = row.w * 3;
  c.height = row.h * 3;
  // Original capture includes 14 px on the left and 12 px above the scene.
  c.getContext("2d").drawImage(image, -42, -36);
  return { ...row, src: c.toDataURL() };
}

test("winter stages share all five timed puppet scores in both palettes", async (t) => {
  assert.equal(Boolean(dir), Boolean(baseline));
  const { stages, resources, images, curves } = await compile();
  const stats = {};
  assert.deepEqual(Object.keys(stages), Object.keys(expected));
  const all = new Set();
  const emitted = new Map();
  for (const [stage, scenes] of Object.entries(stages)) {
    assert.deepEqual(
      scenes.map((s) => s.id),
      expected[stage],
    );
    for (const scene of scenes) all.add(scene);
    if (process.env.WINTER_ROOT) {
      const part = fragment(stage, "S");
      // All six selections must preserve the entire score, even when two
      // selections assign a different table index to the same curve.
      const resolve = (list, table) =>
        JSON.stringify(list, (key, value) =>
          key === "keys"
            ? value.map(([x, i, ...rest]) => [x, table[i], ...rest])
            : value,
        );
      assert.equal(
        resolve(part.scenes, part.curves),
        resolve(scenes, curves),
        stage,
      );
      assert.deepEqual(part.images, images);
      assert.deepEqual(part.resources, resources);
      for (const scene of part.scenes)
        emitted.set(scene.id, { scene, curves: part.curves });
    }
    stats[stage] = validate(
      {
        format: "DecorationPack/1",
        id: `w-${stage}`,
        images,
        curves,
        scenes,
        slots: [],
        completion: null,
      },
      resources,
    );
  }
  assert.equal(all.size, 5);
  assert.equal(images.length, 2);
  const wings = new Set();
  for (const { id, durationMs, layers } of all) {
    assert.equal(durationMs, id === "bullfinch" ? 12800 : 14000);
    assert.deepEqual(
      layers.map((l) => l.when),
      [{ scheme: "dark" }, { scheme: "light" }],
    );
    for (const { root, fit, anchor, width, height } of layers) {
      assert.equal(fit, "fixed");
      assert.deepEqual([anchor, width, height], [[0, 1], 360, 34]);
      assert(!root.tracks && !root.base);
      const [puppet, wing] = root.children;
      assert.equal(puppet.response, "saturate");
      assert(inspect(puppet, durationMs) > 0);
      wings.add(wing);
    }
  }
  assert.equal(wings.size, 2);

  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  t.after(() => browser.close());
  const draw = await studio(browser);
  const page = await browser.newPage({ offline: true });
  const data = Object.fromEntries(
    [...resources].map(([id, bytes]) => [id, png(bytes)]),
  );
  const metrics = [],
    controls = [];
  const save = async (file, bytes) =>
    writeFile(join(dir, file), bytes, { flag: "wx" });
  if (dir) await mkdir(dir, { recursive: true });
  const shots =
    dir && JSON.parse(await readFile(join(baseline, "manifest.json"))).shots;
  for (const palette of ["dark", "light"]) {
    const contact = [];
    const sizes = dir
      ? [
          [360, 3, 1],
          [240, 1, 0.2],
        ]
      : [[360, 3, 1]];
    for (const [width, zoom, intensity] of sizes) {
      const { page: source } = await draw(palette, zoom, width, intensity);
      const options = { zoom, palette, intensity, capture: false };
      for (const original of all) {
        const { scene, curves: table } = process.env.WINTER_ROOT
          ? emitted.get(original.id)
          : { scene: original, curves };
        const { id, durationMs, layers } = scene;
        const clip = await source.locator(`#${id}`).boundingBox();
        assert.deepEqual([clip.width, clip.height], [width, 34]);
        const pack = {
          images,
          curves: table,
          scenes: [scene],
          slots: [{ slot: "toast-rim", layers }],
        };
        await page.evaluate(player, { pack, images: data, palette });
        await page.evaluate(adapt, width);
        const snap = async (ms) => {
          await source.evaluate(
            ({ id, ms }) => {
              for (const a of document
                .getElementById(id)
                .getAnimations({ subtree: true }))
                a.currentTime = ms;
            },
            { id, ms },
          );
          const src = png(
            await source.screenshot({ clip, omitBackground: true }),
          );
          return { name: id, ms, w: width, h: 34, src };
        };
        const pose = await snap(poses[id]);
        const originals = [pose, { ...pose, name: `${id} pose`, ms: null }];
        if (dir) {
          for (const f of [0, 0.02, 0.19, 0.43, 0.61, 0.82, 0.97, 1])
            originals.push(await snap(Math.round(durationMs * f)));
          if (zoom === 3) {
            const archive = await page.evaluate(
              cropBaseline,
              await archived(shots, id, palette),
            );
            const row = await page.evaluate(sheet, {
              ...options,
              originals: [archive],
              capture: true,
            });
            contact.push(row.image);
            if (id === "sleigh-delivery")
              for (let i = 0; i < 56; i++)
                originals.push(await snap(40 + i * 247));
            for (const fault of ["no-fade", "double-fade"]) {
              await page.evaluate((f) => {
                window.fault = f;
              }, fault);
              const result = await page.evaluate(sheet, {
                ...options,
                originals: [originals[3], originals[8]],
              });
              controls.push({ fault, ...result });
            }
            await page.evaluate(() => {
              delete window.fault;
            });
          }
        }
        const result = await page.evaluate(sheet, { ...options, originals });
        metrics.push(...result.metrics.map((row) => ({ ...row, width })));
      }
      await source.close();
    }
    if (dir) {
      const image = await page.evaluate(async (rows) => {
        const c = document.createElement("canvas");
        const ctx = c.getContext("2d");
        for (const [index, row] of rows.entries()) {
          const img = new Image();
          img.src = `data:image/png;base64,${row}`;
          await img.decode();
          if (!index) {
            c.width = img.width;
            c.height = img.height * rows.length;
          }
          ctx.drawImage(img, 0, img.height * index);
        }
        return c.toDataURL().split(",")[1];
      }, contact);
      await save(`${palette}.png`, Buffer.from(image, "base64"));
    }
  }
  const failed = metrics.filter(
    (m) => !!m.reference !== !!m.painted || m.rgbMAE > (m.zoom === 3 ? 4 : 8.8),
  );
  const missed = controls.filter((c) =>
    c.metrics.some((row) => row.rgbMAE <= 4),
  );
  const report = {
    chromium: browser.version(),
    stats,
    images,
    metrics,
    controls,
    failed,
    missed,
  };
  if (dir) await save("frames.json", JSON.stringify(report, null, 2));
  assert.equal(failed.length, 0, JSON.stringify(failed.slice(0, 3)));
  assert.equal(missed.length, 0);
});
