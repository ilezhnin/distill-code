// node tests/export/compare.mjs <app> <new-evidence-directory> [chromium-executable]
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, gzipSync } from "node:zlib";
import { compile, studio } from "../../tooling/winter.mjs";
import { sheet } from "./sheet.mjs";
import { replay } from "./replay.mjs";

const [, , app, dir, executable] = process.argv;
if (!app || !dir)
  throw Error("Expected <app> <new-evidence-directory> [chromium-executable]");
const times = [
  0, 140, 280, 560, 1920, 3650, 5760, 6420, 8480, 10070, 11560, 13300, 13580,
  13720, 13860, 14000,
];
const limits = {
  sleigh: { 1: [8.8, 9.1], 3: [4.2, 4.3] },
  corner: { 1: [5.8, 2.9], 3: [1, 1.1] },
  rim: { 1: [9.4, 9.5], 3: [2, 1.2] },
};
function matches(row) {
  const [rgb, alpha] = limits[row.name][row.zoom];
  if (row.name === "sleigh" && (row.ms === 0 || row.ms >= 13860))
    return row.visible === 0;
  return row.visible > 0 && row.rgbMAE < rgb && row.alphaMAE < alpha;
}
const save = (name, data) => writeFile(join(dir, name), data, { flag: "wx" });
const png = (bytes) => `data:image/png;base64,${bytes.toString("base64")}`;

function check(json) {
  const allowed = new Set([
    "linear",
    "jump",
    "hold",
    "opacity",
    "turn",
    "x",
    "y",
    "normal",
    "none",
    "both",
    "puppet",
    "paper",
    "sx",
    "sy",
    "skewX",
    "scaleX",
    "scaleY",
    "translateX",
    "translateY",
  ]);
  JSON.stringify(json, (_key, value) => {
    if (typeof value === "string") assert(allowed.has(value), value);
    assert.notEqual(value, null);
    return value;
  });
  const stats = {};
  for (const [name, { root }] of Object.entries(json.drawings)) {
    const count = { sprites: 0, tracks: 0, keys: 0 };
    function visit(node) {
      if (!node.children) count.sprites++;
      for (const child of node.children ?? []) visit(child);
      for (const { keys, fields, duration, loop, direction } of node.tracks ??
        []) {
        assert.equal(direction, "normal");
        count.tracks++;
        count.keys += keys.length;
        assert.equal(loop, name === "corner");
        assert.equal(keys[0][0], 0);
        assert.equal(keys.at(-1)[0], 1);
        if (name === "sleigh") assert.equal(duration, 14000);
        keys.forEach(([t, e, ...values], i) => {
          assert(i === 0 || t > keys[i - 1][0]);
          assert(json.curves[e]);
          assert.equal(values.length, fields.length);
          assert(values.every(Number.isFinite));
        });
      }
    }
    visit(root);
    stats[name] = count;
  }
  assert.equal(json.drawings.sleigh.sceneDuration, 14000);
  assert(
    json.curves.some((curve) => Array.isArray(curve) && curve.length === 184),
  );
  assert.equal(json.drawings.sleigh.root.tracks, undefined);
  assert.deepEqual(stats.sleigh, { sprites: 36, tracks: 56, keys: 1792 });
  assert.deepEqual(stats.corner, { sprites: 6, tracks: 6, keys: 256 });
  assert.equal(stats.rim.sprites, 1);
  return stats;
}

function checkMissingTrack(json) {
  const bad = structuredClone(json);
  const puppet = bad.drawings.sleigh.root.children.find(
    (node) => node.response === "puppet",
  );
  puppet.children.find((child) => child.tracks).tracks.pop();
  assert.throws(() => check(bad), assert.AssertionError);
}

// A lossless APNG for offline review. Store only the changed rectangle.
async function preview(page, duration) {
  function ints(...values) {
    const b = Buffer.alloc(4 * values.length);
    values.forEach((v, i) => {
      b.writeUInt32BE(v, 4 * i);
    });
    return b;
  }
  function chunk(type, ...data) {
    const body = Buffer.concat([Buffer.from(type), ...data]);
    return Buffer.concat([ints(body.length - 4), body, ints(crc32(body))]);
  }
  const fps = 20,
    frames = (duration * fps) / 1000;
  const size = ints(360, 34);
  const blocks = [
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", size, Buffer.from([8, 6, 0, 0, 0])),
    chunk("acTL", ints(frames, 0)),
  ];
  let seq = 0;
  for (let i = 0; i < frames; i++) {
    const { data, box } = await page.evaluate(
      (ms) => {
        const frame = window.frame("sleigh", ms, 1);
        const { width, height } = frame;
        const pixels = frame.getContext("2d").getImageData(0, 0, width, height);
        const raw = new Uint32Array(pixels.data.buffer);
        let x = width,
          y = height,
          right = 0,
          bottom = 0;
        for (let n = 0; n < raw.length; n++) {
          if (window.previous?.[n] === raw[n]) continue;
          const col = n % width,
            row = Math.floor(n / width);
          x = Math.min(x, col);
          y = Math.min(y, row);
          right = Math.max(right, col + 1);
          bottom = Math.max(bottom, row + 1);
        }
        window.previous = raw;
        if (!right) {
          x = 0;
          y = 0;
          right = 1;
          bottom = 1;
        }
        frame.width = right - x;
        frame.height = bottom - y;
        frame.getContext("2d").putImageData(pixels, -x, -y);
        return {
          data: frame.toDataURL().split(",")[1],
          box: [frame.width, frame.height, x, y],
        };
      },
      (i * 1000) / fps,
    );
    const source = Buffer.from(data, "base64");
    assert.equal(source[25], 6);
    blocks.push(
      chunk(
        "fcTL",
        ints(seq++),
        ints(...box),
        Buffer.from([0, 1, 0, fps, 0, 0]),
      ),
    );
    for (let p = 8; p < source.length; p += 12 + source.readUInt32BE(p)) {
      if (source.toString("ascii", p + 4, p + 8) !== "IDAT") continue;
      const bytes = source.subarray(p + 8, p + 8 + source.readUInt32BE(p));
      blocks.push(
        i === 0 ? chunk("IDAT", bytes) : chunk("fdAT", ints(seq++), bytes),
      );
    }
  }
  return Buffer.concat([...blocks, chunk("IEND")]);
}

async function negativeControls(player, json, atlas, sample) {
  const results = [];
  for (const fault of [
    "no-skew",
    "frozen",
    "no-turn",
    "no-lift",
    "linear",
    "late",
    "no-fade",
    "double-fade",
  ]) {
    const bad = structuredClone(json);
    const scene = bad.drawings.sleigh;
    if (fault === "no-fade") delete scene.sceneDuration;
    if (fault === "double-fade") {
      const ease = bad.curves.push([0.42, 0, 0.58, 1]) - 1;
      scene.root.tracks = [
        {
          fields: ["opacity"],
          duration: 14000,
          delay: 0,
          direction: "normal",
          fill: "both",
          loop: false,
          keys: [
            [0, ease, 0],
            [0.04, ease, 1],
            [0.95, ease, 1],
            [0.99, ease, 0],
            [1, ease, 0],
          ],
        },
      ];
    }
    function damage(node) {
      for (const track of node.tracks ?? []) {
        if (fault === "late") track.delay += 300;
        for (const key of track.keys) {
          if (fault === "linear") key[1] = 0;
          track.fields.forEach((field, i) => {
            if (fault === "frozen") key[i + 2] = track.keys[0][i + 2];
            if (
              (fault === "no-skew" && field === "skewX") ||
              (fault === "no-turn" && field === "turn") ||
              (fault === "no-lift" && field === "translateY")
            )
              key[i + 2] = 0;
          });
        }
      }
      for (const child of node.children ?? []) damage(child);
    }
    const name = fault === "no-skew" ? "corner" : "sleigh";
    damage(bad.drawings[name].root);
    await player.evaluate(replay, { json: bad, png: png(atlas) });
    const { metrics } = await player.evaluate(sheet, {
      ...sample,
      capture: false,
      originals: sample.originals.filter(
        (row) => row.name === name && row.ms > 0 && row.ms < 13860,
      ),
    });
    const rejected = metrics.filter((row) => !matches(row));
    results.push({
      fault,
      palette: sample.palette,
      zoom: sample.zoom,
      rejected: rejected.length,
      first: rejected[0],
    });
  }
  await player.evaluate(replay, { json, png: png(atlas) });
  return results;
}

async function originalsAt(session, json, zoom, palette, intensity) {
  const page = await session.original(zoom, palette, intensity);
  const originals = [];
  try {
    for (const [name, { w, h }] of Object.entries(json.drawings)) {
      const clip = await page.locator(`#${name}`).boundingBox();
      const samples = {
        sleigh: times,
        rim: [0],
        corner: [0, 3650, 10070, 28000, 56000, 112000],
      }[name];
      for (const ms of samples) {
        await page.evaluate((t) => {
          for (const a of document.getAnimations()) a.currentTime = t;
        }, ms);
        const src = png(await page.screenshot({ clip, omitBackground: true }));
        originals.push({ name, ms, w, h, src });
      }
    }
  } finally {
    await page.close();
  }
  return originals;
}

const session = await studio(app, executable);
try {
  const metrics = [],
    controls = [],
    exports = {};
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  for (const palette of ["dark", "light"]) {
    const payload = join(dir, palette);
    await compile(session, payload, palette);
    const data = await readFile(join(payload, "winter.json"));
    const atlas = await readFile(join(payload, "paper.png"));
    const runs = 3;
    for (let i = 1; i < runs; i++) {
      const repeat = await compile(session, undefined, palette);
      assert.equal(
        Buffer.compare(atlas, repeat.png),
        0,
        `Atlas changed on re-export. Expected ${digest(atlas)}, got ${digest(repeat.png)}`,
      );
      assert.equal(data.toString(), repeat.json, "Motion changed on re-export");
    }
    const json = JSON.parse(data);
    const stats = check(json);
    checkMissingTrack(json);
    const player = await session.browser.newPage({ offline: true });
    await player.evaluate(replay, { json, png: png(atlas) });
    for (const zoom of [1, 3]) {
      for (const intensity of [0, 0.2, 0.5, 1]) {
        const originals = await originalsAt(
          session,
          json,
          zoom,
          palette,
          intensity,
        );
        const sample = {
          originals,
          zoom,
          palette,
          intensity,
          capture: intensity === 1,
        };
        const result = await player.evaluate(sheet, sample);
        metrics.push(...result.metrics);
        if (sample.capture) {
          await save(
            `${palette}-${zoom}x.png`,
            Buffer.from(result.image, "base64"),
          );
          controls.push(
            ...(await negativeControls(player, json, atlas, sample)),
          );
        }
      }
    }
    if (palette === "dark")
      await save("sleigh.png", await preview(player, 14000));
    await player.close();
    exports[palette] = {
      stats,
      bytes: {
        atlas: atlas.length,
        json: data.length,
        gzipJson: gzipSync(data).length,
      },
      byteIdenticalRuns: runs,
      missingTrackRejected: true,
      atlasSha256: digest(atlas),
      jsonSha256: digest(data),
    };
  }
  assert.notEqual(exports.light.atlasSha256, exports.dark.atlasSha256);
  const report = {
    chromium: session.browser.version(),
    exports,
    limits,
    controls,
    metrics,
  };
  await save("measurements.json", `${JSON.stringify(report, null, 2)}\n`);
  for (const row of metrics) assert(matches(row), JSON.stringify(row));
  for (const control of controls)
    assert(control.rejected, JSON.stringify(control));
  console.log(
    `${metrics.length} frames matched, ${controls.length} mutations rejected, both exports byte-identical on repeat`,
  );
} finally {
  await session.browser.close();
}
