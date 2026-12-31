// Puts the Russian voices of Silero into the folder where Voice looks for them,
// or checks what is there:
//
//   node build/install-silero-runtime.mjs CACHE_DIR DATA_DIR
//   node build/install-silero-runtime.mjs CACHE_DIR DATA_DIR --personal
//   node build/install-silero-runtime.mjs CACHE_DIR DATA_DIR --verify [--personal]
//
//   <CACHE_DIR>/models/silero/<file>   the files of MODELS
//   <CACHE_DIR>/silero-runtime-v2/        Python 3.12, torch for the CPU, silero-stress
//
// Without a flag it installs the voices under the MIT licence. `--personal` adds
// Xenia, Kseniya, Baya, Aidar and Eugene, whose licence allows personal,
// non-commercial use only: it shows the licence and asks before the download.
// `--verify` changes nothing. It checks a personal file that is there, and with
// `--personal` it demands one.
//
// The pins and the shape are those of install-nano-runtime.mjs: a part gets its
// final name after it has passed, and one that is wrong is reported and left.
// The runtime and the models of KittenTTS are not touched.

import { createReadStream, existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  MODELS,
  modelPathOf,
  runtimeOptions,
  runtimeOf,
} from "../backend/tts-silero-adapter.mjs";
import {
  checkCacheDir,
  fetchBytes,
  InstallError,
  installFile,
  ensureRuntime,
  PYTHON,
  runProgram,
  verifyFile,
} from "./install-nano-runtime.mjs";

const LOCK = fileURLToPath(
  new URL("./silero-requirements.lock.txt", import.meta.url),
);
export const bundledModel = (signal) =>
  createReadStream(new URL(MODELS.open.file, import.meta.url), { signal });
/**
 * torch for the CPU is on its own index. uv may look into both, because a
 * package with another hash than the one in the lock is refused.
 */
const INDEXES = [
  ...["--index-url", "https://pypi.org/simple"],
  ...["--extra-index-url", "https://download.pytorch.org/whl/cpu"],
  ...["--index-strategy", "unsafe-best-match"],
];

/** What the operator agrees to before a personal voice is downloaded. */
export const termsOf = ({ voices, licence, licenceUrl }) =>
  [
    `The voices ${voices.join(", ")} are under ${licence}:`,
    "for personal, non-commercial use only.",
    `Licence: ${licenceUrl}`,
    "Agreeing to the download does not permit commercial use.",
  ].join("\n");

/**
 * Checks an installation and changes nothing. Rejects with an `InstallError` at
 * the first part that is missing or is not the pinned one.
 *
 * @param {object} options
 * @param {string} options.cacheDir
 * @param {boolean} [options.personal] Whether the personal voices must be there.
 * @param {typeof MODELS} [options.models]
 * @param {string} [options.lock]
 * @param {(command: string, args: string[]) => Promise<string>} [options.run]
 */
export async function verify({
  cacheDir,
  dataDir,
  personal = false,
  models = MODELS,
  lock = LOCK,
  run = runProgram,
}) {
  checkCacheDir(cacheDir);
  checkCacheDir(dataDir);
  const checked = [models.open];
  if (personal || existsSync(modelPathOf(cacheDir, models.personal))) {
    checked.push(models.personal);
  }
  for (const model of checked) {
    await verifyFile(modelPathOf(cacheDir, model), model);
  }
  await ensureRuntime(runtimeOptions(cacheDir, dataDir), { run, lock, model: models });
  return checked.flatMap(({ voices }) => voices);
}

/**
 * Adds what is missing and checks what is there.
 *
 * @param {object} options As for `verify`, and
 * @param {(terms: string) => Promise<boolean>} options.agree Asks the operator.
 *   Called only when a personal voice has to be downloaded.
 * @param {(url: string) => AsyncIterable<Uint8Array>} [options.fetchFile]
 * @param {(text: string) => void} [options.report]
 */
export async function install({
  cacheDir,
  dataDir,
  personal = false,
  models = MODELS,
  lock = LOCK,
  run = runProgram,
  agree,
  fetchFile = (url) => url === MODELS.open.url ? bundledModel() : fetchBytes(url, undefined, MODELS.personal.bytes),
  staging,
  report = () => {},
}) {
  checkCacheDir(cacheDir);
  checkCacheDir(dataDir);
  const missing = !existsSync(modelPathOf(cacheDir, models.personal));
  if (personal && missing && !(await agree(termsOf(models.personal)))) {
    throw new InstallError(
      "licence_refused",
      "Nothing was installed: the licence of the personal voices was not accepted",
    );
  }
  for (const model of personal
    ? [models.open, models.personal]
    : [models.open]) {
    const path = modelPathOf(cacheDir, model);
    await mkdir(dirname(path), { recursive: true });
    const isThere = existsSync(path);
    if (isThere) await verifyFile(path, model);
    else await installFile(path, fetchFile(model.url), model, staging);
    report(`${model.file}: ${isThere ? "already there" : "installed"}`);
  }
  const isThere = existsSync(runtimeOf(cacheDir));
  await ensureRuntime(runtimeOptions(cacheDir, dataDir), {
    install: true, run, lock, model: models, indexes: INDEXES,
  });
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
    "Usage: node build/install-silero-runtime.mjs CACHE_DIR DATA_DIR [--personal] [--verify]";
  try {
    const flag = { type: "boolean", default: false };
    const { positionals, values } = parseArgs({
      options: { verify: flag, personal: flag },
      allowPositionals: true,
    });
    if (positionals.length !== 2) throw new InstallError("usage", usage);
    const cacheDir = resolve(positionals[0]);
    const dataDir = resolve(positionals[1]);
    const { personal } = values;
    if (!values.verify) {
      const report = (text) => console.log(text);
      await install({ dataDir, cacheDir, personal, agree: askAtConsole, report });
    }
    const voices = await verify({ dataDir, cacheDir, personal });
    console.log(`Silero is complete in ${cacheDir}: ${voices.join(", ")}`);
  } catch (error) {
    console.error(error.code ? `${error.code}: ${error.message}` : error);
    process.exitCode = 1;
  }
}
