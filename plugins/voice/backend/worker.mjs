// A helper process that stays up and answers requests. In both directions a
// message is one line of JSON and then as many raw bytes as its `bytes` says.
// It ends when its stdin closes, so it cannot outlive this process.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { VoiceError } from "./errors.mjs";

const damaged = () => new VoiceError("runtime_damaged",
  "Voice files changed or have no valid receipt. Open Voice settings to prepare them.");

export const receiptPath = (dataDir, engine) => join(dataDir, engine + "-receipt.json");

async function ordinary(path, directory = false) {
  const stat = await lstat(path);
  if (stat.isSymbolicLink() ||
      !(directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1)) throw damaged();
  return stat;
}

// Enumerate from the selected roots. Never open a file named by a receipt.
async function inventory(root, prefix) {
  const files = [];
  const seen = new Set();
  async function collect(folder, relative) {
    await ordinary(folder, true);
    for (const name of await readdir(folder)) {
      if (/[\\/:]|[. ]$/.test(name)) throw damaged();
      const path = join(folder, name);
      const key = relative + "/" + name;
      // Isolated venv with include-system-site-packages=false never imports these.
      if (key.toLowerCase() === "base/lib/site-packages") continue;
      if (relative === "base" && !/^(?:DLLs|Lib|.*\.(?:exe|dll|pyd|zip|_pth))$/i.test(name))
        continue;
      const folded = key.toLowerCase();
      if (seen.has(folded)) throw damaged();
      seen.add(folded);
      const stat = await lstat(path);
      if (stat.isDirectory() && !stat.isSymbolicLink()) await collect(path, key);
      else if (stat.isFile() && stat.nlink === 1) files.push([key, stat.size, path]);
      else throw damaged();
    }
  }
  await collect(root, prefix);
  files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  let next = 0;
  async function hashNext() {
    while (next < files.length) {
      const record = files[next++];
      const hash = createHash("sha256");
      if (record[1] <= 64 * 1024) hash.update(await readFile(record[2]));
      else for await (const chunk of createReadStream(record[2])) hash.update(chunk);
      record[2] = hash.digest("hex");
    }
  }
  await Promise.all(Array.from({ length: 6 }, hashNext));
  return files;
}

/** The installer calls this only for a newly built and checked environment. */
export async function runtimeSnapshot({ engine, python, pins, accepted, models = [] }, previous) {
  const root = dirname(dirname(python));
  await ordinary(root, true);
  const config = join(root, "pyvenv.cfg");
  await ordinary(config);
  const cfg = await readFile(config, "utf8");
  const home = /^home\s*=\s*(.+)$/m.exec(cfg)?.[1].trim();
  if (!home || !isAbsolute(home) || !/^include-system-site-packages = false$/mi.test(cfg))
    throw damaged();
  if (previous && previous.home !== home) throw damaged();
  const bootstrap = await realpath(home);
  if (previous && previous.bootstrap !== bootstrap) throw damaged();
  const base = await inventory(bootstrap, "base");
  for (const name of ["python.exe", "python312.dll"])
    if (!base.some(([path]) => path === "base/" + name)) throw damaged();
  const files = await inventory(root, basename(root));
  if (!files.some(([path]) => path === basename(root) + "/Scripts/python.exe")) throw damaged();
  for (const { folder, prefix } of models) files.push(...await inventory(folder, prefix));
  files.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return { format: 2, engine, python: "3.12", pins, accepted, home, bootstrap, base, files };
}

/** Share only an unfinished pass within one engine lifetime. */
export function verifier(options) {
  let pending;
  async function verify() {
    try {
      const { dataDir, engine, python, pins, accepted } = options;
      if (!isAbsolute(dataDir) || !isAbsolute(python)) throw damaged();
      const path = receiptPath(dataDir, engine);
      await ordinary(path);
      const receipt = JSON.parse(await readFile(path, "utf8"));
      if (receipt.format !== 2 || receipt.engine !== engine || receipt.pins !== pins ||
          !isDeepStrictEqual(receipt.accepted, accepted)) throw damaged();
      const actual = await runtimeSnapshot(options, receipt);
      if (!isDeepStrictEqual(receipt, actual)) throw damaged();
    } catch {
      throw damaged();
    }
  }
  return () => pending ??= verify().finally(() => { pending = undefined; });
}

// Keep Python libraries' writable homes out of the package, interpreter and
// operator profile. The host supplies a clean environment to the backend.
export function voiceEnvironment(root) {
  const env = {};
  for (const name of ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"]) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const windows = env.SystemRoot ?? env.WINDIR;
  if (windows) env.PATH = join(windows, "System32") + ";" + windows;
  for (const name of ["TEMP", "TMP", "TMPDIR", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA"])
    env[name] = root;
  for (const name of ["XDG_CACHE_HOME", "TORCH_HOME", "HF_HOME", "NUMBA_CACHE_DIR",
    "CUDA_CACHE_PATH", "MPLCONFIGDIR", "GRADIO_TEMP_DIR", "UV_CACHE_DIR",
    "UV_PYTHON_INSTALL_DIR", "UV_PYTHON_BIN_DIR", "UV_TOOL_DIR"])
    env[name] = join(root, name.toLowerCase());
  return { ...env, PYTHONDONTWRITEBYTECODE: "1", UV_NO_CONFIG: "1" };
}

export class Worker {
  #child;
  #name;
  #waiting = new Map();
  #last = 0;
  #buffer = Buffer.alloc(0);
  /** The header whose bytes are still arriving. */
  #header = null;
  #ended = false;
  /** Resolves when the process is gone. */
  exited;

  /**
   * @param {object} options
   * @param {string} options.name How messages for the operator call it.
   * @param {string} options.command
   * @param {string[]} options.args
   */
  constructor({ name, command, args }) {
    this.#name = name;
    // Isolated Python ignores PYTHONDONTWRITEBYTECODE. Legacy callers only
    // pass -I, so enforce the bytecode policy at the process boundary too.
    const flags = args[0] === "-I" && !args.includes("-B") ? ["-B", ...args] : args;
    const root = dirname(dirname(dirname(command)));
    const managed = isAbsolute(command) && /[\\/]runtime-v2[\\/]|-runtime-v2[\\/]/i.test(command);
    this.#child = spawn(command, flags, {
      ...(managed && { cwd: root, env: voiceEnvironment(root) }),
      // What a library prints may quote a reply, so nobody reads its stderr.
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    const { promise, resolve } = Promise.withResolvers();
    this.exited = promise;
    const gone = (reason) => {
      this.#ended = true;
      for (const { reject } of this.#waiting.values()) {
        reject(new VoiceError("worker_ended", `${name} ${reason}`));
      }
      this.#waiting.clear();
      resolve();
    };
    this.#child.on("error", () => gone("could not be started"));
    this.#child.on("exit", (code) => gone(`ended (exit code ${code})`));
    // The end of the process says more than a broken pipe does.
    this.#child.stdin.on("error", () => {});
    this.#child.stdout.on("data", (bytes) => this.#read(bytes));
  }

  get ended() {
    return this.#ended;
  }

  /** Rejects with a `VoiceError`, also when the process ends before it answers. */
  request(header, payload = Buffer.alloc(0)) {
    if (this.#ended) {
      return Promise.reject(
        new VoiceError("worker_ended", `${this.#name} is not running`),
      );
    }
    this.#last += 1;
    const id = this.#last;
    const { promise, resolve, reject } = Promise.withResolvers();
    this.#waiting.set(id, { resolve, reject });
    const line = JSON.stringify({ ...header, id, bytes: payload.length });
    this.#child.stdin.write(`${line}\n`);
    if (payload.length > 0) this.#child.stdin.write(payload);
    return promise;
  }

  /** Ends the process at once. */
  kill() {
    this.#child.kill();
    return this.exited;
  }

  /** Lets the process end by itself, but not for longer than `grace` ms. */
  async close(grace = 300) {
    if (!this.#ended) this.#child.stdin.end();
    const timer = setTimeout(() => this.#child.kill(), grace);
    await this.exited;
    clearTimeout(timer);
  }

  #read(bytes) {
    this.#buffer = Buffer.concat([this.#buffer, bytes]);
    for (;;) {
      if (!this.#header) {
        const end = this.#buffer.indexOf(10);
        if (end < 0) return;
        try {
          this.#header = JSON.parse(this.#buffer.toString("utf8", 0, end));
        } catch {
          this.#child.kill(); // Nothing after this can be trusted.
          return;
        }
        this.#buffer = this.#buffer.subarray(end + 1);
      }
      const { id, bytes: size = 0, error, message } = this.#header;
      if (this.#buffer.length < size) return;
      const payload = Buffer.from(this.#buffer.subarray(0, size));
      this.#buffer = this.#buffer.subarray(size);
      const header = this.#header;
      this.#header = null;
      const waiting = this.#waiting.get(id);
      this.#waiting.delete(id);
      if (error) waiting?.reject(new VoiceError(error, message));
      else waiting?.resolve({ header, payload });
    }
  }
}
