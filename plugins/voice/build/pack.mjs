// Builds voice-<version>.flockplugin.
//
//   node build/pack.mjs OUT_DIR [--version 0.3.0]
//
// A package holds plugin.json, backend/ and SHA256SUMS over both. RELEASES
// names everything that goes into each version: a new file is packed only when
// it is added here, and a backend file that was forgotten stops the build.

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
import { parseArgs } from "node:util";

import { readManifest } from "./manifest.mjs";
import { readZip, writeZip } from "./zip.mjs";

const VOICE = fileURLToPath(new URL("..", import.meta.url));
const SUMS = "SHA256SUMS";

/**
 * What Voice 0.1.0 consists of. Each entry is a path in the package and, where
 * it differs, in this folder.
 */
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
  ["backend/src/speakable/speakable.mjs", "src/speakable/speakable.mjs"],
  ["backend/src/turn/turn.mjs", "src/turn/turn.mjs"],
];

/** The speaker library and what brings older data to it. */
const LIBRARY_FILES = [
  ["backend/library.mjs"],
  ["backend/migrations/migrate-1-to-2.mjs", "migrations/migrate-1-to-2.mjs"],
  ["backend/src/emotion/emotion.mjs", "src/emotion/emotion.mjs"],
  ["backend/src/library/library.mjs", "src/library/library.mjs"],
  ["backend/src/library/state.mjs", "src/library/state.mjs"],
  ["backend/src/library/wav.mjs", "src/library/wav.mjs"],
];

/** Cloned voices and dictation. */
const EXPRESSIVE_FILES = [
  ["backend/commands.mjs"],
  ["backend/expressive.mjs"],
  ["backend/stt-adapter.mjs"],
  ["backend/stt_worker.py"],
  ["backend/tts-clone-adapter.mjs"],
  ["backend/tts_clone_worker.py"],
  ["backend/src/capture/capture.mjs", "src/capture/capture.mjs"],
];

/** The Russian voices. Their models are installed apart and never packed. */
const SILERO_FILES = [
  ["backend/src/speakable/respell.mjs", "src/speakable/respell.mjs"],
  ["backend/tts-silero-adapter.mjs"],
  ["backend/tts_silero_worker.py"],
];

/** What plugin.json says since 0.2.0, and an older release does not have. */
const EXPRESSIVE_PARTS = {
  // A host of API 1.0 refuses a manifest with these members.
  members: ["name", "description"],
  permissions: ["chat.input"],
  contributions: ["command"],
  ids: ["dictation"],
  settings: ["engine", "device", "dictation", "recognizer"],
};

const WITHOUT_NOTHING = {
  members: [],
  permissions: [],
  contributions: [],
  ids: [],
  settings: [],
};

/** What Voice 0.2.0 has instead of the parts that need host API 1.3. */
const BEFORE_SILERO = {
  hostApi: "^1.0",
  stop: {
    id: "stop",
    label: "Stop speaking",
    icon: "audio",
    roles: ["assistant"],
  },
  engine: "nano",
};

/**
 * plugin.json describes the last one. Every older one is for host API 1.0, and
 * lacks the parts `without`.
 */
export const RELEASES = {
  "0.1.0": { dataSchema: 1, files: FILES, without: EXPRESSIVE_PARTS },
  "0.1.1": {
    dataSchema: 2,
    files: [...FILES, ...LIBRARY_FILES],
    without: EXPRESSIVE_PARTS,
  },
  "0.2.0": {
    dataSchema: 2,
    files: [...FILES, ...LIBRARY_FILES, ...EXPRESSIVE_FILES],
  },
  "0.3.0": {
    dataSchema: 2,
    files: [...FILES, ...LIBRARY_FILES, ...EXPRESSIVE_FILES, ...SILERO_FILES],
  },
};
const FIRST = "0.1.0";
const LAST = "0.3.0";

/**
 * The files whose imports lead out of backend/ while in the repository, and how
 * many of them do.
 */
const MOVED = new Map([
  ["backend/speech.mjs", 2],
  ["backend/library.mjs", 2],
  ["backend/expressive.mjs", 2],
  ["backend/tts-silero-adapter.mjs", 1],
]);

const PRIVATE = [
  [/(^|\/)(data|work|state|cache|results|logs?)\//i, "private data"],
  // The code of the speaker library has the name of the folder with its clips.
  [/(^|\/)(?<!^backend\/src\/)library\//i, "private data"],
  [/^backend\/src\/library\/.*(?<!\.mjs)$/i, "private data"],
  [
    /\.(log|wav|mp3|ogg|flac|onnx|npz|safetensors|pth?|bin|gguf|exe|dll|db|sqlite|env|pem|key|bak|tmp)$/i,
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

/** In the package src/ and migrations/ lie inside backend/. */
function moveImports(path, data) {
  let count = 0;
  const text = data
    .toString("utf8")
    .replace(/(?<=from ")\.\.(?=\/(src|migrations)\/)/g, () => {
      count += 1;
      return ".";
    });
  check(count === MOVED.get(path), `${path} has other imports.`);
  return Buffer.from(text);
}

/** The manifest without the Russian voices and all that needs API 1.3. */
function beforeSilero({ contributes, ...manifest }) {
  const { hostApi, stop, engine } = BEFORE_SILERO;
  const [{ activeIcon, activeLabel, ...speak }] = contributes["message.action"];
  const [{ fields, ...settings }] = contributes["settings.schema"];
  const older = fields
    .filter(({ key }) => key !== "sileroVoice")
    .map(({ group, visibleWhen, ...field }) => {
      if (field.key !== "engine") return field;
      const options = field.options.filter(({ value }) => value !== "silero");
      return { ...field, default: engine, options };
    });
  return {
    ...manifest,
    hostApi,
    contributes: {
      ...contributes,
      "message.action": [speak, stop],
      command: contributes.command.map(
        ({ requiresChatOn, ...command }) => command,
      ),
      "settings.schema": [{ ...settings, fields: older }],
    },
  };
}

/** plugin.json of a release. That of the last one is taken as it is. */
function describeRelease(data, version) {
  const last = readManifest(data);
  check(
    last.version === LAST && last.dataSchema === RELEASES[LAST].dataSchema,
    `plugin.json does not describe ${LAST}.`,
  );
  if (version === LAST) return data;
  const manifest = beforeSilero(last);
  const { dataSchema, without = WITHOUT_NOTHING } = RELEASES[version];
  const contributes = {};
  for (const [kind, entries] of Object.entries(manifest.contributes)) {
    if (without.contributions.includes(kind)) continue;
    contributes[kind] = entries
      .filter(({ id }) => !without.ids.includes(id))
      .map(({ fields, ...entry }) =>
        fields
          ? {
              ...entry,
              fields: fields.filter(
                ({ key }) => !without.settings.includes(key),
              ),
            }
          : entry,
      );
  }
  const permissions = manifest.permissions.filter(
    (name) => !without.permissions.includes(name),
  );
  const older = Object.fromEntries(
    Object.entries({
      ...manifest,
      version,
      dataSchema,
      permissions,
      contributes,
    }).filter(([name]) => !without.members.includes(name)),
  );
  return Buffer.from(`${JSON.stringify(older, null, 2)}\n`);
}

/**
 * @param {object} options
 * @param {string} options.outDir
 * @param {keyof typeof RELEASES} [options.version]
 * @param {string} [options.root] The plugin's folder.
 * @param {string[][]} [options.files]
 * @returns {{ path: string, sha256: string, files: Map<string, Buffer> }}
 */
export function pack({
  outDir,
  version = FIRST,
  root = VOICE,
  files = RELEASES[version]?.files,
}) {
  check(Object.hasOwn(RELEASES, version), `There is no version ${version}.`);
  // A file of a later release is not forgotten, only not in this one.
  const names = new Set(
    [...files, ...Object.values(RELEASES).flatMap(({ files }) => files)].map(
      ([path]) => path,
    ),
  );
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
      if (path === "plugin.json") return [path, describeRelease(data, version)];
      return [path, MOVED.has(path) ? moveImports(path, data) : data];
    })
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const sums = contents.map(([path, data]) => `${sha256(data)}  ${path}\n`);
  const bytes = writeZip([...contents, [SUMS, Buffer.from(sums.join(""))]]);
  const packed = verifyPackage(bytes);
  const { id } = readManifest(packed.get("plugin.json"));
  mkdirSync(outDir, { recursive: true });
  const path = join(resolve(outDir), `${id}-${version}.flockplugin`);
  writeFileSync(path, bytes);
  return { path, sha256: sha256(bytes), files: packed };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const usage = () => {
    const versions = Object.keys(RELEASES).join(" | ");
    console.error(`Usage: node build/pack.mjs OUT_DIR [--version ${versions}]`);
    process.exit(2);
  };
  const options = { version: { type: "string", default: FIRST } };
  let args;
  try {
    args = parseArgs({ options, allowPositionals: true });
  } catch {
    usage();
  }
  const [outDir, ...rest] = args.positionals;
  const { version } = args.values;
  if (!outDir || rest.length > 0 || !Object.hasOwn(RELEASES, version)) usage();
  const { path, sha256: digest, files } = pack({ outDir, version });
  console.log(`${digest}  ${path} (${files.size} files)`);
}
