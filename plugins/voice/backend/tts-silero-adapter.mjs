// Silero, Russian, on the CPU. A Python process holds one model and speaks one
// sentence per request. Nothing is downloaded and nothing stands in for a
// missing part: whatever is absent or altered is an error.
//
//   <baseDir>/silero-runtime-v2/Scripts/python.exe   Python 3.12 with torch for the CPU
//   <baseDir>/models/silero/<file>                the files of MODELS
//
// The voice decides which file is loaded. The runtime of KittenTTS lies beside
// this one and has nothing to do with it.

import { statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { respell } from "../src/speakable/respell.mjs";
import { VoiceError } from "./errors.mjs";
import { verifier, Worker } from "./worker.mjs";

const ADDRESS = "https://models.silero.ai/models/tts/ru";
const LICENCES =
  "https://github.com/snakers4/silero-models/blob/e382298387332f2bf461fe6eadfde99104611b0c";

/**
 * The publisher's files. One can be replaced behind its address, so the hash is
 * the pin. A model without stress of its own needs the accentor.
 */
export const MODELS = Object.freeze({
  open: {
    file: "v5_cis_base_nostress.pt",
    url: `${ADDRESS}/v5_cis_base_nostress.pt`,
    bytes: 91685438,
    sha256: "0405777e332906f0644e08a680f7cfdc2137ea864090079c1fdd30a43c1b8761",
    licence: "MIT",
    licenceUrl: `${LICENCES}/LICENSE_CIS`,
    accentor: true,
    voices: ["ru_ekaterina", "ru_vika", "ru_dmitriy"],
  },
  /** Installed only on request. Personal, non-commercial use. */
  personal: {
    file: "v5_6_ru.pt",
    url: `${ADDRESS}/v5_6_ru.pt`,
    bytes: 147664410,
    sha256: "04cc9b1d08ce38bcaa9d02c488d80d3e6806d17f7eaa7c95982f36a3cbf50b2e",
    licence: "CC BY-NC-SA 4.0",
    licenceUrl: `${LICENCES}/LICENSE`,
    accentor: false,
    voices: ["xenia", "kseniya", "baya", "aidar", "eugene"],
  },
});

/** Loading takes seconds, a sentence far less. After this the process is hung. */
const PATIENCE_MS = 60_000;
/** Spelled out, a sentence grows. 800 characters worked, 1,000 did not. */
const MAX_LENGTH = 800;
const RATE = 48_000;
/** 10 ms, for a sentence that has no letter Silero knows. */
const SILENCE = Buffer.alloc((RATE / 100) * 2);

const isFile = (path) =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

export const runtimeOf = (baseDir) => join(baseDir, "silero-runtime-v2");
export const pythonOf = (baseDir) =>
  join(runtimeOf(baseDir), "Scripts", "python.exe");
export const modelPathOf = (baseDir, { file }) =>
  join(baseDir, "models", "silero", file);

function modelOf(name) {
  const model = Object.values(MODELS).find(({ voices }) =>
    voices.includes(name),
  );
  if (!model) throw new VoiceError("unknown_voice", "Silero has no such voice");
  return model;
}

/** Parts of a length the model takes, cut between words. */
function inParts(text) {
  const parts = [""];
  for (const word of text.split(" ")) {
    if (parts.at(-1).length + word.length >= MAX_LENGTH) parts.push("");
    parts.push(`${parts.pop()} ${word}`.trimStart());
  }
  return parts;
}

export const PINS = "d2a989dda428d6ebd1266a39b3b1d2a86f77a633a75582b15d7f5557ffb0df50";
export const runtimeOptions = (baseDir, dataDir) => ({
  engine: "silero", python: pythonOf(baseDir), dataDir, pins: PINS, accepted: {},
});

export class SileroEngine {
  #baseDir;
  #epoch = 0;

  get python() {
    return pythonOf(this.#baseDir);
  }
  get sampleRate() {
    return RATE;
  }
  #startWorker;
  #patience;
  /** The process, once it has loaded `#model`. */
  #ready = null;
  #worker = null;
  #model = null;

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

  /**
   * Throws when a part that this voice needs is absent. Its content is checked
   * when it is loaded. No other voice is taken instead.
   */
  check({ name }) {
    const model = modelOf(name);
    const python = pythonOf(this.#baseDir);
    if (!isFile(python)) {
      throw new VoiceError(
        "runtime_missing",
        `Russian voices are not installed. Run install-silero-runtime.mjs or choose Compact: ${python}`,
      );
    }
    const path = modelPathOf(this.#baseDir, model);
    if (!isFile(path)) {
      const flag = model === MODELS.personal ? " --personal" : "";
      throw new VoiceError(
        "model_missing",
        `This voice is not installed. Run install-silero-runtime.mjs${flag} or choose another: ${path}`,
      );
    }
  }

  /** @type {import("../src/playback/playback.mjs").Engine["synthesize"]} */
  async *synthesize({ text, voice: { name } }, { signal }) {
    this.check({ name });
    const said = respell(text);
    if (!/[а-яё]/i.test(said)) {
      yield { pcm: SILENCE, rate: RATE };
      return;
    }
    const worker = await this.#load(modelOf(name), name);
    const { promise: aborted, resolve: abort } = Promise.withResolvers();
    signal.addEventListener("abort", () => abort(null), { once: true });
    for (const part of inParts(said)) {
      if (signal.aborted) return;
      const answer = this.#ask(worker, {
        op: "speak",
        text: part,
        voice: name,
      });
      // The worker finishes a sentence nobody wants any more. It is short, and
      // starting the process again would take longer.
      answer.catch(() => {});
      const result = await Promise.race([answer, aborted]);
      if (!result) return;
      yield { pcm: result.payload, rate: result.header.rate };
    }
  }

  /** Ends the process. A later sentence would start a new one. */
  async close() {
    this.#epoch++;
    const worker = this.#worker;
    this.#worker = null;
    this.#ready = null;
    await worker?.kill();
  }

  /** A process holds one model, so a voice of the other one starts another. */
  async #load(model, voice) {
    if (this.#ready && !this.#worker.ended && this.#model === model) {
      return this.#ready;
    }
    void this.#worker?.kill();
    const { bytes, sha256, accentor } = model;
    const epoch = this.#epoch;
    await this.verify();
    if (epoch !== this.#epoch) throw new VoiceError("cancelled", "Speech was stopped");
    if (this.#ready && !this.#worker.ended && this.#model === model) return this.#ready;
    const worker = this.#startWorker({
      name: "The speech engine",
      command: this.python,
      args: [
        "-I", "-B",
        fileURLToPath(new URL("./tts_silero_worker.py", import.meta.url)),
        modelPathOf(this.#baseDir, model),
        JSON.stringify({ bytes, sha256, accentor }),
      ],
    });
    this.#worker = worker;
    this.#model = model;
    this.#ready = this.#ask(worker, { op: "load", voice }).then(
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
