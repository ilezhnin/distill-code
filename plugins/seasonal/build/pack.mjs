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
import { validate } from "../tooling/validate.mjs";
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
const json = (value) => Buffer.from(JSON.stringify(value));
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

// A single compiler result can be checked independently of a release build.
export function readVisual(root, packId, images = new Map()) {
  const row = packs.find((item) => item.packId === packId);
  assert(row, "Unknown pack");
  const pack = parseJson(read(root, `${ART}/packs/${packId}.json`, 4 * MiB));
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
  const stats = validate(pack, resources);
  pack.completion = { id: row.id, cues: cueIds(row.id) };
  const content = json(pack);
  assert(content.length <= 4 * MiB, "Pack with cues exceeds 4 MiB");
  return { content, stats: { ...stats, bytes: content.length } };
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
    const { content, stats } = readVisual(root, packId, images);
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
  writeFileSync(file, zip, { flag: "wx" });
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
