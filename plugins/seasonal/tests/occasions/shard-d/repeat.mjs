// node tests/occasions/shard-d/repeat.mjs OUTPUT HOST
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  compile,
  launch,
  save,
} from "../../../tooling/occasions/shard-d/index.mjs";
import {
  occasions,
  studio,
} from "../../../tooling/occasions/shard-d/studio.mjs";

const [output, host] = process.argv.slice(2);
const { parsePack } = await import(
  pathToFileURL(join(host, "src/shared/decorations/contract.ts"))
);
const seen = new Set();
async function fresh(id) {
  const browser = await launch();
  try {
    return await compile(await studio(browser), id);
  } finally {
    await browser.close();
  }
}
for (const id of occasions) {
  const first = await fresh(id),
    second = await fresh(id);
  assert.equal(JSON.stringify(first.pack), JSON.stringify(second.pack), id);
  assert.equal(first.images.size, second.images.size);
  for (const [name, bytes] of first.images) {
    assert(!seen.has(name) && name.startsWith(`${id}-`));
    seen.add(name);
    assert(bytes.equals(second.images.get(name)), name);
  }
  const { stats, content } = save(output, first);
  const pack = parsePack(JSON.parse(content), id);
  assert.equal(pack.scenes.length, 2);
  assert(stats.pixels < 0.9 * 25165824 && stats.nodes < 0.9 * 4096);
  function check(node, puppet = false) {
    if (puppet) assert(!node.tracks?.some((t) => t.loop));
    if (node.kind === "image") {
      const [, , w, h] = node.source;
      const density = w / node.width;
      assert([1, 3].includes(density) && h === density * node.height);
      if (puppet) assert.equal(density, 3);
      return;
    }
    if (
      node.response === "gentle" ||
      (node.response === "quadratic" && !node.appear)
    ) {
      assert.equal(node.children.length, 1);
      const [light] = node.children;
      assert.equal(light.kind, "image", "Light must be one unsplit texture");
      assert.equal(light.source[2], light.width);
    }
    for (const child of node.children) check(child, puppet);
  }
  for (const slot of pack.slots)
    for (const layer of slot.layers ?? []) check(layer.root);
  for (const scheme of ["dark", "light"]) {
    const layers = (slot) =>
      pack.slots
        .find((s) => s.slot === slot)
        .layers.filter((l) => l.when.scheme === scheme);
    const wing = layers("composer").find((l) => l.anchor[0] === 0);
    for (const scene of pack.scenes) {
      const pair = scene.layers.filter((l) => l.when.scheme === scheme);
      assert.equal(pair.length, 2);
      const [puppet, foreground] = pair;
      assert.deepEqual(puppet.when, { scheme });
      check(puppet.root, true);
      // Only the optional composer wing reuses continuously looping tracks.
      assert.deepEqual(foreground.when, { scheme, composer: false });
      assert.deepEqual(foreground.root.children, [wing.root]);
      assert.equal(foreground.root.y, puppet.height - wing.height);
    }
    if (id === "spring-festival") {
      for (const slot of ["shell-background", "chat-background"]) {
        const [meadow, seeds] = layers(slot);
        assert.equal(meadow.when.minHeight, undefined);
        assert.equal(seeds.when.minHeight, 40);
      }
    }
    if (id === "saint-patrick")
      assert.equal(layers("shell-corner")[0].when.minHeight, 40);
    assert(
      layers("sidebar-rim").some(
        (l) => l.anchor[0] === 0 && l.edgeFade?.mode === "shrink",
      ),
    );
    const tracks = [];
    function walk(node) {
      tracks.push(...(node.tracks ?? []));
      node.children?.forEach(walk);
    }
    for (const layer of layers("toast-emblem")) walk(layer.root);
    assert(
      tracks.some((t) => !t.loop && t.durationMs === 1400 && t.delayMs === 120),
    );
    assert(!JSON.stringify(pack).includes('"clock"'));
  }
  console.log(
    id,
    "identical",
    first.images.size,
    "PNGs",
    stats.bytes,
    "JSON bytes",
    stats.pixels,
    "pixels",
    stats.nodes,
    "nodes",
  );
}
