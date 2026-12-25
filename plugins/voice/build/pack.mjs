// Builds voice-<version>.flockplugin.
//
//   node build/pack.mjs OUT_DIR
//
// A package holds plugin.json, backend/ and SHA256SUMS over both. FILES names
// everything that goes in: a new file is packed only when it is added here, and
// a backend file that was forgotten stops the build.

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readManifest } from "./manifest.mjs";
import { readZip, writeZip } from "./zip.mjs";

const VOICE = fileURLToPath(new URL("..", import.meta.url));
const SUMS = "SHA256SUMS";

/** Path in the package and, where it differs, in this folder. */
export const FILES = [
  ["plugin.json"],
  ["backend/audio-sink.mjs"],
  ["backend/audio_sink_worker.py"],
  ["backend/backend.mjs"],
  ["backend/errors.mjs"],
  ["backend/grammar.mjs"],
  ["backend/index.mjs"],
  ["backend/rpc.mjs"],
  ["backend/settings.mjs"],
  ["backend/speech.mjs"],
  ["backend/tts-nano-adapter.mjs"],
  ["backend/tts_nano_worker.py"],
  ["backend/worker.mjs"],
  ["backend/src/chunker/chunker.mjs", "src/chunker/chunker.mjs"],
  ["backend/src/filter/filter.mjs", "src/filter/filter.mjs"],
  ["backend/src/playback/playback.mjs", "src/playback/playback.mjs"],
  ["backend/src/turn/turn.mjs", "src/turn/turn.mjs"],
];

/** The one file whose imports lead out of backend/ while in the repository. */
const MOVED = "backend/speech.mjs";

const PRIVATE = [
  [/(^|\/)(data|work|state|library|cache|results)\//i, "private data"],
  [
    /\.(log|wav|mp3|ogg|flac|onnx|npz|db|sqlite|env|pem|key|bak|tmp)$/i,
    "a private or generated file",
  ],
  [/\.test\.mjs$|(^|\/)testing\//i, "a test"],
  [/(^|\/)\./, "a hidden file"],
];
const PLAIN = /^[a-zA-Z0-9._-]+(\/[a-zA-Z0-9._-]+)*$/;

export class PackError extends Error {
  name = "PackError";
}

function check(valid, message) {
  if (!valid) throw new PackError(message);
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

function checkName(path) {
  check(
    PLAIN.test(path) && !path.split("/").includes(".."),
    `${path} is not a plain relative path.`,
  );
  check(
    path === "plugin.json" || path === SUMS || path.startsWith("backend/"),
    `${path} has no place in a package.`,
  );
  for (const [pattern, what] of PRIVATE) {
    check(!pattern.test(path), `${path} is ${what} and must not be packed.`);
  }
}

/** Finds a private text in any file, in both encodings Windows programs write. */
function checkContent(path, data, canaries) {
  const texts = ["utf8", "utf16le"].map((encoding) =>
    data.toString(encoding).toLowerCase(),
  );
  // UTF-16 can also start at an odd byte.
  texts.push(data.subarray(1).toString("utf16le").toLowerCase());
  for (const canary of canaries) {
    const found = texts.some((text) => text.includes(canary.toLowerCase()));
    check(!found, `${path} holds a private text.`);
  }
}

/** The home folder in the ways a path to it is written. */
const homePaths = () => {
  const home = homedir();
  return [
    home,
    home.replaceAll("\\", "/"),
    home.replaceAll("\\", "\\\\"),
    home
      .replace(/^([a-z]):\\/i, (_, drive) => `/${drive}/`)
      .replaceAll("\\", "/"),
  ];
};

/** Checks a finished package from its bytes alone. Returns its files. */
export function verifyPackage(bytes, { canaries = homePaths() } = {}) {
  const files = readZip(bytes);
  check(files.has(SUMS), `${SUMS} is missing.`);
  check(files.has("plugin.json"), "plugin.json is missing.");
  const listed = new Map();
  for (const line of files
    .get(SUMS)
    .toString("utf8")
    .split("\n")
    .slice(0, -1)) {
    const [, digest, path] = /^([0-9a-f]{64}) {2}(.+)$/.exec(line) ?? [];
    check(path && !listed.has(path), `${SUMS} has a line that is not allowed.`);
    listed.set(path, digest);
  }
  for (const [path, data] of files) {
    checkName(path);
    checkContent(path, data, canaries);
    if (path === SUMS) continue;
    check(listed.has(path), `${path} is not listed in ${SUMS}.`);
    check(listed.get(path) === sha256(data), `${path} was changed.`);
  }
  for (const path of listed.keys())
    check(files.has(path), `${path} is missing.`);
  const { backend } = readManifest(files.get("plugin.json"));
  check(files.has(backend.entry), `${backend.entry} is missing.`);
  return files;
}

function read(root, path, source) {
  try {
    return readFileSync(join(root, source));
  } catch (error) {
    throw new PackError(`${path} cannot be read (${error.code}).`);
  }
}

/** In the package src/ lies inside backend/. */
function moveImports(data) {
  const text = data.toString("utf8");
  check(
    text.split('from "../src/').length === 3,
    `${MOVED} has other imports.`,
  );
  return Buffer.from(text.replaceAll('from "../src/', 'from "./src/'));
}

/**
 * @param {object} options
 * @param {string} options.outDir
 * @param {string} [options.root] The plugin's folder.
 * @param {string[][]} [options.files]
 * @returns {{ path: string, sha256: string, files: Map<string, Buffer> }}
 */
export function pack({ outDir, root = VOICE, files = FILES }) {
  const names = new Set(files.map(([path]) => path));
  for (const [path, source = path] of files) {
    checkName(path);
    check(existsSync(join(root, source)), `${source} is missing.`);
  }
  for (const entry of readdirSync(join(root, "backend"), {
    withFileTypes: true,
  })) {
    const path = `backend/${entry.name}`;
    if (entry.name === "__pycache__" || entry.name === "testing") continue;
    if (entry.isFile() && entry.name.endsWith(".test.mjs")) continue;
    check(names.has(path), `${path} is not in the list of packed files.`);
  }
  const contents = files
    .map(([path, source = path]) => {
      const data = read(root, path, source);
      return [path, path === MOVED ? moveImports(data) : data];
    })
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const sums = contents.map(([path, data]) => `${sha256(data)}  ${path}\n`);
  const bytes = writeZip([...contents, [SUMS, Buffer.from(sums.join(""))]]);
  const packed = verifyPackage(bytes);
  const { id, version } = readManifest(packed.get("plugin.json"));
  mkdirSync(outDir, { recursive: true });
  const path = join(resolve(outDir), `${id}-${version}.flockplugin`);
  writeFileSync(path, bytes);
  return { path, sha256: sha256(bytes), files: packed };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [outDir, ...rest] = process.argv.slice(2);
  if (!outDir || rest.length > 0) {
    console.error("Usage: node build/pack.mjs OUT_DIR");
    process.exit(2);
  }
  const { path, sha256: digest, files } = pack({ outDir });
  console.log(`${digest}  ${path} (${files.size} files)`);
}
