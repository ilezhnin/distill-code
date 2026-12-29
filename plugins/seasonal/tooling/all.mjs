// node tooling/all.mjs <winter export> <parent of shard-a through shard-e> <new output>
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PNG } from "playwright-core/lib/utilsBundle";
import { packs, WINTER } from "../backend/catalog.mjs";
import { manifest } from "../build/manifest.mjs";
import { readVisual } from "../build/pack.mjs";

const [winter, occasions, output, ...extra] = process.argv.slice(2);
assert(winter && occasions && output && !extra.length, "Expected three paths");
const art = "decorations/paper";
const documents = new Map();
const images = new Map();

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
      const png = PNG.sync.read(images.get(id));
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
  const resources = new Map();
  for (const file of files) {
    const row = packs.find((item) => file === `${item.packId}.json`);
    assert(row && (row.id === WINTER) === isWinter, file);
    assert(!documents.has(row.packId), `Duplicate pack: ${file}`);
    const { pack, visual } = readVisual(root, row.packId, resources, {
      release: true,
      winterExport: isWinter,
    });
    documents.set(pack.id, { visual, pack });
  }
  const filesUsed = [...resources.keys()].map((id) => `${id}.png`);
  assert.deepEqual(readdirSync(join(dir, "images")).sort(), filesUsed.sort());
  for (const [id, bytes] of resources) {
    assert(!images.has(id), `Image shared across exports: ${id}`);
    images.set(id, bytes);
  }
}

collect(winter, true);
for (const shard of "abcde") collect(join(occasions, `shard-${shard}`), false);
assert.equal(documents.size, packs.length);
checkCrops();
mkdirSync(output);
const dir = join(output, art);
mkdirSync(join(dir, "packs"), { recursive: true });
mkdirSync(join(dir, "images"));
for (const [id, bytes] of images)
  writeFileSync(join(dir, "images", `${id}.png`), bytes, { flag: "wx" });

for (const [packId, { visual }] of documents) {
  writeFileSync(join(dir, "packs", `${packId}.json`), visual, { flag: "wx" });
}
console.log(
  "Seasonal",
  manifest().version,
  documents.size,
  "packs,",
  images.size,
  "images",
);
