import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { packs, WINTER } from "../../backend/catalog.mjs";
import {
  build,
  checkWav,
  pack,
  readVisual,
  verify,
} from "../../build/pack.mjs";
import { readZip, writeZip } from "../../build/zip.mjs";

const art = "decorations/paper";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgZGL+DwABFAEG1rmmRQAAAABJRU5ErkJggg==",
  "base64",
);

function mock(id) {
  const root = {
    kind: "image",
    image: "dot",
    source: [0, 0, 1, 1],
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  };
  const layer = {
    when: {},
    width: 1,
    height: 1,
    fit: "fixed",
    anchor: [0, 1],
    root,
  };
  return {
    format: "DecorationPack/1",
    id,
    images: [{ id: "dot", width: 1, height: 1 }],
    curves: [],
    slots: [{ slot: "toast-emblem", layers: [layer] }],
    scenes: [],
    completion: null,
  };
}

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), "seasonal-mock-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, art, "packs"), { recursive: true });
  mkdirSync(join(root, art, "images"));
  writeFileSync(join(root, art, "images/dot.png"), pixel);
  return root;
}

test("missing, swapped, duplicate, invalid and oversized compiler inputs cannot ship", (t) => {
  const root = temp(t);
  const output = join(root, "out");
  const id = packs[0].packId;
  const input = join(root, art, "packs", `${id}.json`);
  writeFileSync(input, JSON.stringify(mock(id)));
  assert.throws(() => pack(root, output), /Missing or misnamed/);
  assert(!existsSync(output));
  for (const bad of [
    JSON.stringify(mock("sakura")),
    JSON.stringify(mock(id)).replace('"width":1', '"width":2,"width":1'),
    JSON.stringify(mock(id)).replace('"dot"', '"../dot"'),
    JSON.stringify({ ...mock(id), completion: { id, cues: [id] } }),
    JSON.stringify({ ...mock(id), images: [] }),
    JSON.stringify({ ...mock(id), slots: [] }),
    "[".repeat(49) + "]".repeat(49),
    " ".repeat(4194305),
  ]) {
    writeFileSync(input, bad);
    assert.throws(() => readVisual(root, id));
  }
  writeFileSync(input, JSON.stringify(mock(id)));
  writeFileSync(
    join(root, art, "images/dot.png"),
    Buffer.concat([pixel, pixel]),
  );
  assert.throws(() => readVisual(root, id));
  for (const bytes of [
    Buffer.alloc(44),
    Buffer.alloc(48),
    Buffer.alloc(960048),
  ]) {
    assert.throws(() => checkWav(bytes));
  }
});

test("mock catalog builds reproducibly with one shared image, 22 credited cues and a runnable Spanish backend", (t) => {
  const root = temp(t);
  for (const { packId } of packs) {
    writeFileSync(
      join(root, art, "packs", `${packId}.json`),
      JSON.stringify(mock(packId)),
    );
  }
  const output = join(root, "out");
  const result = pack(root, output, "es");
  const bytes = readFileSync(result.file);
  assert.equal(hash(bytes), result.sha256);
  assert(build(root, "es").zip.equals(bytes));
  const entries = readZip(bytes);
  const files = new Map(entries);
  assert.equal(result.count, files.size);
  assert.equal(
    result.unpacked,
    entries.reduce((total, [, data]) => total + data.length, 0),
  );
  assert.equal(files.size, 58);
  const names = [...files.keys()];
  assert(
    !names.some((path) =>
      /^(tests|build|authoring|tooling|node_modules)\//.test(path),
    ),
  );
  const list = files.get("SHA256SUMS").toString();
  assert.equal(
    list,
    entries
      .slice(1)
      .map(([name, data]) => `${hash(data)}  ${name}\n`)
      .join(""),
  );
  const credits = files.get(`${art}/CREDITS.md`).toString();
  const used = new Set();
  for (const { id, packId } of packs) {
    const p = JSON.parse(files.get(`${art}/packs/${packId}.json`));
    assert.equal(p.id, packId);
    assert.equal(p.completion.id, id);
    assert.deepEqual(
      p.completion.cues,
      id === WINTER ? ["w-silent-night", "w-sugar-plum"] : [id],
    );
    assert.equal(result.reports[packId].nodes, 1);
    assert.equal(result.reports[packId].pixels, 1);
    for (const cue of p.completion.cues) {
      used.add(cue);
      checkWav(files.get(`${art}/cues/${cue}.wav`));
      assert(credits.includes(cue));
    }
  }
  assert.equal(used.size, 22);
  const unpacked = join(root, "package");
  for (const [name, data] of entries) {
    const dest = join(unpacked, name);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data, { flag: "wx" });
  }
  const manifest = JSON.parse(files.get("plugin.json"));
  const fields = manifest.contributes["settings.schema"][0].fields;
  assert.equal(fields[0].label, "Modo");
  const settings = Object.fromEntries(fields.map((f) => [f.key, f.default]));
  const key = {
    pluginId: manifest.id,
    contributionId: "paper",
    activationId: "9",
    revision: "10",
  };
  const messages = [
    [
      "initialize",
      { hostApi: "1.6", dataDir: "data", settings: { mode: "automatic" } },
    ],
    ["activate", {}],
    [
      "decoration.resolve",
      {
        key,
        nowMs: Date.UTC(2027, 0, 1, 12),
        settings: { ...settings, mode: "automatic" },
      },
    ],
    ["deactivate", {}],
  ];
  const child = spawnSync(process.execPath, [manifest.backend.entry], {
    cwd: unpacked,
    encoding: "utf8",
    timeout: 4000,
    env: { ...process.env, TZ: "UTC" },
    input: messages
      .map(
        ([method, params], id) =>
          `${JSON.stringify({ jsonrpc: "2.0", method, id, params })}\n`,
      )
      .join(""),
  });
  assert.equal(child.status, 0, child.stderr);
  const selection = JSON.parse(child.stdout.trim().split("\n")[2]).result;
  assert.equal(selection.currentLabel, "Navidad y Año Nuevo · Año Nuevo");
  assert.equal(selection.packId, "w-new-year");
  assert.deepEqual(selection.key, key);
});

test("readback rejects bad sums, missing entries and a changed payload with recomputed sums", () => {
  const expected = new Map([["a", pixel]]);
  const changed = Buffer.from("bad");
  const archive = (data, digest) =>
    writeZip([
      ["SHA256SUMS", Buffer.from(`${digest}  a\n`)],
      ["a", data],
    ]);
  assert.throws(
    () => verify(archive(changed, hash(pixel)), expected),
    /SHA256SUMS/,
  );
  assert.throws(
    () => verify(archive(changed, hash(changed)), expected),
    /Changed package/,
  );
  assert.throws(() =>
    verify(writeZip([["SHA256SUMS", Buffer.alloc(0)]]), expected),
  );
});
