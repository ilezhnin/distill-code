import assert from "node:assert/strict";
import test from "node:test";
import { validate } from "../../tooling/validate.mjs";
import { neutral } from "./neutral.mjs";

const { pack, images } = neutral();
const layer = pack.slots[0].layers[0];
const picture = layer.root;
const group = (children) => ({ kind: "group", x: 0, y: 0, children });
function check(roots, scenes = []) {
  const slot = {
    slot: "chat-left",
    layers: roots.map((root) => ({ ...layer, root })),
  };
  return validate({ ...pack, slots: [slot], scenes }, images);
}
function tree(n) {
  const children = [];
  for (let left = n - 1; left > 0; left -= 128) {
    children.push(
      left === 1
        ? picture
        : group(Array(Math.min(left, 128) - 1).fill(picture)),
    );
  }
  return group(children);
}
test("depth, child count, per-layer and pack node limits include hidden layers and scenes", () => {
  let root = picture;
  for (let i = 1; i < 12; i++) root = group([root]);
  assert.equal(check([root]).depth, 12);
  assert.throws(() => check([group([root])]), /Tree budget/);
  assert.throws(() => check([group(Array(129).fill(picture))]));
  assert.throws(() => check([tree(513)]), /Layer budget/);
  const roots = Array(8).fill(tree(512));
  assert.equal(check(roots).nodes, 4096);
  assert.throws(() => check(roots, pack.scenes), /Tree budget/);
});

function animated(fields, n) {
  return {
    fields,
    durationMs: 100,
    delayMs: 0,
    loop: true,
    keys: Array.from({ length: n }, (_, i) => [
      i / (n - 1),
      0,
      ...Array(fields.length).fill(0),
    ]),
  };
}
test("4096 tracks, 65536 keys and 196608 samples each have an independent ceiling", () => {
  const eight = [
    "tx",
    "ty",
    "angle",
    "tiltX",
    "innerX",
    "turnY",
    "ux",
    "uy",
  ].map((f) => animated([f], 2));
  const single = { ...picture, tracks: eight.slice(0, 1) };
  const many = { ...picture, tracks: eight };
  const roots = Array(8).fill(group(Array(64).fill(many)));
  assert.equal(check(roots).tracks, 4096);
  assert.throws(() => check([...roots, single]), /Track budget/);
  for (const fields of [["tx"], ["tx", "ty", "angle"]]) {
    const node = { ...picture, tracks: [animated(fields, 512)] };
    const full = group(Array(128).fill(node));
    assert.equal(check([full]).keys, 65536);
    assert.throws(() => check([full, single]), /Track budget/);
  }
  const wider = {
    ...picture,
    tracks: [animated(["tx", "ty", "angle", "dy"], 512)],
  };
  const full = group(Array(96).fill(wider));
  assert.equal(check([full]).samples, 196608);
  assert.throws(() => check([full, single]), /Track budget/);
});
test("4 MiB JSON ceiling still applies to legal individual curves", () => {
  const pairs = Array.from({ length: 512 }, (_, i) => [
    i / 511,
    (511 - i) / 511,
  ]);
  const large = { ...pack, curves: Array(256).fill(pairs) };
  assert.throws(() => validate(large, images), /Pack size/);
});
