// Run with the previous QA input directory and a disposable scratch directory.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseJson } from "../../backend/json.mjs";
import { manifest } from "../../build/manifest.mjs";
import { verify } from "../../build/pack.mjs";
import { readZip, writeZip } from "../../build/zip.mjs";
import { validate } from "../../tooling/validate.mjs";
import { audioFixture } from "../validation/neutral.mjs";
import { fixtures, modules, replay, stages } from "./resolve.mjs";
import { responsive } from "./responsive.mjs";

function negatives() {
  const { pack, resources, context } = audioFixture();
  const layer = pack.slots[0].layers[0];
  layer.when = { scheme: "light", minWidth: 16384 };
  layer.layout = [
    { range: [0, 1], terms: [["width", 0.01]] },
    { range: [0, 1], terms: [[0, 1]] },
  ];
  layer.root.bind = { sx: 1 };
  const check = () => validate(pack, resources, context);
  assert.equal(check().layoutRows, 2);
  const cases = [
    [layer.layout[0], "terms", [[1, 1]], /earlier layout row/],
    [layer.layout[1], "terms", [[1, 1]], /earlier layout row/],
    [layer.root.bind, "sx", 2, /Invalid layout reference/],
    [layer.root.bind, "above", [2, 0], /Invalid layout reference/],
    [layer.root, "base", { sx: 1 }, /Duplicate scale binding/],
    [layer.root, "when", { clear: false }, /Invalid clearance/],
    [layer.layout[0], "when", { clear: true }, /Invalid clearance/],
    [
      layer,
      "when",
      { minViewportWidth: 1540, maxViewportWidth: 1540 },
      /Empty condition/,
    ],
    [layer.layout[1], "range", [0, 11], /Binding range/],
    [resources, "cues", new Map(), /Cue resource count/],
    [resources, "images", new Map(), /Resource count/],
  ];
  for (const [target, key, value, error] of cases) {
    const before = target[key];
    target[key] = value;
    assert.throws(check, error);
    if (before === undefined) delete target[key];
    else target[key] = before;
  }
  assert.equal(check().layoutRows, 2);
  assert.throws(
    () => parseJson(Buffer.from(String.raw`{"bind":{},"bi\u006ed":{}}`)),
    /Duplicate/,
  );
  const bytes = Buffer.from("winter");
  const changed = Buffer.from(bytes);
  changed[0] ^= 1;
  const sum = createHash("sha256").update(bytes).digest("hex");
  const bad = writeZip([
    ["SHA256SUMS", Buffer.from(`${sum}  file\n`)],
    ["file", changed],
  ]);
  assert.throws(
    () => verify(bad, new Map([["file", bytes]])),
    /SHA256SUMS mismatch/,
  );
  console.log(
    cases.length + 2,
    "negative controls rejected including changed bytes and decoded duplicate name",
  );
}

negatives();
const [dir, scratch] = process.argv.slice(2);
const previous = parseJson(readFileSync(join(dir, "verification.json")));
const descriptor = manifest("en");
const tests = fixtures(descriptor);
assert.deepEqual(parseJson(readFileSync(join(dir, "controls.json"))), tests);
assert.equal(previous.packages.length, 2);
for (const [i, record] of previous.packages.entries()) {
  const version = `${descriptor.version}-winter.${i + 3}`;
  assert.equal(record.name, `${descriptor.id}-${version}.flockplugin`);
  const archive = readFileSync(join(dir, record.name));
  const digest = createHash("sha256").update(archive).digest("hex");
  assert.equal(digest, record.sha256);
  const entries = new Map(readZip(archive));
  entries.delete("SHA256SUMS");
  verify(archive, entries);
  assert.deepEqual(parseJson(entries.get("plugin.json")), {
    ...descriptor,
    version,
  });
  for (const [, packId] of stages) {
    const art = "decorations/paper";
    const bytes = entries.get(`${art}/packs/${packId}.json`);
    const pack = parseJson(bytes);
    const images = new Map(
      pack.images.map(({ id }) => [id, entries.get(`${art}/images/${id}.png`)]),
    );
    const cues = new Map(
      pack.completion.cues.map((id) => [
        id,
        entries.get(`${art}/cues/${id}.wav`),
      ]),
    );
    const stats = validate(
      pack,
      { images, cues },
      { packId, permissions: descriptor.permissions, controls: tests.controls },
    );
    assert.equal(stats.bytes, bytes.length);
    assert.equal(stats.layoutRows, 0);
    assert.equal(stats.layoutTerms, 0);
    for (const scheme of ["dark", "light"])
      assert.throws(() => responsive(pack, scheme), /Missing responsive snow/);
  }
  const runtime = new Map(
    ["plugin.json", ...modules].map((key) => [key, entries.get(key)]),
  );
  assert.equal(
    replay(runtime, scratch, String(i + 1), tests).length,
    tests.cases.length,
  );
  console.log(
    record.name,
    digest,
    "legacy validation 6/6, responsive rejection 12/12, backend 8/8",
  );
}
