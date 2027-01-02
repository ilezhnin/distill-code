// Builds voice-<version>.flockplugin.
//
//   node build/pack.mjs OUT_DIR [--version 0.7.1]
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

import { ACCEPTED, PRESETS } from "../backend/tts-qwen-adapter.mjs";
import { MODELS } from "../backend/tts-silero-adapter.mjs";
import { readManifest } from "./manifest.mjs";
import { readZip, writeZip } from "./zip.mjs";

const VOICE = fileURLToPath(new URL("..", import.meta.url));
const SUMS = "SHA256SUMS";
/** The only exception to the size budget is the exact published MIT file. */
const MAX_BYTES = 5_000_000;
const OPEN_MODEL = "backend/setup/" + MODELS.open.file;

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

/**
 * The commands of the speaker library and the choice of a recording, without
 * the cloned voices of 0.2.0 and without dictation.
 */
const CASTING_FILES = [["backend/casting.mjs"], ["backend/commands.mjs"]];

/** The Russian voices before the introduction of in-app setup. */
const SILERO_FILES = [
  ["backend/src/speakable/respell.mjs", "src/speakable/respell.mjs"],
  ["backend/tts-silero-adapter.mjs"],
  ["backend/tts_silero_worker.py"],
];

/** What brings the data of an older version to schema 3. */
const UPGRADE_FILES = [
  ["backend/migrations/migrate-2-to-3.mjs", "migrations/migrate-2-to-3.mjs"],
  ["backend/upgrade.mjs"],
];

const presetPath = (name) => `backend/presets/${name}`;
const LICENCE = presetPath("LICENSE.md");
const NOTICE = presetPath("NOTICE.md");
/** The only recordings a package may hold. */
const RECORDINGS = Object.values(PRESETS).map(({ file }) => presetPath(file));

/** The natural voices. Their model is installed apart and never packed. */
const QWEN_FILES = [
  ["backend/stress.json"],
  ["backend/tts-qwen-adapter.mjs"],
  ["backend/tts_qwen_stress.py"],
  ["backend/tts_qwen_worker.py"],
  [presetPath("presets.json")],
  [LICENCE],
  [NOTICE],
  ...RECORDINGS.map((path) => [path]),
];

const SETUP = [
  MODELS.open.file,
  "setup.mjs", "provision.mjs", "bootstrap.mjs", "THIRD-PARTY.md",
  ...["nano", "silero", "qwen"].flatMap((id) =>
    [`install-${id}-runtime.mjs`, `${id}-requirements.lock.txt`]),
].map((name) => ["backend/setup/" + name, "build/" + name]);

const WITH_CASTING = [
  ...FILES,
  ...LIBRARY_FILES,
  ...SILERO_FILES,
  ...UPGRADE_FILES,
  ...QWEN_FILES,
  ...CASTING_FILES,
];

/** What 0.2.0 and 0.3.0 say in plugin.json, and an older release does not. */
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
 * plugin.json describes the last one, and the files plugin-<version>.json beside
 * this one those before it. Every older one is made from that of 0.3.0: it is
 * for host API 1.0, and lacks the parts `without`.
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
  // Cloned voices and dictation stay in the repository until they can be
  // installed.
  "0.3.1": {
    dataSchema: 3,
    files: [...FILES, ...LIBRARY_FILES, ...SILERO_FILES, ...UPGRADE_FILES],
  },
  "0.4.0": {
    dataSchema: 4,
    files: [
      ...FILES,
      ...LIBRARY_FILES,
      ...SILERO_FILES,
      ...UPGRADE_FILES,
      ...QWEN_FILES,
    ],
  },
  // A natural voice can follow a speaker of the library. The recordings of the
  // operator stay in the data folder: no package ever holds one.
  "0.5.0": { dataSchema: 5, files: WITH_CASTING },
  "0.6.2": { dataSchema: 5, files: [...WITH_CASTING, ...SETUP] },
  // The speakers and their recordings are managed in lists of host API 1.7. The
  // data and the settings are those of 0.5.0, so 0.6.2 can take them back.
  "0.7.1": { dataSchema: 5, files: [...WITH_CASTING, ...SETUP] },
};
const LAST = "0.7.1";
/** Those whose plugin.json is kept beside this file. */
const KEPT = ["0.3.0", "0.3.1", "0.4.0", "0.5.0", "0.6.2"];
const WITH_EXPRESSIVE = "0.3.0";
/** Those that prepare the voices themselves and bring the free Russian model. */
const WITH_SETUP = ["0.6.2", "0.7.1"];
/** The blocks of backend/commands.mjs a release is too old for. */
const NEWER_COMMANDS = {
  "0.2.0": ["1.5", "1.7"],
  "0.3.0": ["1.5", "1.7"],
  "0.5.0": ["1.5", "1.7"],
  "0.6.2": ["1.7"],
};

/**
 * The files whose imports lead out of backend/ while in the repository, and how
 * many of them do.
 */
const MOVED = new Map([
  ["backend/speech.mjs", 2],
  ["backend/library.mjs", 3],
  ["backend/expressive.mjs", 2],
  ["backend/casting.mjs", 1],
  ["backend/tts-silero-adapter.mjs", 1],
  ["backend/tts-qwen-adapter.mjs", 1],
  ["backend/upgrade.mjs", 1],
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
  // Python leaves it behind where a worker ran without -B.
  [/(^|\/)__pycache__(\/|$)|\.py[cod]$/i, "Python bytecode"],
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
  if (RECORDINGS.includes(path) || path === OPEN_MODEL) return;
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

/** What NOTICE.md has to say, whatever its line breaks. */
const DUTIES = [
  [
    "the binding sentence",
    "By obtaining, installing, using or redistributing the Voice package (.flockplugin) or any recording in it, you agree to comply with the use restrictions in Section 2 of LICENSE.md.",
  ],
  ["duty (a)", "(a) include both LICENSE.md and NOTICE.md, and"],
  [
    "duty (b)",
    "(b) require every recipient, and everyone who redistributes after them, to comply with the use restrictions in Section 2 of LICENSE.md and to include both LICENSE.md and NOTICE.md when they redistribute.",
  ],
];

/**
 * The recordings are under OpenRAIL. Whoever gets the package has to get the
 * licence with it and be bound to its use restrictions.
 */
function checkRecordings(files, { description = "" }) {
  const recordings = [...files.keys()].filter((path) => path.endsWith(".wav"));
  if (recordings.length === 0) return;
  const list = files.get(presetPath("presets.json"));
  check(list, "The recordings have no presets.json.");
  const presets = Object.values(JSON.parse(list.toString("utf8")).presets);
  for (const { file, bytes, sha256: digest } of presets) {
    const data = files.get(presetPath(file));
    check(
      data?.length === bytes && sha256(data) === digest,
      `${file} is not the recording that presets.json names.`,
    );
  }
  check(
    presets.length === recordings.length,
    "A recording is not named in presets.json.",
  );
  const licence = files.get(LICENCE);
  check(licence, "The recordings have no LICENSE.md.");
  check(
    sha256(licence) === ACCEPTED.licence,
    "LICENSE.md is not the licence of the recordings.",
  );
  check(files.has(NOTICE), "The recordings have no NOTICE.md.");
  const notice = files.get(NOTICE).toString("utf8").replace(/\s+/g, " ");
  for (const { file } of presets) {
    check(notice.includes(file), `NOTICE.md does not name ${file}.`);
  }
  for (const [what, words] of DUTIES) {
    check(notice.includes(words), `NOTICE.md lacks ${what}.`);
  }
  check(
    !/require the same/i.test(notice),
    'NOTICE.md says "require the same" and not what is required.',
  );
  for (const words of ["OpenRAIL", "binds you", "Section 2"]) {
    check(
      description.includes(words),
      `The description in plugin.json lacks "${words}".`,
    );
  }
}

/** Checks a finished package from its bytes alone. Returns its files. */
export function verifyPackage(bytes, { canaries = homePaths() } = {}) {
  check(
    bytes.length < MAX_BYTES + MODELS.open.bytes,
    `The package has ${bytes.length} bytes. Excluding Silero, ${MAX_BYTES} are too many bytes.`,
  );
  const files = readZip(bytes);
  const model = files.get(OPEN_MODEL);
  if (model) check(model.length === MODELS.open.bytes && sha256(model) === MODELS.open.sha256,
    "The bundled Silero model does not match the published pin.");
  check(bytes.length - (model?.length ?? 0) < MAX_BYTES, `Excluding Silero, ${MAX_BYTES} are too many bytes.`);
  check(files.has(SUMS), `${SUMS} is missing.`);
  check(files.has("plugin.json"), "plugin.json is missing.");
  const names = new Set([...files.keys()].map((path) => path.toLowerCase()));
  check(names.size === files.size, "Package names differ only by case.");
  const lines = files.get(SUMS).toString("utf8").split("\n");
  check(lines.pop() === "", `${SUMS} must end with a newline.`);
  const listed = new Map();
  let previous = "";
  for (const line of lines) {
    const [, digest, path] = /^([0-9a-f]{64}) {2}(.+)$/.exec(line) ?? [];
    check(
      path && path > previous && path !== SUMS,
      `${SUMS} has a line that is not allowed.`,
    );
    listed.set(path, digest);
    previous = path;
  }
  for (const [path, data] of files) {
    checkName(path);
    if (path !== OPEN_MODEL) checkContent(path, data, canaries);
    if (path === SUMS) continue;
    check(listed.has(path), `${path} is not listed in ${SUMS}.`);
    check(listed.get(path) === sha256(data), `${path} was changed.`);
  }
  for (const path of listed.keys())
    check(files.has(path), `${path} is missing.`);
  const manifest = readManifest(files.get("plugin.json"));
  const { entry } = manifest.backend;
  check(files.has(entry), `${entry} is missing.`);
  const hasSetup = WITH_SETUP.includes(manifest.version);
  if (hasSetup) {
    for (const [name] of SETUP) check(files.has(name), name + " is missing.");
    const notices = files.get("backend/setup/THIRD-PARTY.md").toString("utf8");
    const russian = notices.split("## Russian voices")[1]?.split("## uv")[0].trim();
    check(russian && sha256(russian) === "065144078ca5d71c17035738307033339e8700835a8fd05287a8b34e4fc84086",
      "The Silero licence notice is missing or changed.");
    check(JSON.stringify(manifest.installTerms?.files) === JSON.stringify([NOTICE, LICENCE]),
      "Show NOTICE.md and LICENSE.md before installation.");
    for (const lang of ["en", "es"]) {
      const summary = manifest.installTerms[lang];
      check(["OpenRAIL", "2", "LICENSE.md", "NOTICE.md"].every((word) => summary.includes(word)),
        "The installation summary must include the OpenRAIL obligations.");
    }
  } else check(!model, "Only the setup package may include Silero.");
  checkRecordings(files, manifest);
  if (hasSetup)
    check(sha256(files.get(NOTICE)) === ACCEPTED.notice, "The OpenRAIL notice has changed.");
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

/** A package offers no command that its plugin.json does not know. */
function withoutNewer(data, versions) {
  let text = data.toString("utf8");
  for (const version of versions) {
    const [begin, end] = ["Begin", "End"].map((edge) => `  // ${edge} API ${version}\n`);
    const [before, block, ...more] = text.split(begin);
    const at = block?.indexOf(end) ?? -1;
    check(at >= 0 && more.length === 0, `backend/commands.mjs lacks the API ${version} block.`);
    text = before + block.slice(at + end.length);
  }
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

/** plugin.json of a release. The last one and those kept are taken as they are. */
function describeRelease(data, version) {
  const last = readManifest(data);
  check(
    last.version === LAST && last.dataSchema === RELEASES[LAST].dataSchema,
    `plugin.json does not describe ${LAST}.`,
  );
  if (version === LAST) return data;
  const readKept = (kept) =>
    readFileSync(new URL(`plugin-${kept}.json`, import.meta.url));
  if (KEPT.includes(version)) return readKept(version);
  const manifest = beforeSilero(readManifest(readKept(WITH_EXPRESSIVE)));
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
  version = LAST,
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
  for (const folder of ["backend", "backend/presets"]) {
    if (!existsSync(join(root, folder))) continue;
    for (const { name } of readdirSync(join(root, folder), {
      withFileTypes: true,
    })) {
      const path = `${folder}/${name}`;
      if (["__pycache__", "testing", "presets"].includes(name)) continue;
      if (name.endsWith(".test.mjs")) continue;
      check(names.has(path), `${path} is not in the list of packed files.`);
    }
  }
  const contents = files
    .map(([path, source = path]) => {
      const data = read(root, path, source);
      if (path === "backend/index.mjs")
        return [path, Buffer.from(WITH_SETUP.includes(version)
          ? data.toString().replace("../build/setup.mjs", "./setup/setup.mjs")
          : data.toString().replace(/^    contributes\("voice-setup"\).*\n/m, ""))];
      if (path.startsWith("backend/setup/") && path.endsWith(".mjs"))
        return [path, Buffer.from(data.toString().replaceAll('"../backend/', '"../'))];
      if (path === "plugin.json") return [path, describeRelease(data, version)];
      if (path === "backend/commands.mjs" && Object.hasOwn(NEWER_COMMANDS, version))
        return [path, withoutNewer(data, NEWER_COMMANDS[version])];
      return [path, MOVED.has(path) ? moveImports(path, data) : data];
    })
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const sums = contents.map(([path, data]) => `${sha256(data)}  ${path}\n`);
  const bytes = writeZip([...contents, [SUMS, Buffer.from(sums.join(""))]]);
  const packed = verifyPackage(bytes);
  const { id } = readManifest(packed.get("plugin.json"));
  mkdirSync(outDir, { recursive: true });
  const path = join(resolve(outDir), `${id}-${version}.flockplugin`);
  try {
    writeFileSync(path, bytes, { flag: "wx", flush: true });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const saved = readFileSync(path);
  check(saved.equals(bytes), "This version already exists with different bytes or was not completely written.");
  return { path, sha256: sha256(saved), files: packed };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const usage = () => {
    console.error(`Usage: node build/pack.mjs OUT_DIR [--version ${LAST}]`);
    process.exit(2);
  };
  const options = { version: { type: "string", default: LAST } };
  let args;
  try {
    args = parseArgs({ options, allowPositionals: true });
  } catch {
    usage();
  }
  const [outDir, ...rest] = args.positionals;
  const { version } = args.values;
  if (!outDir || rest.length > 0 || version !== LAST) usage();
  const { path, sha256: digest, files } = pack({ outDir, version });
  console.log(`${digest}  ${path} (${files.size} files)`);
}
