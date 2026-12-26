// Puts the natural voices of Qwen3-TTS into the folder where Voice looks for
// them, or checks what is there:
//
//   node build/install-qwen-runtime.mjs CACHE_DIR [--from MODELS_DIR]
//   node build/install-qwen-runtime.mjs CACHE_DIR --verify
//
//   <CACHE_DIR>/models/qwen/tts/        the speech model, 4.5 GB
//   <CACHE_DIR>/models/qwen/ruaccent/   what sets the stress marks, 0.4 GB
//   <CACHE_DIR>/qwen-runtime/           Python 3.12, torch for CUDA, 7.9 GB
//   <CACHE_DIR>/qwen-receipt.json       written last: all of it has passed
//
// It shows the terms of the recordings and of the model and asks before it does
// anything. `--from` takes model files from `qwen/` and `ruaccent/` of a folder,
// through the same hash check, and downloads only what is missing there.
// `--verify` changes nothing and names the first file that is wrong.
//
// The pins and the shape are those of install-nano-runtime.mjs: a part gets its
// final name after it has passed, and one that is wrong is reported and left.
// Voice speaks only with a receipt, so an installation that was broken off never
// counts as one. Running this again repairs it.

import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  ACCEPTED,
  entriesOf,
  MODELS,
  modelDirOf,
  PINS,
  PRESETS,
  pythonOf,
  QwenEngine,
  REQUIRED_FILES,
  receiptOf,
  runtimeOf,
} from "../backend/tts-qwen-adapter.mjs";
import {
  checkCacheDir,
  fetchBytes,
  InstallError,
  installFile,
  installRuntime,
  PYTHON,
  runProgram,
  verifyFile,
  verifyRuntime,
} from "./install-nano-runtime.mjs";

const pathTo = (name) => fileURLToPath(new URL(name, import.meta.url));
const LOCK = pathTo("./qwen-requirements.lock.txt");
const NOTICE = pathTo("../backend/presets/NOTICE.md");
const LICENCE = pathTo("../backend/presets/LICENSE.md");
const STRESS = pathTo("../backend/tts_qwen_stress.py");
/** torch for CUDA is on its own index. See install-silero-runtime.mjs. */
const INDEXES = [
  ...["--index-url", "https://pypi.org/simple"],
  ...["--extra-index-url", "https://download.pytorch.org/whl/cu128"],
  ...["--index-strategy", "unsafe-best-match"],
];
/** The folders below the one of `--from`. */
const SOURCES = { tts: "qwen", ruaccent: "ruaccent" };

const CAVEAT =
  "The model Qwen3-TTS 1.7B ru-stress is published under Apache-2.0. Its author warns that part of its training texts comes from a collection without a stated licence, and asks to check this before commercial use. The voices are from Dialogs, OpenRAIL, with use restrictions.";

/** What the operator agrees to before anything is copied or downloaded. */
export const termsOf = () =>
  [
    readFileSync(NOTICE, "utf8"),
    `The licence in full: ${LICENCE}`,
    "",
    CAVEAT,
  ].join("\n");

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** What `PINS` of the adapter has to be. */
export const pinsOf = (lock = LOCK, models = MODELS) =>
  sha256(
    JSON.stringify([
      PYTHON,
      readFileSync(lock, "utf8").replaceAll("\r\n", "\n"),
      models,
    ]),
  );

// --- checks -------------------------------------------------------------------

const CHECK_RECORDS = `
import base64, hashlib, json, sys
from concurrent.futures import ThreadPoolExecutor
from importlib.metadata import distributions
from pathlib import Path
root = Path(sys.prefix).resolve()
def named(path):
    return path.relative_to(root).as_posix()
def is_right(entry):
    path, size, digest = entry
    if not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as file:
        found = hashlib.file_digest(file, "sha256").digest()
    return base64.urlsafe_b64encode(found).rstrip(b"=").decode() == digest
entries, records = [], []
for package in sorted(distributions(), key=lambda package: package.metadata["Name"].lower()):
    record = Path(package.locate_file(f"{Path(package._path).name}/RECORD")).resolve()
    if not record.is_file():
        print(json.dumps({"wrong": named(record)}))
        sys.exit()
    records.append(record)
    for file in package.files:
        if file.hash is not None and file.hash.mode == "sha256":
            entries.append((Path(file.locate()).resolve(), file.size, file.hash.value))
with ThreadPoolExecutor(8) as pool:
    wrong = [entry[0] for entry, right in zip(entries, pool.map(is_right, entries)) if not right]
print(json.dumps({"wrong": named(wrong[0]) if wrong else None,
                  "verified": [named(entry[0]) for entry in entries] + [named(path) for path in records]}))
`;

/**
 * Compares every file of the installed packages with the RECORD of its wheel:
 * size and SHA-256. uv has taken only wheels whose hash is in the lock file.
 * Returns the paths that passed, relative to the cache folder.
 */
export async function verifyRecords(cacheDir, { run }) {
  const folder = basename(runtimeOf(cacheDir));
  const printed = await run(pythonOf(cacheDir), ["-I", "-c", CHECK_RECORDS]);
  const { wrong, verified } = JSON.parse(printed);
  if (wrong) {
    throw new InstallError(
      "runtime_altered",
      `${join(runtimeOf(cacheDir), wrong)} is missing or is not the published file`,
    );
  }
  return verified.map((path) => `${folder}/${path}`);
}

const modelFiles = (cacheDir, models) =>
  Object.entries(models).flatMap(([part, model]) =>
    Object.entries(model.files).map(([name, [bytes, digest]]) => ({
      part,
      model,
      name,
      path: join(modelDirOf(cacheDir, model), name),
      want: { bytes, sha256: digest },
    })),
  );

/** The packages, their files, and the stress marks of four known texts. */
async function verifyRunning(cacheDir, { run, lock, models }) {
  await verifyRuntime(pythonOf(cacheDir), { run, lock });
  const verified = await verifyRecords(cacheDir, { run });
  const accents = modelDirOf(cacheDir, models.ruaccent);
  await run(pythonOf(cacheDir), ["-I", STRESS, accents, "--self-test"]);
  return verified;
}

/** Refuses what Voice would refuse. */
function checkLikeVoice(cacheDir, required) {
  const [name] = Object.keys(PRESETS);
  new QwenEngine({ baseDir: cacheDir, required }).check({ name });
}

/**
 * Checks an installation and changes nothing. Rejects with an error at the first
 * part that is missing or is not the pinned one. Needs no graphics card.
 *
 * @param {object} options
 * @param {string} options.cacheDir
 * @param {typeof MODELS} [options.models]
 * @param {typeof REQUIRED_FILES} [options.required]
 * @param {string} [options.lock]
 * @param {(command: string, args: string[]) => Promise<string>} [options.run]
 */
export async function verify({
  cacheDir,
  models = MODELS,
  required = REQUIRED_FILES,
  lock = LOCK,
  run = runProgram,
}) {
  checkCacheDir(cacheDir);
  for (const { path, want } of modelFiles(cacheDir, models)) {
    await verifyFile(path, want);
  }
  await verifyRunning(cacheDir, { run, lock, models });
  checkLikeVoice(cacheDir, required);
}

// --- the receipt --------------------------------------------------------------

/** What an antivirus takes away, and the list of files of each package. */
const ALSO = /\.(?:exe|dll|pyd)$|\.dist-info\/RECORD$/;

/**
 * The files the receipt vouches for: everything Voice requires, and what else is
 * likely to disappear. `verified` are the paths whose hash was right just now.
 */
export function receiptFiles(cacheDir, verified, required = REQUIRED_FILES) {
  const paths = new Set([
    ...required.map(({ path }) => path),
    ...verified.filter((path) => ALSO.test(path)),
  ]);
  return [...paths].sort().map((path) => {
    const { size, mtimeMs } = statSync(join(cacheDir, path));
    return [path, size, Math.trunc(mtimeMs)];
  });
}

async function writeReceipt(cacheDir, verified, required) {
  const files = receiptFiles(cacheDir, verified, required);
  if (!entriesOf(files, required)) {
    const text = "The receipt would not be accepted, so none was written";
    throw new InstallError("receipt_refused", text);
  }
  const receipt = { format: 1, pins: PINS, accepted: ACCEPTED, files };
  const path = receiptOf(cacheDir);
  const part = `${path}.${randomUUID()}.part`;
  try {
    const file = await open(part, "wx");
    try {
      await file.writeFile(JSON.stringify(receipt));
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(part, path);
  } catch (error) {
    await rm(part, { force: true });
    throw error;
  }
}

// --- the installation ---------------------------------------------------------

const download = ({ repo, revision }, name) =>
  fetchBytes(`https://huggingface.co/${repo}/resolve/${revision}/${name}`);

/**
 * Adds what is missing, checks what is there and writes the receipt.
 *
 * @param {object} options As for `verify`, and
 * @param {(terms: string) => Promise<boolean>} options.agree Asks the operator.
 * @param {string} [options.from] A folder that holds model files already.
 * @param {(model: object, name: string) => AsyncIterable<Uint8Array>} [options.fetchFile]
 * @param {(text: string) => void} [options.report]
 */
export async function install({
  cacheDir,
  from,
  models = MODELS,
  required = REQUIRED_FILES,
  lock = LOCK,
  run = runProgram,
  agree,
  fetchFile = download,
  report = () => {},
}) {
  checkCacheDir(cacheDir);
  if (!(await agree(termsOf()))) {
    throw new InstallError(
      "licence_refused",
      "Nothing was installed: the terms were not accepted",
    );
  }
  // Until all of it has passed again, Voice must not speak with it.
  await rm(receiptOf(cacheDir), { force: true });
  for (const file of modelFiles(cacheDir, models)) {
    const { part, model, name, path, want } = file;
    await mkdir(dirname(path), { recursive: true });
    const source = from && join(from, SOURCES[part], name);
    let how = "already there";
    if (existsSync(path)) await verifyFile(path, want);
    else if (source && existsSync(source)) {
      await installFile(path, createReadStream(source), want);
      how = "copied";
    } else {
      await installFile(path, fetchFile(model, name), want);
      how = "downloaded";
    }
    report(`${model.folder}/${name}: ${how}`);
  }
  const folder = runtimeOf(cacheDir);
  const isThere = existsSync(folder);
  if (!isThere) await installRuntime(folder, { run, lock, indexes: INDEXES });
  report(`Python ${PYTHON}: ${isThere ? "already there" : "installed"}`);
  const verified = await verifyRunning(cacheDir, { run, lock, models });
  report(`Files of the packages: ${verified.length} are right`);
  await writeReceipt(cacheDir, verified, required);
  checkLikeVoice(cacheDir, required);
}

/** Takes "yes" from the console. No answer at all is a no. */
async function askAtConsole(terms) {
  console.log(terms);
  const console_ = createInterface({ input: process.stdin });
  process.stdout.write('Type "yes" to agree: ');
  for await (const line of console_) {
    console_.close();
    return line.trim().toLowerCase() === "yes";
  }
  return false;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const usage =
    "Usage: node build/install-qwen-runtime.mjs CACHE_DIR [--from MODELS_DIR] [--verify]";
  try {
    const { positionals, values } = parseArgs({
      options: {
        verify: { type: "boolean", default: false },
        from: { type: "string" },
      },
      allowPositionals: true,
    });
    if (positionals.length !== 1) throw new InstallError("usage", usage);
    const cacheDir = resolve(positionals[0]);
    if (values.verify) await verify({ cacheDir });
    else {
      const from = values.from && resolve(values.from);
      const report = (text) => console.log(text);
      await install({ cacheDir, from, agree: askAtConsole, report });
    }
    console.log(`The natural voices are complete in ${cacheDir}`);
  } catch (error) {
    console.error(error.code ? `${error.code}: ${error.message}` : error);
    process.exitCode = 1;
  }
}
