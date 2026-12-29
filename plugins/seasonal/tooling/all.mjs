// node tooling/all.mjs <winter export> <parent of shard-a through shard-e> <new output>
import assert from "node:assert/strict";
import {
  constants,
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { PNG } from "playwright-core/lib/utilsBundle";
import { checkSlug, packs, WINTER } from "../backend/catalog.mjs";
import { parseJson } from "../backend/json.mjs";
import { readVisual } from "../build/pack.mjs";

const [winter, occasions, output, ...extra] = process.argv.slice(2);
assert(winter && occasions && output && !extra.length, "Expected three paths");
const art = "decorations/paper";
const documents = new Map();
const images = new Map();

// Older exports still validate, but draw a second trim above the live one.
// Require the separate fallback in each palette before combining shards.
function checkForeground(scene) {
  const fallback = [];
  function checkStage(node) {
    assert(!node.tracks?.some((track) => track.loop), scene.id);
    node.children?.forEach(checkStage);
  }
  for (const { when, root } of scene.layers) {
    if (when.composer === false) fallback.push(when.scheme);
    else checkStage(root);
  }
  assert.deepEqual(fallback.sort(), ["dark", "light"], scene.id);
}

// A neighbouring shadow can start at the crop edge and stop well before
// the art. Look for 1..24 inked lines followed by six clear lines.
function foreignStrip(png, [x, y, w, h], vertical, reverse) {
  const depth = vertical ? w : h;
  if (depth <= 40) return false;
  const length = vertical ? h : w;
  function hasInk(line, threshold) {
    const offset = reverse ? depth - 1 - line : line;
    for (let i = 0; i < length; i++) {
      const row = y + (vertical ? i : offset);
      const col = x + (vertical ? offset : i);
      if (png.data[4 * (row * png.width + col) + 3] >= threshold) return true;
    }
    return false;
  }
  if (!hasInk(0, 6)) return false;
  let end = 1;
  while (end <= 24 && hasInk(end, 2)) end++;
  if (end > 24) return false;
  for (let i = end + 1; i < end + 6; i++) if (hasInk(i, 2)) return false;
  return true;
}

function checkCrops() {
  const strips = [];
  let count = 0;
  for (const { pack } of documents.values()) {
    const crops = new Map(pack.images.map(({ id }) => [id, new Map()]));
    function visit(node) {
      if (node.kind === "image")
        crops.get(node.image).set(node.source.join(","), node.source);
      else node.children.forEach(visit);
    }
    for (const item of [...pack.slots, ...pack.scenes])
      for (const layer of item.layers ?? []) visit(layer.root);
    for (const [id, sources] of crops) {
      const png = PNG.sync.read(readFileSync(images.get(`${id}.png`)));
      count += sources.size;
      for (const source of sources.values()) {
        for (const side of ["top", "bottom", "left", "right"]) {
          const vertical = side === "left" || side === "right";
          const reverse = side === "bottom" || side === "right";
          if (foreignStrip(png, source, vertical, reverse))
            strips.push(`${pack.id} ${id} [${source}] ${side}`);
        }
      }
    }
  }
  console.log(count, "crops,", strips.length, "foreign strips");
  if (strips.length) throw new Error(strips.join("\n"));
}

function collect(root, isWinter) {
  const dir = join(root, art);
  const files = readdirSync(join(dir, "packs"));
  assert.equal(files.length, isWinter ? 6 : 4, root);
  const referenced = new Set();
  for (const file of files) {
    const bytes = readFileSync(join(dir, "packs", file));
    const pack = parseJson(bytes);
    const row = packs.find((item) => item.packId === pack.id);
    assert(row && (row.id === WINTER) === isWinter, file);
    assert.equal(file, `${pack.id}.json`);
    if (!isWinter) pack.scenes.forEach(checkForeground);
    assert(!documents.has(pack.id), `Duplicate pack: ${file}`);
    documents.set(pack.id, { bytes, pack });
    for (const { id } of pack.images) {
      checkSlug(id);
      const name = `${id}.png`;
      if (referenced.has(name)) continue;
      assert(!images.has(name), `Image shared across exports: ${name}`);
      referenced.add(name);
      images.set(name, join(dir, "images", name));
    }
  }
  assert.deepEqual(new Set(readdirSync(join(dir, "images"))), referenced);
}

collect(winter, true);
for (const shard of "abcde") collect(join(occasions, `shard-${shard}`), false);
assert.equal(documents.size, packs.length);
checkCrops();
mkdirSync(output);
const dir = join(output, art);
mkdirSync(join(dir, "packs"), { recursive: true });
mkdirSync(join(dir, "images"));
for (const [name, source] of images)
  copyFileSync(source, join(dir, "images", name), constants.COPYFILE_EXCL);

for (const { id, packId } of packs) {
  const { bytes, pack } = documents.get(packId);
  // Winter exports already include completion. Return to visual-only inputs
  // and require the packager to reconstruct the approved bytes exactly.
  const visual =
    id === WINTER ? JSON.stringify({ ...pack, completion: null }) : bytes;
  writeFileSync(join(dir, "packs", `${packId}.json`), visual, { flag: "wx" });
  const { content } = readVisual(output, packId);
  if (id === WINTER) assert(content.equals(bytes), packId);
}
console.log(documents.size, "packs,", images.size, "images");
