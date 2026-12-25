// Puts KittenTTS 2 Nano, Russian, into the folder where Voice looks for it, or
// checks what is there:
//
//   node build/install-nano-runtime.mjs CACHE_DIR
//   node build/install-nano-runtime.mjs CACHE_DIR --verify
//
//   <CACHE_DIR>/models/kitten-tts-2-nano/<file>   the files of MODEL
//   <CACHE_DIR>/runtime/                          Python 3.12 and its packages
//
// Every model file has to be the pinned one, byte for byte, and pip takes only
// packages with a hash in nano-requirements.lock.txt. A part gets its final name
// after it has passed. One that is there and is wrong is reported and left: the
// operator decides whether it may go.
//
// Needs uv (https://docs.astral.sh/uv/). It brings Python when there is none.

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { MODEL, pythonOf } from "../backend/tts-nano-adapter.mjs";

export const PYTHON = "3.12";
const LOCK = fileURLToPath(
  new URL("./nano-requirements.lock.txt", import.meta.url),
);
/** A download that sends nothing for this long is given up. */
const SILENCE_MS = 60_000;

/** Its message is for the person at the console and names paths. */
export class InstallError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "InstallError";
    this.code = code;
  }
}

const modelDir = (cacheDir) => join(cacheDir, "models", "kitten-tts-2-nano");
const runtimeDir = (cacheDir) => join(cacheDir, "runtime");

// --- what the installer needs from outside ------------------------------------

const download = ({ repo, revision }, name) =>
  fetchBytes(`https://huggingface.co/${repo}/resolve/${revision}/${name}`);

/** The bytes of one published file. */
export async function* fetchBytes(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SILENCE_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    for await (const bytes of response.body) {
      timer.refresh();
      yield bytes;
    }
  } catch (error) {
    const reason = controller.signal.aborted ? "no answer" : error.message;
    throw new InstallError("download_failed", `${url}: ${reason}`);
  } finally {
    clearTimeout(timer);
    controller.abort(); // Ends a download that was not read to the end.
  }
}

/** Runs a program and returns what it printed. */
export function runProgram(command, args) {
  const { promise, resolve: done, reject } = Promise.withResolvers();
  const child = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  let printed = "";
  let errors = "";
  child.stdout.setEncoding("utf8").on("data", (text) => {
    printed += text;
  });
  child.stderr.setEncoding("utf8").on("data", (text) => {
    errors += text;
  });
  child.on("error", (error) =>
    reject(
      new InstallError(
        "program_failed",
        `${command} cannot be started (${error.code})`,
      ),
    ),
  );
  child.on("close", (code) => {
    if (code === 0) return done(printed);
    const text = `${command} ended with code ${code}\n${errors.trim()}`;
    reject(new InstallError("program_failed", text));
  });
  return promise;
}

// --- the model ----------------------------------------------------------------

/** Passes the bytes on and refuses anything but the pinned file. */
async function* pinned(bytes, name, want) {
  const hash = createHash("sha256");
  let size = 0;
  for await (const piece of bytes) {
    size += piece.length;
    if (size > want.bytes) break;
    hash.update(piece);
    yield piece;
  }
  const digest = hash.digest("hex");
  if (size !== want.bytes) {
    const relation = size > want.bytes ? "more" : "fewer";
    throw new InstallError(
      "hash_mismatch",
      `${name} has ${relation} than the ${want.bytes} bytes that were published`,
    );
  }
  if (digest !== want.sha256) {
    throw new InstallError(
      "hash_mismatch",
      `${name} has the SHA-256 ${digest}, the published file has ${want.sha256}`,
    );
  }
}

export async function verifyFile(path, want) {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new InstallError("model_missing", `${path} is missing`);
  }
  for await (const _ of pinned(createReadStream(path), path, want));
}

export async function installFile(path, bytes, want) {
  const part = `${path}.${randomUUID()}.part`;
  try {
    const file = await open(part, "wx");
    try {
      for await (const piece of pinned(bytes, path, want)) {
        await file.writeFile(piece);
      }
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

// --- the runtime --------------------------------------------------------------

/** Name and version of every package in the lock file. */
export function readLock(text) {
  const pins = [...text.matchAll(/^([a-z0-9._-]+)==(\S+)/gim)];
  if (pins.length === 0) {
    throw new InstallError("lock_damaged", "The lock file names no package");
  }
  return Object.fromEntries(pins.map(([, name, version]) => [name, version]));
}

const ASK_VERSIONS = `
import json, sys
from importlib.metadata import PackageNotFoundError, version
def find(name):
    try:
        return version(name)
    except PackageNotFoundError:
        return None
names = json.loads(sys.argv[1])
print(json.dumps({"python": "%d.%d" % sys.version_info[:2], "packages": {n: find(n) for n in names}}))
`;

export async function verifyRuntime(python, { run, lock }) {
  if (!existsSync(python)) {
    throw new InstallError("runtime_missing", `${python} is missing`);
  }
  const wanted = readLock(readFileSync(lock, "utf8"));
  const names = JSON.stringify(Object.keys(wanted));
  const found = JSON.parse(
    await run(python, ["-I", "-c", ASK_VERSIONS, names]),
  );
  if (found.python !== PYTHON) {
    throw new InstallError(
      "runtime_altered",
      `${python} is Python ${found.python}, not ${PYTHON}`,
    );
  }
  for (const [name, version] of Object.entries(wanted)) {
    if (found.packages[name] !== version) {
      throw new InstallError(
        "runtime_altered",
        `${python} has ${name} ${found.packages[name] ?? "not at all"}, not ${version}`,
      );
    }
  }
}

/**
 * Builds it under another name, so that half a runtime is never found.
 * `indexes` are options of uv that say where packages come from.
 */
export async function installRuntime(folder, { run, lock, indexes = [] }) {
  const staging = `${folder}-${randomUUID()}.part`;
  const python = join(staging, "Scripts", "python.exe");
  try {
    await run("uv", [
      ...["venv", "--no-config", "--relocatable"],
      ...["--python", PYTHON, staging],
    ]);
    await run("uv", [
      ...["pip", "install", "--no-config", "--python", python],
      ...["--no-deps", "--require-hashes", "--only-binary", ":all:"],
      ...indexes,
      ...["--requirements", lock],
    ]);
    await verifyRuntime(python, { run, lock });
    await rename(staging, folder);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

// --- both ---------------------------------------------------------------------

export function checkCacheDir(cacheDir) {
  if (typeof cacheDir !== "string" || !isAbsolute(cacheDir)) {
    throw new InstallError(
      "invalid_folder",
      "The folder must be an absolute path",
    );
  }
}

/**
 * Checks an installation and changes nothing. Rejects with an `InstallError` at
 * the first part that is missing or is not the pinned one.
 *
 * @param {object} options
 * @param {string} options.cacheDir
 * @param {typeof MODEL} [options.model]
 * @param {string} [options.lock]
 * @param {(command: string, args: string[]) => Promise<string>} [options.run]
 */
export async function verify({
  cacheDir,
  model = MODEL,
  lock = LOCK,
  run = runProgram,
}) {
  checkCacheDir(cacheDir);
  for (const [name, want] of Object.entries(model.files)) {
    await verifyFile(join(modelDir(cacheDir), name), want);
  }
  await verifyRuntime(pythonOf(cacheDir), { run, lock });
}

/**
 * Adds what is missing and checks what is there.
 *
 * @param {object} options As for `verify`, and
 * @param {(model: typeof MODEL, name: string) => AsyncIterable<Uint8Array>} [options.fetchFile]
 * @param {(text: string) => void} [options.report]
 */
export async function install({
  cacheDir,
  model = MODEL,
  lock = LOCK,
  run = runProgram,
  fetchFile = download,
  report = () => {},
}) {
  checkCacheDir(cacheDir);
  await mkdir(modelDir(cacheDir), { recursive: true });
  for (const [name, want] of Object.entries(model.files)) {
    const path = join(modelDir(cacheDir), name);
    const isThere = existsSync(path);
    if (isThere) await verifyFile(path, want);
    else await installFile(path, fetchFile(model, name), want);
    report(`${name}: ${isThere ? "already there" : "installed"}`);
  }
  const isThere = existsSync(runtimeDir(cacheDir));
  if (isThere) await verifyRuntime(pythonOf(cacheDir), { run, lock });
  else await installRuntime(runtimeDir(cacheDir), { run, lock });
  report(`Python ${PYTHON}: ${isThere ? "already there" : "installed"}`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const usage =
    "Usage: node build/install-nano-runtime.mjs CACHE_DIR [--verify]";
  try {
    const { positionals, values } = parseArgs({
      options: { verify: { type: "boolean", default: false } },
      allowPositionals: true,
    });
    if (positionals.length !== 1) throw new InstallError("usage", usage);
    const cacheDir = resolve(positionals[0]);
    if (values.verify) await verify({ cacheDir });
    else await install({ cacheDir, report: (text) => console.log(text) });
    console.log(`KittenTTS 2 Nano is complete in ${cacheDir}`);
  } catch (error) {
    console.error(error.code ? `${error.code}: ${error.message}` : error);
    process.exitCode = 1;
  }
}
