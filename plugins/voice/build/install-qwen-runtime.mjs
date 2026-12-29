// Puts the natural voices of Qwen3-TTS into the folder where Voice looks for
// them, or checks what is there:
//
//   node build/install-qwen-runtime.mjs CACHE_DIR DATA_DIR [--from MODELS_DIR]
//   node build/install-qwen-runtime.mjs CACHE_DIR DATA_DIR --verify
//
//   <CACHE_DIR>/models/qwen/tts/        the speech model, 4.5 GB
//   <CACHE_DIR>/models/qwen/ruaccent/   what sets the stress marks, 0.4 GB
//   <CACHE_DIR>/qwen-runtime-v2/        Python 3.12, torch for CUDA 13.2, about 4 GB
//   <DATA_DIR>/qwen-receipt.json       written last: all of it has passed
//
// It shows the terms of the recordings and of the model and asks before it does
// anything. `--from` takes model files from `qwen/` and `ruaccent/` of a folder,
// through the same hash check, and downloads only what is missing there.
// `--verify` changes nothing. Missing or stale receipts require a clean installation.
//
// The pins and the shape are those of install-nano-runtime.mjs: a part gets its
// final name after it has passed, and one that is wrong is reported and left.
// Voice speaks only with a receipt, so an installation that was broken off never
// counts as one.

import { createReadStream, existsSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  entriesOf,
  MODELS,
  modelDirOf,
  PRESETS,
  QwenEngine,
  REQUIRED_FILES,
  runtimeOptions,
  runtimeOf,
} from "../backend/tts-qwen-adapter.mjs";
import {
  checkCacheDir,
  fetchBytes,
  InstallError,
  installFile,
  ensureRuntime,
  pinsOf as fingerprint,
  PYTHON,
  runProgram,
  verifyFile,
} from "./install-nano-runtime.mjs";

const pathTo = (name) => fileURLToPath(new URL(name, import.meta.url));
const LOCK = pathTo("./qwen-requirements.lock.txt");
const NOTICE = pathTo("../backend/presets/NOTICE.md");
const LICENCE = pathTo("../backend/presets/LICENSE.md");
const STRESS = pathTo("../backend/tts_qwen_stress.py");
/** torch for CUDA is on its own index. See install-silero-runtime.mjs. */
const INDEXES = [
  ...["--index-url", "https://pypi.org/simple"],
  ...["--extra-index-url", "https://download.pytorch.org/whl/cu132"],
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

export const pinsOf = (lock = LOCK, models = MODELS) => fingerprint(lock, models);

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

async function checkRuntime(cacheDir, dataDir, { run, lock, models, required, install }) {
  const accents = modelDirOf(cacheDir, models.ruaccent);
  await ensureRuntime(runtimeOptions(cacheDir, dataDir), {
    run, lock, model: models, indexes: INDEXES, install,
    check: (python) => run(python, ["-I", "-B", STRESS, accents, "--self-test"]),
    validate({ files }) {
      if (!entriesOf(files, required))
        throw new InstallError("receipt_refused", "Required voice files are missing");
    },
  });
  const [name] = Object.keys(PRESETS);
  new QwenEngine({ baseDir: cacheDir, dataDir, required }).check({ name });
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
  dataDir,
  models = MODELS,
  required = REQUIRED_FILES,
  lock = LOCK,
  run = runProgram,
}) {
  checkCacheDir(cacheDir);
  checkCacheDir(dataDir);
  for (const { path, want } of modelFiles(cacheDir, models)) {
    await verifyFile(path, want);
  }
  await checkRuntime(cacheDir, dataDir, { run, lock, models, required });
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
  dataDir,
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
  checkCacheDir(dataDir);
  if (!(await agree(termsOf()))) {
    throw new InstallError(
      "licence_refused",
      "Nothing was installed: the terms were not accepted",
    );
  }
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
  await checkRuntime(cacheDir, dataDir, { run, lock, models, required, install: true });
  report(`Python ${PYTHON}: ${isThere ? "already there" : "installed"}`);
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
    "Usage: node build/install-qwen-runtime.mjs CACHE_DIR DATA_DIR [--from MODELS_DIR] [--verify]";
  try {
    const { positionals, values } = parseArgs({
      options: {
        verify: { type: "boolean", default: false },
        from: { type: "string" },
      },
      allowPositionals: true,
    });
    if (positionals.length !== 2) throw new InstallError("usage", usage);
    const cacheDir = resolve(positionals[0]);
    const dataDir = resolve(positionals[1]);
    if (values.verify) await verify({ dataDir, cacheDir });
    else {
      const from = values.from && resolve(values.from);
      const report = (text) => console.log(text);
      await install({ dataDir, cacheDir, from, agree: askAtConsole, report });
    }
    console.log(`The natural voices are complete in ${cacheDir}`);
  } catch (error) {
    console.error(error.code ? `${error.code}: ${error.message}` : error);
    process.exitCode = 1;
  }
}
