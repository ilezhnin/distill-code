// QA only. Run with Node 24, the completed responsive winter tree, its independently
// recorded measurements.json SHA-256, a NEW evidence directory and a scratch
// directory. The release entry point remains build/pack.mjs (26 selections).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { checkSlug, packs, WINTER } from "../../backend/catalog.mjs";
import { parseJson } from "../../backend/json.mjs";
import { manifest } from "../../build/manifest.mjs";
import { build, checkWav, verify } from "../../build/pack.mjs";
import { readZip, writeZip } from "../../build/zip.mjs";
import { validate } from "../../tooling/validate.mjs";
import { fixtures, modules, replay, stages } from "./resolve.mjs";
import { inspect } from "./visuals.mjs";

const plugin = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const art = "decorations/paper";
const cueIds = ["w-silent-night", "w-sugar-plum"];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const json = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const read = (root, name) => readFileSync(join(root, name));

function collect(input, digest, descriptor, controls) {
  const raw = read(input, "measurements.json");
  assert.equal(sha(raw), digest, "Unexpected winter collection");
  const measured = parseJson(raw);
  const { sha256, count } = measured;
  assert.deepEqual(
    Object.keys(measured.stages).sort(),
    stages.map(([s]) => s).sort(),
  );
  const inventory = [];
  function scan(dir) {
    for (const item of readdirSync(join(input, dir), { withFileTypes: true })) {
      const name = `${dir}/${item.name}`;
      if (item.isDirectory()) scan(name);
      else {
        assert(item.isFile(), name);
        inventory.push(name);
      }
    }
  }
  scan("decorations");
  assert.deepEqual(inventory.sort(), Object.keys(sha256).sort());
  const files = new Map();
  function resource(name) {
    const path = `${art}/${name}`;
    if (!files.has(path)) {
      assert(Object.hasOwn(sha256, path), path);
      const bytes = read(input, path);
      assert.equal(sha(bytes), sha256[path], path);
      files.set(path, bytes);
    }
    return files.get(path);
  }
  const credits = resource("CREDITS.md");
  assert(credits.equals(read(plugin, `${art}/CREDITS.md`)));
  const cues = new Map();
  for (const id of cueIds) {
    const name = `cues/${id}.wav`;
    const bytes = resource(name);
    assert(bytes.equals(read(plugin, `${art}/${name}`)));
    assert(credits.includes(`\x60${id}\x60`));
    checkWav(bytes);
    cues.set(id, bytes);
  }
  const visuals = {};
  for (const [stage, packId] of stages) {
    const bytes = resource(`packs/${packId}.json`);
    const pack = parseJson(bytes);
    assert(
      bytes.equals(Buffer.from(JSON.stringify(pack))),
      "Noncanonical pack bytes",
    );
    assert.deepEqual(pack.completion, { id: WINTER, cues: cueIds });
    const images = new Map();
    for (const { id } of pack.images) {
      checkSlug(id);
      images.set(id, resource(`images/${id}.png`));
    }
    const stats = validate(
      pack,
      { images, cues },
      { packId, permissions: descriptor.permissions, controls },
    );
    assert.equal(stats.bytes, bytes.length);
    visuals[packId] = inspect(pack, measured.stages[stage], stats);
  }
  assert.equal(files.size, count);
  assert.deepEqual([...files.keys()].sort(), Object.keys(sha256).sort());
  assert.equal(
    inventory.filter((name) => name.endsWith(".png")).length,
    measured.images,
  );
  assert.equal(
    [...files.values()].reduce((sum, data) => sum + data.length, 0),
    measured.bytes,
  );
  const zip = writeZip(inventory.map((name) => [name, files.get(name)]));
  assert.equal(zip.length, measured.zipBytes);
  assert.equal(sha(zip), measured.zipSha256);
  for (const name of modules) files.set(name, read(plugin, name));
  return { files, visuals, sourceZipSha256: measured.zipSha256 };
}

function archive(files, descriptor) {
  const expected = new Map(files);
  expected.set("plugin.json", json(descriptor));
  const entries = [...expected].sort(([a], [b]) => (a < b ? -1 : 1));
  const sums = Buffer.from(
    entries.map(([path, data]) => `${sha(data)}  ${path}\n`).join(""),
  );
  const zip = writeZip([["SHA256SUMS", sums], ...entries]);
  verify(zip, expected);
  return zip;
}

const [source, digest, destination, temp] = process.argv.slice(2);
assert.equal(
  process.argv.length,
  6,
  "Expected INPUT MEASUREMENTS_SHA256 OUTPUT SCRATCH",
);
const input = realpathSync(source);
const scratch = realpathSync(temp);
const out = resolve(destination);
for (const root of [plugin, input, scratch]) {
  assert(
    !out.toLowerCase().startsWith(root.toLowerCase() + sep),
    "Use a separate evidence directory",
  );
}
const descriptor = manifest("en");
assert.deepEqual(parseJson(read(plugin, "plugin.json")), descriptor);
assert.deepEqual(descriptor.permissions, [
  "decoration.render",
  "decoration.completion",
]);
assert.deepEqual(descriptor.backend, {
  kind: "node",
  entry: "backend/index.mjs",
});
assert.equal(packs.length, 26);
assert.deepEqual(
  packs.filter(({ id }) => id === WINTER),
  stages.map(([stage, packId]) => ({ id: WINTER, stage, packId })),
);
const refusal =
  "Missing or misnamed file: decorations/paper/packs/winter-wonderland.json";
assert.throws(() => build(input), { message: refusal });
const tests = fixtures(descriptor);
const { files, visuals, sourceZipSha256 } = collect(
  input,
  digest,
  descriptor,
  tests.controls,
);
const packages = [];
const runtimes = [];
const archives = new Map();
for (const revision of [7, 8]) {
  const version = `${descriptor.version}-winter.${revision}`;
  const name = `${descriptor.id}-${version}.flockplugin`;
  const zip = archive(files, { ...descriptor, version });
  const entries = new Map(readZip(zip));
  const runtime = new Map(
    ["plugin.json", ...modules].map((key) => [key, entries.get(key)]),
  );
  runtimes.push(runtime);
  archives.set(name, zip);
  packages.push({
    name,
    version,
    bytes: zip.length,
    sha256: sha(zip),
    entries: Object.fromEntries(
      [...entries].map(([path, bytes]) => [path, sha(bytes)]),
    ),
  });
}
assert.deepEqual(
  Object.keys(packages[0].entries).filter(
    (key) => packages[0].entries[key] !== packages[1].entries[key],
  ),
  ["SHA256SUMS", "plugin.json"],
);
const sessions = [0, 1, 0].map((i, index) => ({
  version: packages[i].version,
  selections: replay(runtimes[i], scratch, String(index + 1), tests),
}));
const repeat = collect(input, digest, descriptor, tests.controls);
for (const { name, version } of packages) {
  const rebuilt = archive(repeat.files, { ...descriptor, version });
  assert(rebuilt.equals(archives.get(name)), name);
  console.log(name, "byte-identical rebuild", sha(rebuilt));
}
mkdirSync(out);
function save(name, bytes) {
  writeFileSync(join(out, name), bytes, { flag: "wx" });
  assert(read(out, name).equals(bytes), name);
}
for (const [name, bytes] of archives) save(name, bytes);
save("controls.json", json(tests));
save(
  "verification.json",
  json({
    scope: "Isolated winter QA only. Node broker replay, no host installation.",
    node: process.version,
    zlib: process.versions.zlib,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    input,
    measurementsSha256: digest,
    sourceZipSha256,
    plugin,
    modules,
    releaseSelections: packs.length,
    releaseRefusal: refusal,
    visuals,
    packages,
    byteIdenticalRebuild: true,
    sessions,
  }),
);
console.log(
  `Winter QA passed. Verified two reproducible packages and three backend sessions in ${out}`,
);
