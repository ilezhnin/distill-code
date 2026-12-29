import assert from "node:assert/strict";

// These scenes use ComposerWing, the left end of the live trim. Reuse
// its crops and tracks only while the trim is off. Otherwise the player
// brings the live canvas to the front and keeps its continuous clock.
export function addForeground(pack) {
  const wings = pack.slots
    .find((s) => s.slot === "composer")
    .layers.filter((l) => l.anchor[0] === 0);
  assert.equal(wings.length, 2);
  for (const scene of pack.scenes) {
    for (const { when, root, height, fit } of wings) {
      const stage = scene.layers.find((l) => l.when.scheme === when.scheme);
      assert(stage && stage.root.response === "saturate");
      assert.equal(fit, "fixed");
      assert.deepEqual(when, { scheme: when.scheme });
      scene.layers.push({
        ...stage,
        when: { ...when, composer: false },
        root: {
          kind: "group",
          x: 0,
          y: stage.height - height,
          children: [root],
        },
      });
    }
  }
}
