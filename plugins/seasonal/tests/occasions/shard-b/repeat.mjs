// node tests/occasions/shard-b/repeat.mjs ROOT
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readVisual } from "../../../build/pack.mjs";
import { run } from "../../../tooling/occasions/shard-b/index.mjs";

const root = process.argv[2];
const dir = join(root, "decorations/paper");
await run((id, { pack, images }) => {
  const { stats } = readVisual(root, id);
  const bytes = readFileSync(join(dir, "packs", `${id}.json`));
  assert(bytes.equals(Buffer.from(JSON.stringify(pack))), `${id} pack changed`);
  for (const [name, png] of images) {
    assert(
      readFileSync(join(dir, "images", `${name}.png`)).equals(png),
      `${name} image changed`,
    );
  }
  const emblem = pack.slots.find((s) => s.slot === "toast-emblem");
  function entrance(n) {
    return (
      n.tracks?.some(
        (t) =>
          !t.loop &&
          t.durationMs === 1400 &&
          t.delayMs === 120 &&
          !Object.hasOwn(t, "clock"),
      ) || n.children?.some(entrance)
    );
  }
  assert(emblem.layers.every((l) => entrance(l.root)));
  assert(
    pack.slots
      .find((s) => s.slot === "sidebar-rim")
      .layers.filter((l) => l.anchor[0] === 0)
      .every((l) => l.edgeFade.mode === "shrink"),
  );
  const trim = pack.slots.find((s) => s.slot === "composer");
  for (const scene of pack.scenes) {
    assert.equal(scene.layers.length, 4);
    for (const scheme of ["dark", "light"]) {
      const layers = scene.layers.filter((l) => l.when.scheme === scheme);
      const stage = layers.find((l) => l.when.composer === undefined);
      const fallback = layers.find((l) => l.when.composer === false);
      const wing = trim.layers.find(
        (l) => l.when.scheme === scheme && l.anchor[0] === 0,
      );
      assert(stage && fallback && wing);
      assert.equal(fallback.root.y, stage.height - wing.height);
      assert.deepEqual(fallback.root.children, [wing.root]);
    }
  }
  const pictures = (n) => (n.children ? n.children.flatMap(pictures) : [n]);
  const leaves = (s) => s.layers.flatMap((l) => pictures(l.root));
  const source = (n) => [n.image, ...n.source].join("/");
  const moving = (n) =>
    n.tracks?.length ? pictures(n) : (n.children?.flatMap(moving) ?? []);
  const composer = new Set(
    trim.layers.flatMap((l) => moving(l.root)).map(source),
  );
  for (const { layers } of pack.scenes) {
    for (const layer of layers) {
      if (layer.when.composer === false) continue;
      for (const n of pictures(layer.root)) {
        assert(!composer.has(source(n)), `${id} duplicated composer wing`);
        assert.equal(n.source[2], n.width * 3);
      }
    }
  }
  for (const slot of pack.slots.filter((s) => s.layers)) {
    for (const n of leaves(slot)) {
      assert(n.base?.sx !== -1, `${id} mirrored light quadrant`);
      const density = n.source[2] / n.width;
      assert([1, 3].includes(density) && n.source[3] === density * n.height);
    }
  }
  console.log(id, "identical", images.size, "images", JSON.stringify(stats));
});
