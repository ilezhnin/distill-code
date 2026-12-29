// node tests/winter/complete.mjs <built root> checks a fresh build.
// Set WINTER_ROOT to that root when running the F, O and S frame suites
// to exercise the serialized collection instead of standalone fragments.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { packs, WINTER } from "../../backend/catalog.mjs";
import { compile } from "../../tooling/winter/index.mjs";

const root = process.env.WINTER_ROOT;
const read = (path) => JSON.parse(readFileSync(path));
const field = new Set(["shell-background", "shell-corner", "chat-background"]);
const isField = (slot) =>
  field.has(slot) || /^(shell|chat)-(left|right)$/.test(slot);

// Retain the pack's actual indices, even when a comparison uses only a
// subset of drawings. Resolve resources through the tree, never by stage.
export function fragment(stage, kind) {
  const dir = join(root, "decorations/paper");
  const { packId } = packs.find((p) => p.id === WINTER && p.stage === stage);
  const pack = read(join(dir, "packs", `${packId}.json`));
  assert.equal(pack.id, packId);
  assert.equal(pack.completion.id, WINTER);
  const scenes = kind === "S" ? pack.scenes : [];
  const slots =
    kind === "S"
      ? []
      : pack.slots.filter((s) => isField(s.slot) === (kind === "F"));
  const used = new Set();
  function visit(n) {
    if (n.kind === "image") used.add(n.image);
    else n.children.forEach(visit);
  }
  for (const item of [...slots, ...scenes])
    for (const layer of item.layers ?? []) visit(layer.root);
  const images = pack.images.filter((i) => used.has(i.id));
  const resources = new Map(
    images.map(({ id }) => [
      id,
      readFileSync(join(dir, "images", `${id}.png`)),
    ]),
  );
  return { slots, scenes, images, resources, curves: pack.curves };
}

// Measure source buffers, excluding the application's canvas/GPU backing
// stores. Decode one unique asset at a time, with no audio output device.
async function decode(files) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  const sizes = new Map();
  try {
    console.log("Chromium", browser.version());
    const page = await browser.newPage({ offline: true });
    for (const [path, bytes] of files) {
      if (!/\.(png|wav)$/.test(path)) continue;
      const sound = path.endsWith(".wav");
      const size = await page.evaluate(
        async ({ sound, data }) => {
          const buffer = Uint8Array.fromBase64(data);
          if (sound) {
            const context = new OfflineAudioContext(2, 1, 48000);
            const cue = await context.decodeAudioData(buffer.buffer);
            if (cue.numberOfChannels !== 2 || cue.sampleRate !== 48000)
              throw Error("Wrong decoded audio format");
            return (
              cue.getChannelData(0).byteLength +
              cue.getChannelData(1).byteLength
            );
          }
          const bitmap = await createImageBitmap(
            new Blob([buffer], { type: "image/png" }),
          );
          const { width, height } = bitmap;
          const context = new OffscreenCanvas(width, height).getContext("2d");
          context.drawImage(bitmap, 0, 0);
          bitmap.close();
          return context.getImageData(0, 0, width, height).data.byteLength;
        },
        { sound, data: bytes.toString("base64") },
      );
      if (sound) {
        assert.equal(size, (bytes.length - 44) * 2);
        console.log(path, size, "decoded float32 bytes");
      } else sizes.set(path, size);
    }
    return sizes;
  } finally {
    await browser.close();
  }
}

if (import.meta.main) {
  const output = process.argv[2];
  assert(output, "Expected the built winter collection");
  const expected = read(join(output, "measurements.json"));
  const { files, measurements } = await compile();
  const entries = readdirSync(join(output, "decorations"), {
    recursive: true,
    withFileTypes: true,
  }).filter((entry) => entry.isFile());
  assert.equal(entries.length, files.size);
  for (const [path, bytes] of files) {
    assert(readFileSync(join(output, path)).equals(bytes), `Changed ${path}`);
  }
  assert.deepEqual(measurements, expected);
  const hashes = Object.values(measurements.sha256);
  assert.equal(new Set(hashes).size, hashes.length);
  const layouts = new Set();
  const sizes = await decode(files);
  assert.equal(sizes.size, measurements.images);
  for (const { packId, rgbaBytes } of Object.values(measurements.stages)) {
    const pack = read(
      join(output, "decorations/paper/packs", `${packId}.json`),
    );
    assert.deepEqual(pack.completion, {
      id: WINTER,
      cues: ["w-silent-night", "w-sugar-plum"],
    });
    let total = 0;
    for (const { id, width, height } of pack.images) {
      const size = sizes.get(`decorations/paper/images/${id}.png`);
      assert.equal(size, width * height * 4);
      total += size;
    }
    assert.equal(total, rgbaBytes);
    assert.deepEqual(
      new Set(
        pack.slots
          .filter((s) => s.layers?.some((l) => l.layout))
          .map((s) => s.slot),
      ),
      field,
    );
    console.log(packId, total, "decoded RGBA8 bytes across both palettes");
    assert.equal(
      new Set(pack.curves.map((c) => JSON.stringify(c))).size,
      pack.curves.length,
    );
    for (const item of [...pack.slots, ...pack.scenes]) {
      if (item.slot === "toast-card") continue;
      assert.deepEqual(
        new Set(item.layers.map((l) => l.when.scheme)),
        new Set(["dark", "light"]),
      );
    }
    layouts.add(JSON.stringify(pack.scenes.map((scene) => scene.id)));
  }
  assert.equal(layouts.size, 6);
  console.log(
    files.size,
    "identical files and deterministic ZIP",
    measurements.zipSha256,
  );
}
