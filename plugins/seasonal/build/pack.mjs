// node build/pack.mjs COMPILER_OUTPUT OUT_DIR [--locale en|es]
// COMPILER_OUTPUT holds the compiler's decorations/paper/{packs,images}.
// Never infer a missing selection from a different stage or from a preview.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkSlug, packs, WINTER } from "../backend/catalog.mjs";
import { parseJson } from "../backend/json.mjs";
import { serializePack, validate } from "../tooling/validate.mjs";
import { manifest } from "./manifest.mjs";
import { readZip, writeZip } from "./zip.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ART = "decorations/paper";
const MODULES = [
  "backend/index.mjs",
  "backend/json.mjs",
  "backend/catalog.mjs",
  "backend/protocol.mjs",
  "src/calendar/calendar.mjs",
  "src/selection/selection.mjs",
];
const MiB = 1024 * 1024;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const cueIds = (id) =>
  id === WINTER ? ["w-silent-night", "w-sugar-plum"] : [id];
const allCues = [...new Set(packs.flatMap((row) => cueIds(row.id)))];

function read(root, path, limit) {
  let current = root;
  for (const part of path.split("/")) {
    assert(
      readdirSync(current).includes(part),
      `Missing or misnamed file: ${path}`,
    );
    current = join(current, part);
    assert(!lstatSync(current).isSymbolicLink(), `Unexpected link: ${path}`);
  }
  const info = lstatSync(current);
  assert(
    info.isFile() && info.size > 0 && info.size <= limit,
    `Invalid file size: ${path}`,
  );
  const bytes = readFileSync(current);
  assert.equal(bytes.length, info.size);
  return bytes;
}

export function checkWav(bytes) {
  const size = bytes.length - 44;
  assert(
    size > 0 && size % 4 === 0 && size <= 5 * 192000,
    "Invalid WAV length",
  );
  const header = Buffer.from(
    "524946460000000057415645666d7420100000000100020080bb000000ee0200040010006461746100000000",
    "hex",
  );
  header.writeUInt32LE(size + 36, 4);
  header.writeUInt32LE(size, 40);
  assert(
    header.equals(bytes.subarray(0, 44)),
    "Expected canonical stereo PCM WAV",
  );
}

// Release inventory is independent of the export under test. Responsive
// alternatives share a slot or scene and may add layers within a palette.
const baseSlots = [
  "avatar",
  "chat-background",
  "chat-hang",
  "chat-rim",
  "composer",
  "shell-background",
  "shell-corner",
  "sidebar-rim",
  "toast-card",
  "toast-emblem",
  "toast-rim",
];
export const releaseScenes = {
  "april-fools": ["spring-can", "stowaway-paper-fish"],
  "cosmonautics-day": ["liftoff", "capsule-returns"],
  "earth-day": ["maple-key-grows", "hatchling-meets-tide"],
  easter: ["hare-hides-egg", "chick-hatches"],
  "flock-anniversary": ["room-on-the-wire", "candle-courier"],
  "flock-lantern-festival": ["lantern-kindling", "lantern-relay"],
  "friday-the-13th": ["cat-under-ladder", "mending-mirror"],
  halloween: ["blinking-eyes", "pumpkin-vigil"],
  harvest: ["harvest-mouse", "harvest-scarecrow"],
  "lunar-new-year": ["lunar-dragon", "lunar-plum"],
  perseids: ["perseids-goose", "perseids-observatory"],
  "programmers-day": ["carry-the-one", "duck-untangles"],
  "saint-patrick": ["saint-patrick-fourth-leaf", "saint-patrick-empty-shoes"],
  sakura: ["sakura-blossoms", "sakura-gust"],
  "spring-festival": [
    "spring-festival-maypole-bees",
    "spring-festival-dandelion-flight",
  ],
  "summer-solstice": ["solstice-sun-gate", "solstice-bee-visit"],
  "talk-like-a-pirate-day": ["kraken-courtesy", "buried-treasure"],
  tanabata: ["tanabata-wish-on-wind", "tanabata-magpie-bridge"],
  valentines: ["valentines-love-letter", "valentines-snail-meeting"],
  "w-afterglow": ["fox-pounce", "sleigh-delivery", "bullfinch"],
  "w-ambient": ["snowman-build", "sleigh-delivery", "fox-pounce"],
  "w-buildup": ["snowman-build", "sleigh-delivery", "bullfinch"],
  "w-celebration": ["bullfinch", "sleigh-delivery", "snowman-build"],
  "w-new-year-countdown": [
    "snowman-build",
    "midnight-clock",
    "sleigh-delivery",
  ],
  "w-new-year": ["bullfinch", "midnight-clock", "sleigh-delivery"],
  "winter-wonderland": ["snowman-build", "bullfinch", "fox-pounce"],
};

assert.deepEqual(
  Object.keys(releaseScenes).sort(),
  packs.map((p) => p.packId).sort(),
  "Seasonal release catalog",
);

// validate() already proves unique IDs, both card colors, nonempty trees
// ending in actual images, and exact image usage for this pack.
function checkRelease(pack, winter) {
  const slots =
    pack.id === "halloween" ? [...baseSlots, "composer-hang"] : baseSlots;
  assert.deepEqual(
    pack.slots.map((s) => s.slot).sort(),
    slots.toSorted(),
    `${pack.id} slots`,
  );
  assert.deepEqual(
    pack.scenes.map((s) => s.id).sort(),
    releaseScenes[pack.id].toSorted(),
    `${pack.id} scenes`,
  );
  function checkAction(node) {
    assert(!node.tracks?.some((t) => t.loop), "Ambient motion in a scene");
    node.children?.forEach(checkAction);
  }
  for (const item of [...pack.slots, ...pack.scenes]) {
    if (item.slot === "toast-card") continue;
    const schemes = new Set();
    const wings = [];
    for (const { when, root } of item.layers) {
      if (when.composer === false) wings.push(when.scheme);
      else {
        schemes.add(when.scheme);
        if (item.id && !winter) checkAction(root);
      }
    }
    const name = `${pack.id}/${item.slot ?? item.id}`;
    assert.deepEqual(schemes, new Set(["dark", "light"]), `${name} palettes`);
    if (item.id && !winter)
      assert.deepEqual(wings.sort(), ["dark", "light"], `${name} wings`);
  }
}

// A single compiler result can be checked independently of a release build.
export function readVisual(
  root,
  packId,
  images = new Map(),
  { release = false, winterExport = false } = {},
) {
  const row = packs.find((item) => item.packId === packId);
  assert(row, "Unknown pack");
  const input = read(root, `${ART}/packs/${packId}.json`, 4 * MiB);
  const pack = parseJson(input);
  assert.equal(pack.id, packId, "Wrong pack in file");
  assert(
    Array.isArray(pack.images) && pack.images.length <= 128,
    "Image count",
  );
  const resources = new Map();
  let encoded = 0;
  for (const { id } of pack.images) {
    checkSlug(id);
    if (!images.has(id))
      images.set(id, read(root, `${ART}/images/${id}.png`, 8 * MiB));
    const bytes = images.get(id);
    encoded += bytes.length;
    assert(encoded <= 32 * MiB, "Image budget");
    resources.set(id, bytes);
  }
  // Winter's exporter has already inserted cues. Reconstruct its exact
  // bytes from the visual input before accepting it into the combined set.
  if (winterExport) pack.completion = null;
  const stats = validate(pack, resources);
  if (release) checkRelease(pack, row.id === WINTER);
  const visual = winterExport ? serializePack(pack) : input;
  pack.completion = { id: row.id, cues: cueIds(row.id) };
  const content = serializePack(pack);
  if (winterExport) assert(content.equals(input), packId);
  return { pack, visual, content, stats: { ...stats, bytes: content.length } };
}

function sums(entries) {
  return Buffer.from(
    entries.map(([path, bytes]) => `${sha(bytes)}  ${path}\n`).join(""),
  );
}

// Read back only our own archive. Check both the complete validated input list
// and the hashes of the bytes actually inflated from the archive.
export function verify(zip, expected) {
  assert(zip.length <= 512 * MiB, "Archive size");
  const [[name, list], ...entries] = readZip(zip);
  assert.equal(name, "SHA256SUMS");
  assert(list.equals(sums(entries)), "SHA256SUMS mismatch");
  assert.deepEqual(
    entries.map(([path]) => path),
    [...expected.keys()].sort(),
  );
  for (const [path, bytes] of entries) {
    assert(bytes.equals(expected.get(path)), `Changed package entry: ${path}`);
  }
}

export function build(input, locale = "en") {
  const root = realpathSync(input);
  const files = new Map();
  let unpacked = 0;
  function add(path, bytes) {
    assert(!files.has(path), "Duplicate package entry");
    unpacked += bytes.length;
    assert(files.size < 4095 && unpacked <= 1024 * MiB, "Package budget");
    files.set(path, bytes);
  }

  const source = read(ROOT, "plugin.json", 65536);
  assert.deepEqual(parseJson(source), manifest(), "Regenerate plugin.json");
  const descriptor = manifest(locale);
  const body = Buffer.from(`${JSON.stringify(descriptor, null, 2)}\n`);
  assert(body.length <= 65536, "Manifest exceeds 64 KiB");
  add("plugin.json", body);
  for (const path of MODULES) add(path, read(ROOT, path, MiB));

  const credits = read(ROOT, `${ART}/CREDITS.md`, MiB);
  add(`${ART}/CREDITS.md`, credits);
  assert.equal(allCues.length, 22);
  for (const id of allCues) {
    checkSlug(id);
    assert(credits.includes(`\x60${id}\x60`), `Missing credit for ${id}`);
    const path = `${ART}/cues/${id}.wav`;
    const wav = read(ROOT, path, MiB);
    checkWav(wav);
    add(path, wav);
  }

  const reports = {};
  const images = new Map();
  for (const { packId } of packs) {
    const { content, stats } = readVisual(root, packId, images, {
      release: true,
    });
    add(`${ART}/packs/${packId}.json`, content);
    reports[packId] = stats;
  }
  for (const [id, bytes] of images) add(`${ART}/images/${id}.png`, bytes);
  for (const folder of ["images", "packs"]) {
    const prefix = `${ART}/${folder}/`;
    const names = [...files.keys()].filter((path) => path.startsWith(prefix));
    assert.deepEqual(
      readdirSync(join(root, prefix)).sort(),
      names.map((path) => path.slice(prefix.length)).sort(),
      `Unexpected compiler output in ${folder}`,
    );
  }

  const entries = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  const list = sums(entries);
  assert(
    list.length <= MiB && unpacked + list.length <= 1024 * MiB,
    "Checksums budget",
  );
  const zip = writeZip([["SHA256SUMS", list], ...entries]);
  verify(zip, files);
  return {
    zip,
    descriptor,
    reports,
    unpacked: unpacked + list.length,
    count: files.size + 1,
  };
}

export function pack(input, outDir, locale = "en") {
  const target = resolve(outDir);
  const path = relative(ROOT, target);
  assert(
    isAbsolute(path) || path.startsWith(`..${sep}`) || path === "..",
    "Output must be outside the plugin",
  );
  const { zip, descriptor, reports, unpacked, count } = build(input, locale);
  mkdirSync(target, { recursive: true });
  const file = join(
    target,
    `${descriptor.id}-${descriptor.version}.flockplugin`,
  );
  writeFileSync(file, zip, { flag: "wx", flush: true });
  assert(readFileSync(file).equals(zip), "Package write mismatch");
  return {
    file,
    sha256: sha(zip),
    bytes: zip.length,
    unpacked,
    count,
    reports,
  };
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { locale: { type: "string" } },
  });
  assert.equal(
    positionals.length,
    2,
    "Expected compiler output and destination directory",
  );
  console.log(JSON.stringify(pack(...positionals, values.locale), null, 2));
}
