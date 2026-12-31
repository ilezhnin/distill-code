// KittenTTS 2 Nano, Russian, on the CPU. A Python process holds the model and
// speaks one sentence per request. Nothing is downloaded and nothing stands in
// for a missing part: whatever is absent or altered is an error.
//
//   <baseDir>/runtime-v2/Scripts/python.exe        Python 3.12 with kittenml 0.9.9
//   <baseDir>/models/kitten-tts-2-nano/<file>   the files of MODEL

import { statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { VoiceError } from "./errors.mjs";
import { verifier, Worker } from "./worker.mjs";

/** The publisher's files at one revision. The worker checks each before use. */
export const MODEL = Object.freeze({
  repo: "KittenML/kitten-tts-2-nano",
  revision: "0843ae614780b04e4260c91b601e374c4b81250d",
  files: {
    "kitten_tts_2_nano_ru.onnx": {
      bytes: 17364795,
      sha256:
        "b65aebabab795be6b1ee59ac351136ae880075807760b3eebc15ce6ce99c48cf",
    },
    "voices_ru.npz": {
      bytes: 2089956,
      sha256:
        "833bb1d28a719c0ce4fd969bf1377ea03099fa1e6714949e0df5b0fd5c1bebe7",
    },
    "config.json": {
      bytes: 21108,
      sha256:
        "165db76ea801f743b41ab922bdb50d0fcd40ea2b03db1dd0c9c3ce240cf73db7",
    },
    "vocab.json": {
      bytes: 1313,
      sha256:
        "f96ba7baac25095152c28d9d23bca33685cd7411aad802f9fb1c9a3d2b06d046",
    },
  },
});

/** A sentence takes about a second. After this the process is taken for hung. */
const PATIENCE_MS = 60_000;

const isFile = (path) =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

export const pythonOf = (baseDir) =>
  join(baseDir, "runtime-v2", "Scripts", "python.exe");

export const PINS = "c075b45713be41401ddf22d7d870f2e81ea1d04128fdf8bee1b62a49a4ccb3df";
export const runtimeOptions = (baseDir, dataDir) => ({
  engine: "nano", python: pythonOf(baseDir), dataDir, pins: PINS, accepted: {},
});

export class NanoEngine {
  #baseDir;
  #epoch = 0;

  get python() {
    return pythonOf(this.#baseDir);
  }
  #startWorker;
  #patience;
  /** The process, once it has loaded the model. */
  #ready = null;
  #worker = null;

  /**
   * @param {object} options
   * @param {string} options.dataDir
   * @param {string} options.baseDir
   * @param {(options: { name: string, command: string, args: string[] }) => Worker} [options.startWorker]
   *   Tests pass a stand-in.
   */
  constructor({
    baseDir,
    dataDir,
    verify,
    startWorker = (options) => new Worker(options),
    patience = PATIENCE_MS,
  }) {
    this.#baseDir = baseDir;
    this.verify = verify ?? verifier(runtimeOptions(baseDir, dataDir));
    this.#startWorker = startWorker;
    this.#patience = patience;
  }

  get #modelDir() {
    return join(this.#baseDir, "models", "kitten-tts-2-nano");
  }

  /** Throws when a part is absent. Its content is checked when it is loaded. */
  check() {
    const python = pythonOf(this.#baseDir);
    if (!isFile(python)) {
      throw new VoiceError(
        "runtime_missing",
        `The speech runtime is not installed. Open Voice settings to prepare Compact. ${python}`,
      );
    }
    for (const name of Object.keys(MODEL.files)) {
      const path = join(this.#modelDir, name);
      if (!isFile(path)) {
        throw new VoiceError(
          "model_missing",
          `The speech model is not installed. Open Voice settings to prepare Compact. ${path}`,
        );
      }
    }
  }

  /** @type {import("../src/playback/playback.mjs").Engine["synthesize"]} */
  async *synthesize({ text, voice: { name, speed } }, { signal }) {
    this.check();
    const worker = await this.#load();
    if (signal.aborted) return;
    const answer = this.#ask(worker, { op: "speak", text, voice: name, speed });
    const { promise: aborted, resolve: abort } = Promise.withResolvers();
    signal.addEventListener("abort", () => abort(null), { once: true });
    // The worker finishes a sentence nobody wants any more. It is short, and
    // starting the process again would take longer.
    answer.catch(() => {});
    const result = await Promise.race([answer, aborted]);
    if (result) yield { pcm: result.payload, rate: result.header.rate };
  }

  /** Ends the process. A later sentence would start a new one. */
  async close() {
    this.#epoch++;
    const worker = this.#worker;
    this.#worker = null;
    this.#ready = null;
    await worker?.kill();
  }

  async #load() {
    if (this.#ready && !this.#worker.ended) return this.#ready;
    const epoch = this.#epoch;
    await this.verify();
    if (epoch !== this.#epoch) throw new VoiceError("cancelled", "Speech was stopped");
    if (this.#ready && !this.#worker.ended) return this.#ready;
    const worker = this.#startWorker({
      name: "The speech engine",
      command: this.python,
      args: [
        "-I", "-B",
        fileURLToPath(new URL("./tts_nano_worker.py", import.meta.url)),
        this.#modelDir,
        JSON.stringify(MODEL.files),
      ],
    });
    this.#worker = worker;
    this.#ready = this.#ask(worker, { op: "load" }).then(
      () => worker,
      (error) => {
        // The next sentence tries again: the operator may have repaired it.
        if (this.#worker === worker) this.#ready = null;
        void worker.kill();
        throw error;
      },
    );
    this.#ready.catch(() => {});
    return this.#ready;
  }

  async #ask(worker, header) {
    const { promise: late, reject } = Promise.withResolvers();
    const timer = setTimeout(() => {
      reject(new VoiceError("engine_hung", "The speech engine did not answer"));
      void worker.kill();
    }, this.#patience);
    try {
      return await Promise.race([worker.request(header), late]);
    } finally {
      clearTimeout(timer);
    }
  }
}
