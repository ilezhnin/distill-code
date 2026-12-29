// node tests/pack-format/compare.mjs <source reference> <built root> <new evidence>
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "../../tooling/pack.mjs";
import { validate } from "../../tooling/validate.mjs";
import { studio } from "../../tooling/winter.mjs";
import { sheet } from "../export/sheet.mjs";
import { player } from "./player.mjs";

const [, , reference, root, dir] = process.argv;
const png = (b) => `data:image/png;base64,${b.toString("base64")}`;
const hash = (b) => createHash("sha256").update(b).digest("hex");
const read = async (base, id) => {
  const folder = join(base, "decorations", "paper");
  const bytes = await readFile(join(folder, "packs", `${id}.json`));
  const pack = JSON.parse(bytes);
  assert.equal(pack.id, id);
  const resources = new Map(),
    images = {},
    sha256 = { [id]: hash(bytes) };
  for (const image of pack.images) {
    assert.match(image.id, /^[a-z0-9-]{1,32}$/);
    const data = await readFile(join(folder, "images", `${image.id}.png`));
    resources.set(image.id, data);
    images[image.id] = png(data);
    sha256[image.id] = hash(data);
  }
  const files = (
    await readdir(base, { recursive: true, withFileTypes: true })
  ).filter((f) => !f.isDirectory());
  assert(files.every((f) => f.isFile()));
  assert.equal(files.length, resources.size + 1);
  return { pack, images, sha256, stats: validate(pack, resources) };
};
const winter = await read(root, "w-new-year");
const neutral = await read(
  fileURLToPath(new URL("neutral/", import.meta.url)),
  "blue",
);
const { pack, images, sha256, stats } = winter;
assert.equal(stats.keys, 4096);
assert.equal(stats.tracks, 124);
assert.equal(stats.nodes, 172);
assert(pack.curves.some((c) => c.length === 184));
assert.notEqual(sha256["paper-dark"], sha256["paper-light"]);
const runs = [sha256];
for (let i = 1; i < 3; i++) {
  const repeat = await build();
  const hashes = Object.fromEntries([
    [repeat.pack.id, hash(JSON.stringify(repeat.pack))],
    ...[...repeat.resources].map(([id, b]) => [id, hash(b)]),
  ]);
  assert.deepEqual(hashes, sha256);
  runs.push(hashes);
}
await mkdir(dir);
const save = (name, data) => writeFile(join(dir, name), data, { flag: "wx" });
const limits = {
  sleigh: { 1: [8.8, 9.1], 3: [4, 4.3] },
  corner: { 1: [5.8, 2.9], 3: [1, 1.1] },
  rim: { 1: [9.4, 9.5], 3: [2, 1.2] },
};
const metrics = [],
  controls = [],
  masks = [];
function matches(row) {
  const [color, alpha] = limits[row.name][row.zoom];
  return (
    Boolean(row.reference) === Boolean(row.painted) &&
    row.rgbMAE <= color &&
    row.alphaMAE <= alpha
  );
}
const session = await studio(reference, process.env.CHROMIUM);
try {
  const page = await session.browser.newPage({ offline: true });
  await page.evaluate(player, { pack: neutral.pack, images: neutral.images });
  for (const palette of ["dark", "light"]) {
    const load = (doc) => page.evaluate(player, { pack: doc, images, palette });
    await load(pack);
    for (const zoom of [3, 1]) {
      const contact = [];
      for (const intensity of [1, 0.2, 0.5, 0]) {
        const source = await session.original(zoom, palette, intensity);
        const full = zoom === 3 && intensity === 1;
        const samples = {
          sleigh: [
            0,
            280,
            560,
            1920,
            3650,
            5760,
            6420,
            10070,
            13580,
            13860,
            14000,
            ...(full ? Array.from({ length: 57 }, (_, i) => 40 + i * 247) : []),
          ],
          corner: [
            0,
            3650,
            10070,
            28000,
            112000,
            ...(full
              ? [
                  700, 5000, 12345, 33333, 61000, 143999, 200001, 400000,
                  575999, 576001, 700000,
                ]
              : []),
          ],
          rim: [0],
        };
        const originals = [];
        try {
          // The isolated components bypass the host visibility gate.
          if (!intensity)
            await source.addStyleTag({ content: "body {visibility:hidden}" });
          for (const [name, times] of Object.entries(samples)) {
            const clip = await source.locator(`#${name}`).boundingBox();
            const snap = async (ms) => {
              await source.evaluate((t) => {
                for (const a of document.getAnimations()) a.currentTime = t;
              }, ms ?? 0);
              const src = png(
                await source.screenshot({ clip, omitBackground: true }),
              );
              const row = { name, ms, w: clip.width, h: clip.height, src };
              originals.push(row);
              if (
                intensity === 1 &&
                (name === "rim" ||
                  (name === "sleigh" &&
                    [280, 3650, 6420, 13580].includes(ms)) ||
                  (name === "corner" && [28000, null].includes(ms)))
              )
                contact.push(row);
            };
            for (const ms of times) await snap(ms);
            if (full && name === "corner") {
              await source.emulateMedia({ reducedMotion: "reduce" });
              await snap(null);
              await source.emulateMedia({ reducedMotion: "no-preference" });
            }
          }
          if (full) {
            for (const width of [369, 370]) {
              const mask = await source.evaluate((w) => {
                document
                  .querySelector("[data-seasonal-shell]")
                  .style.setProperty("--app-sidebar-outer-width", `${w}px`);
                return getComputedStyle(document.getElementById("corner"))
                  .maskImage;
              }, width);
              masks.push({ palette, width, mask });
              assert.equal(mask === "none", width >= 370);
            }
          }
        } finally {
          await source.close();
        }
        const options = { zoom, palette, intensity, capture: false };
        // Keep each evaluation bounded, even at 3x.
        for (let i = 0; i < originals.length; i += 8) {
          const result = await page.evaluate(sheet, {
            ...options,
            originals: originals.slice(i, i + 8),
          });
          metrics.push(...result.metrics);
        }
        if (intensity === 1) {
          for (const fault of [
            "no-skew",
            "frozen",
            "double-fade",
            "no-fade",
            "linear",
            "late",
            "no-turn",
            "no-lift",
          ]) {
            const copy = structuredClone(pack);
            const target = fault === "no-skew" ? "corner" : "sleigh";
            function damage(n) {
              if (fault === "late")
                for (const track of n.tracks ?? []) track.delayMs += 300;
              for (const track of n.tracks ?? [])
                for (const key of track.keys) {
                  if (fault === "linear") key[1] = 0;
                  track.fields.forEach((field, i) => {
                    if (fault === "no-skew" && field === "skewX")
                      key[2 + i] = 0;
                    if (fault === "no-turn" && field === "angle")
                      key[2 + i] = 0;
                    if (fault === "no-lift" && field === "dy") key[2 + i] = 0;
                    if (fault === "frozen") key[2 + i] = track.keys[0][2 + i];
                  });
                }
              n.children?.forEach(damage);
            }
            for (const item of [...copy.slots, ...copy.scenes])
              for (const l of item.layers) damage(l.root);
            await load(copy);
            await page.evaluate((f) => {
              window.fault = f;
            }, fault);
            const result = await page.evaluate(sheet, {
              ...options,
              originals: originals.filter(
                (o) =>
                  o.name === target &&
                  [
                    280, 560, 1920, 3650, 5760, 6420, 10070, 13580, 28000,
                  ].includes(o.ms),
              ),
            });
            controls.push({
              fault,
              palette,
              zoom,
              rejected: result.metrics.filter((m) => !matches(m)),
            });
          }
          await page.evaluate(() => {
            delete window.fault;
          });
          await load(pack);
        }
      }
      const row = await page.evaluate(sheet, {
        zoom,
        palette,
        intensity: 1,
        capture: true,
        originals: contact,
      });
      await save(`${palette}-${zoom}x.png`, Buffer.from(row.image, "base64"));
    }
  }
  const failed = metrics.filter((m) => !matches(m)),
    missed = controls.filter((c) => !c.rejected.length);
  const report = {
    chromium: session.browser.version(),
    stats,
    runs,
    neutral: { sha256: neutral.sha256, stats: neutral.stats },
    limits,
    masks,
    metrics,
    controls,
    failed,
    missed,
  };
  await save("measurements.json", `${JSON.stringify(report, null, 2)}\n`);
  console.log(
    JSON.stringify({
      frames: metrics.length,
      failed: failed.length,
      controls: controls.length,
      missed: missed.length,
    }),
  );
  assert.deepEqual(failed, []);
  assert.deepEqual(missed, []);
} finally {
  await session.browser.close();
}
