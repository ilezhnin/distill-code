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
import { fileURLToPath } from "node:url";
import { packs, WINTER } from "../../backend/catalog.mjs";
import {
  build,
  checkWav,
  pack,
  readVisual,
  releaseScenes,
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

const colors = { tint: [1, 0, 0, 1], line: [1, 0, 0, 1] };
const card = { slot: "toast-card", dark: colors, light: colors };

function complete(id, image = "dot") {
  const visual = mock(id);
  visual.images[0].id = image;
  const [layer] = visual.slots[0].layers;
  layer.root.image = image;
  const layers = ["dark", "light"].map((scheme) => ({
    ...layer,
    when: { scheme },
  }));
  const slots = [
    "shell-background",
    "shell-corner",
    "chat-background",
    "chat-hang",
    "chat-rim",
    "sidebar-rim",
    "composer",
    "avatar",
    "toast-emblem",
    "toast-rim",
  ];
  if (id === "halloween") slots.push("composer-hang");
  visual.slots = [
    ...slots.map((slot) => ({ slot, layers: [...layers] })),
    { ...card },
  ];
  const wings = id.startsWith("w-")
    ? []
    : layers.map((l) => ({ ...l, when: { ...l.when, composer: false } }));
  visual.scenes = releaseScenes[id].map((name) => ({
    id: name,
    durationMs: 10000,
    layers: [...layers, ...wings],
  }));
  return visual;
}

function releaseInputs(t, make) {
  const root = mkdtempSync(join(tmpdir(), "release-"));
  t.after(() => rmSync(root, { recursive: true }));
  const winter = join(root, "winter");
  const occasions = join(root, "occasions");
  const direct = join(root, "direct");
  let n = 0;
  for (const { id, packId } of packs) {
    const source =
      id === WINTER
        ? winter
        : join(occasions, `shard-${"abcde"[Math.floor(n++ / 4)]}`);
    const visual = make(packId);
    for (const parent of [direct, source]) {
      const dir = join(parent, art);
      mkdirSync(join(dir, "packs"), { recursive: true });
      mkdirSync(join(dir, "images"), { recursive: true });
      for (const image of visual.images)
        writeFileSync(join(dir, "images", `${image.id}.png`), pixel);
      if (parent === winter)
        visual.completion = { id, cues: ["w-silent-night", "w-sugar-plum"] };
      writeFileSync(
        join(dir, "packs", `${packId}.json`),
        JSON.stringify(visual),
      );
    }
  }
  const compiled = join(root, "compiled");
  const output = join(root, "out");
  const child = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../../tooling/all.mjs", import.meta.url)),
      winter,
      occasions,
      compiled,
    ],
    { encoding: "utf8" },
  );
  assert.ifError(child.error);
  return { direct, compiled, output, child };
}

test("audit_seasonal_1_regression", (t) => {
  const { direct, compiled, output, child } = releaseInputs(t, (id) => ({
    ...mock(id),
    images: [],
    slots: [card],
  }));
  assert.throws(() => pack(direct, output), /slots/);
  assert.equal(child.status, 1, child.stdout);
  assert.match(child.stderr, /slots/);
  assert(!existsSync(compiled));
  assert(!existsSync(output));
});

for (const [name, change, reason] of [
  ["missing scene", (p) => p.scenes.pop(), /scenes/],
  ["swapped scene", (p) => (p.scenes[0].id = "spring-can"), /scenes/],
  ["missing slot", (p) => p.slots.shift(), /slots/],
  ["missing palette", (p) => p.slots[0].layers.pop(), /palettes/],
  ["missing card color", (p) => delete p.slots.at(-1).light, /light/],
  ["missing action", (p) => p.scenes[0].layers.shift(), /palettes/],
  ["missing wing", (p) => p.scenes[0].layers.pop(), /wings/],
  [
    "duplicate wing",
    (p) => p.scenes[0].layers.push(p.scenes[0].layers.at(-1)),
    /wings/,
  ],
  ["empty images", (p) => p.images.splice(0), /Image reference/],
  [
    "unused image",
    (p) => p.images.push({ id: "unused", width: 1, height: 1 }),
    /Orphan image/,
  ],
]) {
  test(`release rejects ${name} before writing`, (t) => {
    const { direct, compiled, output, child } = releaseInputs(t, (id) => {
      const p = complete(id, id);
      if (id === "winter-wonderland") change(p);
      return p;
    });
    assert.equal(child.status, 1, child.stdout);
    assert.match(child.stderr, reason);
    assert(!existsSync(compiled));
    assert.throws(() => pack(direct, output), reason);
    assert(!existsSync(output));
  });
}

test("the combined catalog includes Halloween, Winter Wonderland and winter stages", (t) => {
  const { compiled, child } = releaseInputs(t, (id) => complete(id, id));
  assert.equal(child.status, 0, child.stderr);
  const { reports, descriptor } = build(compiled);
  assert.equal(descriptor.version, "0.1.3");
  assert.equal(descriptor.hostApi, "^1.7");
  assert.equal(descriptor.minApp, "0.6.5");
  assert.equal(descriptor.dataSchema, 1);
  assert.equal(reports.halloween.nodes, 30);
  assert.equal(reports["winter-wonderland"].nodes, 32);
  assert.equal(reports["w-ambient"].nodes, 26);
});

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
  assert.equal(readVisual(root, id).stats.nodes, 1);
  writeFileSync(input, JSON.stringify(complete(id)));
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
      JSON.stringify(complete(packId)),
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
    assert(result.reports[packId].nodes >= 26);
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
  assert.equal(manifest.version, "0.1.3");
  assert.equal(manifest.hostApi, "^1.7");
  assert.equal(manifest.minApp, "0.6.5");
  assert.equal(manifest.dataSchema, 1);
  const page = manifest.contributes["settings.schema"][0];
  const fields = page.fields;
  assert.equal(fields[0].label, "Modo");
  assert.equal(fields.find((f) => f.key === "intensity").control, "slider");
  assert.equal(
    fields.find((f) => f.key === "intensity").displayFormat,
    "percent",
  );
  assert.equal(fields.find((f) => f.key === "volume").control, "slider");
  assert.equal(fields.find((f) => f.key === "volume").displayFormat, "percent");
  assert.deepEqual(page.groupOptions, {
    "Ocasiones excluidas": {
      collapsible: true,
      defaultOpen: false,
      summaryLabel: "excluidas",
    },
  });
  const settings = Object.fromEntries(fields.map((f) => [f.key, f.default]));
  const key = {
    pluginId: manifest.id,
    contributionId: "paper",
    activationId: "9",
    revision: "10",
  };
  for (const hostApi of ["1.6", "1.7"]) {
    const messages = [
      [
        "initialize",
        { hostApi, dataDir: "data", settings: { mode: "automatic" } },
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
      timeout: 30_000,
      env: { ...process.env, TZ: "UTC" },
      input: messages
        .map(
          ([method, params], id) =>
            `${JSON.stringify({ jsonrpc: "2.0", method, id, params })}\n`,
        )
        .join(""),
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    const selection = JSON.parse(child.stdout.trim().split("\n")[2]).result;
    assert.equal(selection.currentLabel, "Navidad y Año Nuevo · Año Nuevo");
    assert.equal(selection.packId, "w-new-year");
    assert.deepEqual(selection.key, key);
  }
  for (const badApi of ["1.5", "2.0"]) {
    const child = spawnSync(process.execPath, [manifest.backend.entry], {
      cwd: unpacked,
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, TZ: "UTC" },
      input: `${JSON.stringify({
        jsonrpc: "2.0",
        method: "initialize",
        id: 1,
        params: { hostApi: badApi, dataDir: "data", settings: {} },
      })}\n`,
    });
    assert.ifError(child.error);
    assert.equal(child.status, 0, child.stderr);
    const reply = JSON.parse(child.stdout.trim());
    assert.equal(reply.error.code, -32602);
  }
});

test("audit_seasonal_10_regression", (t) => {
  const root = temp(t);
  const p = complete("easter");
  p.slots.find((s) => s.slot === "composer").layers = [
    { ...p.slots[0].layers[0], when: { scheme: "dark", maxPanelWidth: 1210 } },
    p.slots[0].layers[1],
  ];
  const input = join(root, art, "packs/easter.json");
  writeFileSync(input, JSON.stringify(p));
  const { content } = readVisual(root, p.id);
  assert.deepEqual({ ...JSON.parse(content), completion: null }, p);
  p.scenes[0].layers.at(-1).when.composer = "false";
  writeFileSync(input, JSON.stringify(p));
  assert.throws(() => readVisual(root, p.id), /composer/);
});

test("audit_seasonal_10_control", (t) => {
  const root = temp(t);
  const out = join(root, "export");
  const entry = fileURLToPath(
    new URL("../../tooling/occasions/shard-a/index.mjs", import.meta.url),
  );
  for (const flag of ["--legacy", "--unknown"]) {
    const child = spawnSync(process.execPath, [entry, out, flag], {
      encoding: "utf8",
      env: { ...process.env, CHROMIUM: join(root, "missing") },
    });
    assert.equal(child.status, 1);
    assert(!existsSync(out), flag);
    assert.match(child.stderr, /Unknown option/);
  }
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
