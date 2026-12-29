// node tooling/winter/index.mjs <output root without a decorations directory>
// Emit only passive pack inputs. The full plugin build owns registration.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSlug, packs, WINTER } from "../../backend/catalog.mjs";
import { manifest } from "../../build/manifest.mjs";
import { readVisual } from "../../build/pack.mjs";
import { writeZip } from "../../build/zip.mjs";
import { validate } from "../validate.mjs";
import { compile as atmosphere } from "./F/index.mjs";
import { compile as ornaments } from "./O/index.mjs";
import { compile as scenes } from "./S/index.mjs";

const art = "decorations/paper";
const source = fileURLToPath(
  new URL("../../decorations/paper/", import.meta.url),
);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const winter = packs.filter((row) => row.id === WINTER);

// A local index has meaning only in the fragment that produced it. Rebuild
// references without ever changing shared scene trees or repeated layer roots.
export function assemble(id, fragments, atlas) {
  const curves = [],
    indices = new Map(),
    images = new Map();
  const pack = {
    format: "DecorationPack/1",
    id,
    images: [],
    curves,
    slots: [],
    scenes: [],
    completion: null,
  };
  for (const part of fragments) {
    const aliases = new Map();
    for (const image of part.images) {
      checkSlug(image.id);
      const bytes = part.resources.get(image.id);
      assert(
        Buffer.isBuffer(bytes) && !aliases.has(image.id),
        "Invalid local image",
      );
      const hash = sha(bytes);
      if (!atlas.has(hash)) atlas.set(hash, { image, bytes });
      const shared = atlas.get(hash);
      assert.deepEqual({ ...image, id: shared.image.id }, shared.image);
      aliases.set(image.id, shared.image.id);
      if (!images.has(shared.image.id)) pack.images.push(shared.image);
      else
        assert(
          images.get(shared.image.id).equals(bytes),
          "Conflicting image id",
        );
      images.set(shared.image.id, shared.bytes);
    }
    assert.equal(part.resources.size, aliases.size);
    const local = part.curves.map((c) => JSON.stringify(c));
    function bind(node) {
      const copy = { ...node };
      if (node.kind === "image") {
        assert(aliases.has(node.image), "Missing local image");
        copy.image = aliases.get(node.image);
      } else copy.children = node.children.map(bind);
      if (node.tracks)
        copy.tracks = node.tracks.map((track) => ({
          ...track,
          keys: track.keys.map(([offset, i, ...values]) => {
            const key = local[i];
            assert(Number.isInteger(i) && key, "Missing local curve");
            if (!indices.has(key))
              indices.set(key, curves.push(part.curves[i]) - 1);
            return [offset, indices.get(key), ...values];
          }),
        }));
      return copy;
    }
    for (const kind of ["slots", "scenes"]) {
      for (const item of part[kind] ?? []) {
        const copy = { ...item };
        if (item.layers)
          copy.layers = item.layers.map((layer) => ({
            ...layer,
            root: bind(layer.root),
          }));
        pack[kind].push(copy);
      }
    }
  }
  return { pack, images };
}

// Count even mutually exclusive sizes, routes, invisible particles and all
// three scenes at once. Repeats share the same decoded source pixels.
function budget(pack, scheme) {
  const used = new Set();
  function count(node) {
    if (node.kind === "image") used.add(node.image);
    return 1 + (node.children ?? []).reduce((sum, n) => sum + count(n), 0);
  }
  let nodes = 0,
    avatar = 0,
    toast = 0;
  for (const item of [...pack.slots, ...pack.scenes]) {
    for (const { when, root } of item.layers ?? []) {
      if (when.scheme && when.scheme !== scheme) continue;
      const cost = count(root);
      nodes += cost;
      if (item.slot === "avatar") avatar += cost;
      if (item.slot?.startsWith("toast-")) toast += cost;
    }
  }
  const pixels = pack.images.reduce(
    (sum, image) => sum + (used.has(image.id) ? image.width * image.height : 0),
    0,
  );
  assert(pixels <= 16777216 && nodes <= 2048, "Primary visible budget");
  return {
    nodes,
    pixels,
    rgbaBytes: pixels * 4,
    extraAvatarNodes: avatar,
    extraToastNodes: toast,
  };
}

export async function compile() {
  const shared = await scenes();
  assert.equal(winter.length, 6);
  assert.deepEqual(
    Object.keys(shared.stages),
    winter.map((row) => row.stage),
  );
  const { permissions, contributes } = manifest();
  const defaults = new Map(
    contributes["settings.schema"][0].fields.map((f) => [f.key, f.default]),
  );
  const controls = Object.fromEntries(
    [
      "atmosphere",
      "surfaceDecoration",
      "avatarDecoration",
      "rareScenes",
      "intensity",
      "minMinutes",
      "maxMinutes",
      "soundEnabled",
      "volume",
    ].map((k) => [k, defaults.get(k)]),
  );
  const atlas = new Map(),
    files = new Map(),
    stages = {};
  const credits = readFileSync(join(source, "CREDITS.md"));
  files.set(`${art}/CREDITS.md`, credits);
  const work = mkdtempSync(join(tmpdir(), "winter-"));
  const dir = join(work, art);
  try {
    mkdirSync(join(dir, "images"), { recursive: true });
    mkdirSync(join(dir, "packs"));
    for (const { stage, packId } of winter) {
      const parts = [
        await atmosphere(stage),
        await ornaments(stage),
        { ...shared, scenes: shared.stages[stage] },
      ];
      const visual = assemble(packId, parts, atlas);
      for (const [id, bytes] of visual.images) {
        const path = `${art}/images/${id}.png`;
        if (files.has(path))
          assert(files.get(path).equals(bytes), "Image id reused");
        else {
          files.set(path, bytes);
          writeFileSync(join(work, path), bytes, { flag: "wx" });
        }
      }
      const path = `${art}/packs/${packId}.json`;
      writeFileSync(join(work, path), JSON.stringify(visual.pack), {
        flag: "wx",
      });
      // The plugin packager owns the approved completion mapping. Use its
      // checked visual input and exact output bytes without a second catalog.
      const { content } = readVisual(work, packId);
      const pack = JSON.parse(content);
      assert.equal(pack.completion.id, WINTER);
      const cues = new Map();
      for (const id of pack.completion.cues) {
        checkSlug(id);
        assert(credits.includes(`\`${id}\``), "Missing cue credit");
        const name = `${art}/cues/${id}.wav`;
        if (!files.has(name))
          files.set(name, readFileSync(join(source, "cues", `${id}.wav`)));
        cues.set(id, files.get(name));
      }
      const stats = validate(
        pack,
        { images: visual.images, cues },
        { packId, permissions, controls },
      );
      assert.equal(stats.bytes, content.length);
      assert.equal(pack.slots.length, 11);
      assert(stats.layoutRows > 0 && stats.layoutTerms > 0);
      assert.equal(pack.scenes.length, 3);
      files.set(path, content);
      stages[stage] = {
        packId,
        ...stats,
        rgbaBytes: stats.pixels * 4,
        scenes: pack.scenes.map((s) => s.id),
        curvesIn: parts.reduce((n, p) => n + p.curves.length, 0),
        curves: pack.curves.length,
        maxPoints: Math.max(
          ...pack.curves.map((c) => (Array.isArray(c[0]) ? c.length : 0)),
        ),
        upperBounds: {
          dark: budget(pack, "dark"),
          light: budget(pack, "light"),
        },
      };
    }
  } finally {
    rmSync(work, { recursive: true });
  }
  assert.equal(
    new Set(Object.values(stages).flatMap((s) => s.scenes)).size,
    5,
    "Incomplete winter scene catalog",
  );
  const entries = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  const bytes = entries.reduce((n, [, data]) => n + data.length, 0);
  assert(files.size <= 4096 && bytes <= 1024 ** 3, "Unpacked limit");
  const zip = writeZip(entries);
  assert(zip.length <= 512 * 1024 ** 2, "Archive limit");
  const measurements = {
    stages,
    images: atlas.size,
    count: files.size,
    bytes,
    zipBytes: zip.length,
    zipSha256: sha(zip),
    sha256: Object.fromEntries(
      entries.map(([name, data]) => [name, sha(data)]),
    ),
  };
  return { files, measurements };
}

if (import.meta.main) {
  const root = process.argv[2];
  assert(root, "Expected output root");
  mkdirSync(root, { recursive: true });
  const { files, measurements } = await compile();
  mkdirSync(join(root, "decorations"));
  for (const folder of ["images", "packs", "cues"])
    mkdirSync(join(root, art, folder), { recursive: true });
  for (const [path, bytes] of files)
    writeFileSync(join(root, path), bytes, { flag: "wx" });
  writeFileSync(
    join(root, "measurements.json"),
    JSON.stringify(measurements, null, 2),
    { flag: "wx" },
  );
  console.log(measurements.count, "files,", measurements.bytes, "bytes");
}
