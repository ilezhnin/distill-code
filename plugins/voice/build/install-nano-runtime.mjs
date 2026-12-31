// Puts KittenTTS 2 Nano, Russian, into the folder where Voice looks for it, or
// checks what is there:
//
//   node build/install-nano-runtime.mjs CACHE_DIR DATA_DIR
//   node build/install-nano-runtime.mjs CACHE_DIR DATA_DIR --verify
//
//   <CACHE_DIR>/models/kitten-tts-2-nano/<file>   the files of MODEL
//   <CACHE_DIR>/runtime-v2/                          Python 3.12 and its packages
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
import { mkdir, mkdtemp, open, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { runtimeSnapshot, receiptPath, verifier } from "../backend/worker.mjs";
import { MODEL, pythonOf, runtimeOptions } from "../backend/tts-nano-adapter.mjs";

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
const runtimeDir = (cacheDir) => join(cacheDir, "runtime-v2");

// --- what the installer needs from outside ------------------------------------

const download = ({ repo, revision, files }, name) =>
  fetchBytes(`https://huggingface.co/${repo}/resolve/${revision}/${name}`, undefined, files[name].bytes);

/** Resume within this attempt only. The caller hashes the entire stream once. */
export async function* fetchBytes(url, signal, total) {
  let received = 0;
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    if (attempt) await delay(500 * attempt, undefined, { signal });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SILENCE_MS);
    let retry = true;
    try {
      const headers = { "User-Agent": "Flock-Voice/0.6.2", "Accept-Encoding": "identity" };
      if (received) headers.Range = `bytes=${received}-`;
      const response = await fetch(url, {
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
        headers,
      });
      if (response.status === 206) {
        const range = response.headers.get("content-range");
        if (!received || range !== `bytes ${received}-${total - 1}/${total}`) {
          retry = false;
          throw new Error("Unexpected byte range");
        }
      } else if (response.status !== 200) {
        retry = [408, 429, 500, 502, 503, 504].includes(response.status);
        throw new Error(`HTTP ${response.status}`);
      }
      // A server without range support may send the whole file again.
      let skip = response.status === 200 ? received : 0;
      for await (const chunk of response.body) {
        timer.refresh();
        const bytes = chunk.subarray(skip);
        skip = Math.max(0, skip - chunk.length);
        if (!bytes.length) continue;
        received += bytes.length;
        yield bytes;
      }
      if (total && received < total) throw new Error("Incomplete download");
      return;
    } catch (error) {
      signal?.throwIfAborted();
      if (!retry || attempt >= 2 || (received && (!total || received >= total))) {
        const reason = controller.signal.aborted ? "no answer" : error.message;
        throw new InstallError("download_failed", `${url}: ${reason}`);
      }
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }
}

/** Runs a program and returns what it printed. */
export function runProgram(command, args, { signal, env, cwd } = {}) {
  signal?.throwIfAborted();
  const { promise, resolve: done, reject } = Promise.withResolvers();
  const child = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true, signal, env, cwd,
  });
  let printed = "";
  let errors = "";
  let failed;
  child.stdout.setEncoding("utf8").on("data", (text) => {
    if (printed.length + text.length > 32 * 1024 * 1024) {
      failed ??= new InstallError("program_failed", "Unexpected program output");
      child.kill();
    } else printed += text;
  });
  child.stderr.setEncoding("utf8").on("data", (text) => {
    errors = (errors + text).slice(-4096);
  });
  // Abort emits error before exit. Keep staging in place until the installer
  // and any subprocesses sharing its pipes have finished with those files.
  child.on("error", (error) => {
    failed ??= new InstallError("program_failed", `${command} cannot be started (${error.code})`);
  });
  child.on("close", (code) => {
    if (signal?.aborted) return reject(signal.reason);
    if (failed) return reject(failed);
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

export async function installFile(path, bytes, want, staging = dirname(path)) {
  const part = join(staging, `${randomUUID()}.part`);
  const file = await open(part, "wx");
  try {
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

const CHECK_RECORDS = String.raw`
import base64, hashlib, json, sys
from concurrent.futures import ThreadPoolExecutor
from importlib.metadata import distributions
from pathlib import Path
def canonical(path):
    # Windows keeps the extended prefix on long resolved wheel paths only.
    # Compare and open all resolved paths in the same namespace.
    resolved = Path(path).resolve()
    if sys.platform != "win32" or resolved.drive.startswith("\\\\?\\"):
        return resolved
    if resolved.drive.startswith("\\\\"):
        return Path("\\\\?\\UNC\\" + str(resolved)[2:])
    return Path("\\\\?\\" + str(resolved))
root = canonical(sys.prefix)
def named(path):
    if not path.is_relative_to(root):
        return "File outside the runtime"
    return path.relative_to(root).as_posix()
def is_right(entry):
    path, size, digest = entry
    if not path.is_relative_to(root) or not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as file:
        found = hashlib.file_digest(file, "sha256").digest()
    return base64.urlsafe_b64encode(found).rstrip(b"=").decode() == digest
entries, records = [], []
for package in sorted(distributions(), key=lambda package: package.metadata["Name"].lower()):
    record = canonical(package.locate_file(f"{Path(package._path).name}/RECORD"))
    if not record.is_relative_to(root) or not record.is_file():
        print(json.dumps({"wrong": named(record)}))
        sys.exit()
    records.append(record)
    for file in package.files:
        if file.hash is not None and file.hash.mode == "sha256":
            entries.append((canonical(file.locate()), file.size, file.hash.value))
with ThreadPoolExecutor(8) as pool:
    wrong = [entry[0] for entry, right in zip(entries, pool.map(is_right, entries)) if not right]
print(json.dumps({"wrong": named(wrong[0]) if wrong else None,
                  "verified": [named(entry[0]) for entry in entries] + [named(path) for path in records]}))
`;

async function verifyRecords(python, run) {
  const result = JSON.parse(await run(python, ["-I", "-B", "-c", CHECK_RECORDS]));
  if (result.wrong || !Array.isArray(result.verified))
    throw new InstallError("runtime_altered",
      (result.wrong ?? "Package metadata") + " is missing or is not the published file");
}

const ASK_VERSIONS = `
import json, sys
from importlib.metadata import distributions, PackageNotFoundError, version
import re
def find(name):
    try:
        return version(name)
    except PackageNotFoundError:
        return None
names = json.loads(sys.argv[1])
normalize = lambda s: re.sub(r"[-_.]+", "-", s.lower())
actual = sorted(normalize(d.metadata["Name"]) for d in distributions())
if actual != sorted(map(normalize, names)):
    sys.exit("Unexpected package inventory")
print(json.dumps({"python": "%d.%d" % sys.version_info[:2], "packages": {n: find(n) for n in names}}))
`;

async function verifyRuntime(python, { run, lock }) {
  if (!existsSync(python)) {
    throw new InstallError("runtime_missing", `${python} is missing`);
  }
  const wanted = readLock(readFileSync(lock, "utf8"));
  const names = JSON.stringify(Object.keys(wanted));
  const found = JSON.parse(
    await run(python, ["-I", "-B", "-c", ASK_VERSIONS, names]),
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
async function installRuntime(folder, { run, lock, indexes = [], check }) {
  // Deep wheel paths must still fit Windows MAX_PATH during verification.
  const staging = await mkdtemp(join(dirname(folder), ".v-"));
  const python = join(staging, "Scripts", "python.exe");
  try {
    await run("uv", [
      ...["venv", "--no-config", "--no-project", "--managed-python", "--relocatable"],
      ...["--python", PYTHON, staging],
    ]);
    await run("uv", [
      ...["pip", "install", "--no-config", "--python", python],
      ...["--link-mode", "copy", "--no-deps", "--require-hashes", "--only-binary", ":all:"],
      ...indexes,
      ...["--requirements", lock],
    ]);
    await verifyRuntime(python, { run, lock });
    await verifyRecords(python, run);
    await check?.(python);
    await rename(staging, folder);
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

export const pinsOf = (lock, model) => createHash("sha256")
  .update(JSON.stringify([PYTHON, readFileSync(lock, "utf8").replaceAll("\r\n", "\n"), model]))
  .digest("hex");

// Reuse requires a valid prior receipt. A new one is issued only after a
// successful build from pinned wheels, never to recover an existing tree.
export async function ensureRuntime(options, { install = false, run, lock, model, indexes, check, validate }) {
  const { engine, dataDir, python } = options;
  const folder = resolve(python, "../..");
  if ((run === runProgram || run.managed) && pinsOf(lock, model) !== options.pins)
    throw new InstallError("stale_pins", "The installer and runtime pins disagree");
  if (!existsSync(folder)) {
    if (!install) throw new InstallError("runtime_missing", "Install the voice first");
    await installRuntime(folder, { run, lock, indexes, check });
    const snapshot = await runtimeSnapshot(options);
    validate?.(snapshot);
    await mkdir(dataDir, { recursive: true });
    const target = receiptPath(dataDir, engine);
    const staging = target + "." + randomUUID() + ".part";
    const file = await open(staging, "wx");
    try {
      try {
        await file.writeFile(JSON.stringify(snapshot));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(staging, target);
    } catch (error) {
      await rm(staging, { force: true });
      throw error;
    }
    return;
  }
  if (!existsSync(python)) throw new InstallError("runtime_missing", "The voice interpreter is missing");
  const verify = verifier(options);
  async function beforeLaunch() {
    try {
      await verify();
    } catch (error) {
      throw new InstallError(error.code, error.message);
    }
  }
  await beforeLaunch();
  await verifyRuntime(python, { run, lock });
  await beforeLaunch();
  await verifyRecords(python, run);
  if (check) {
    await beforeLaunch();
    await check(python);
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
  dataDir,
  model = MODEL,
  lock = LOCK,
  run = runProgram,
}) {
  checkCacheDir(cacheDir);
  checkCacheDir(dataDir);
  for (const [name, want] of Object.entries(model.files)) {
    await verifyFile(join(modelDir(cacheDir), name), want);
  }
  await ensureRuntime(runtimeOptions(cacheDir, dataDir), { run, lock, model });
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
  dataDir,
  model = MODEL,
  lock = LOCK,
  run = runProgram,
  fetchFile = download,
  staging,
  report = () => {},
}) {
  checkCacheDir(cacheDir);
  checkCacheDir(dataDir);
  await mkdir(modelDir(cacheDir), { recursive: true });
  for (const [name, want] of Object.entries(model.files)) {
    const path = join(modelDir(cacheDir), name);
    const isThere = existsSync(path);
    if (isThere) await verifyFile(path, want);
    else await installFile(path, fetchFile(model, name), want, staging);
    report(`${name}: ${isThere ? "already there" : "installed"}`);
  }
  const isThere = existsSync(runtimeDir(cacheDir));
  await ensureRuntime(runtimeOptions(cacheDir, dataDir), { install: true, run, lock, model });
  report(`Python ${PYTHON}: ${isThere ? "already there" : "installed"}`);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const usage =
    "Usage: node build/install-nano-runtime.mjs CACHE_DIR DATA_DIR [--verify]";
  try {
    const { positionals, values } = parseArgs({
      options: { verify: { type: "boolean", default: false } },
      allowPositionals: true,
    });
    if (positionals.length !== 2) throw new InstallError("usage", usage);
    const cacheDir = resolve(positionals[0]);
    const dataDir = resolve(positionals[1]);
    if (values.verify) await verify({ dataDir, cacheDir });
    else await install({ dataDir, cacheDir, report: (text) => console.log(text) });
    console.log(`KittenTTS 2 Nano is complete in ${cacheDir}`);
  } catch (error) {
    console.error(error.code ? `${error.code}: ${error.message}` : error);
    process.exitCode = 1;
  }
}
