// node tests/occasions/shard-c/repeat.mjs OUTPUT_ROOT
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readVisual } from "../../../build/pack.mjs";
import { compile, launch } from "../../../tooling/occasions/shard-c/index.mjs";
import { names } from "../../../tooling/occasions/shard-c/studio.mjs";

// The scene can repeat stationary silhouettes to put the puppets behind
// them. A second copy of animated trim would run on the scene clock.
function pictures(node, moving = false) {
  const animated = moving || Boolean(node.tracks?.length);
  if (node.kind === "image")
    return [{ key: JSON.stringify([node.image, node.source]), animated }];
  return node.children.flatMap((child) => pictures(child, animated));
}

const root = process.argv[2];
const dir = join(root, "decorations/paper");
const browser = await launch();
const ids = new Set();
try {
  for (const name of names) {
    const { content, stats } = readVisual(root, name);
    const pack = JSON.parse(content);
    assert.equal(pack.completion.id, name);
    const { bytes, images } = await compile(browser, name);
    assert(
      bytes.equals(readFileSync(join(dir, "packs", `${name}.json`))),
      name,
    );
    assert.equal(images.size, pack.images.length);
    for (const { id } of pack.images) {
      assert(!ids.has(id) && id.startsWith(`${name}-`));
      ids.add(id);
      assert(
        images.get(id).equals(readFileSync(join(dir, "images", `${id}.png`))),
        id,
      );
    }
    const sidebar = pack.slots.find((s) => s.slot === "sidebar-rim");
    const emblem = pack.slots.find((s) => s.slot === "toast-emblem");
    function tracks(n) {
      return [...(n.tracks ?? []), ...(n.children ?? []).flatMap(tracks)];
    }
    for (const scheme of ["dark", "light"]) {
      assert(
        sidebar.layers.some(
          (l) => l.when.scheme === scheme && l.edgeFade?.mode === "shrink",
        ),
      );
      const entrance = emblem.layers
        .filter((l) => l.when.scheme === scheme)
        .flatMap((l) => tracks(l.root))
        .filter((t) => !t.loop);
      assert.equal(entrance.length, 1);
      assert.equal(entrance[0].durationMs, 1400);
      assert.equal(entrance[0].delayMs, 120);
      const layers = (slot) =>
        pack.slots
          .find((s) => s.slot === slot)
          .layers.filter((l) => l.when.scheme === scheme);
      const composer = layers("composer");
      const moving = new Set(
        composer
          .flatMap((l) => pictures(l.root))
          .filter((p) => p.animated)
          .map((p) => p.key),
      );
      assert(moving.size);
      if (name === "programmers-day") {
        const grove = layers("shell-corner").find((l) => l.height === 150);
        assert(
          layers("shell-background").some(
            (l) =>
              l.when.view === "home" &&
              l.height === grove.height &&
              pictures(l.root).some(
                (p) => p.key === pictures(grove.root)[0].key,
              ),
          ),
          "Missing pixel grove on Home",
        );
      }
      if (name === "perseids")
        assert(
          composer.every(
            (l) =>
              l.when.maxViewportWidth === undefined &&
              l.when.minViewportWidth === undefined,
          ),
        );
      for (const scene of pack.scenes) {
        const layer = scene.layers.find((l) => l.when.scheme === scheme);
        assert(!pictures(layer.root).some((p) => moving.has(p.key)), scene.id);
        assert(
          tracks(layer.root).some(
            (t) => !t.loop && t.durationMs === scene.durationMs,
          ),
        );
      }
    }
    console.log(
      name,
      images.size,
      "PNGs and pack byte-identical",
      stats.bytes,
      "bytes",
    );
  }
} finally {
  await browser.close();
}
