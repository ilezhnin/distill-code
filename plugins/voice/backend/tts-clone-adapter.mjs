// Speaks with the voice of a reference recording. Two engines do it behind one
// interface, each in a Python process and a runtime of its own:
//
//   VoxCPM2                     recording, its exact text, a style instruction
//   Chatterbox Multilingual V3  recording and `exaggeration`
//
//   <baseDir>/runtimes/<engine>/Scripts/python.exe
//   <baseDir>/models/<engine>/<file>      the files of ENGINES
//
// Nothing is downloaded, and nothing stands in for a missing part: neither the
// other engine, nor another device, nor another recording.

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

import { VoiceError } from "./errors.mjs";
import { Worker } from "./worker.mjs";

/**
 * The publishers' files at one revision. The worker checks each before use.
 *
 * `styles` and `exaggeration` are provisional: nobody has listened to them yet.
 */
export const ENGINES = Object.freeze({
  voxcpm2: {
    label: "VoxCPM2",
    repo: "openbmb/VoxCPM2",
    revision: "7936080b41163874f38610f46f438e2c0757f9fd",
    capabilities: {
      clones: true,
      transcript: true,
      style: true,
      exaggeration: false,
    },
    /** What the engine reads in front of a sentence, for a neutral recording. */
    styles: {
      warm: "warm, gentle tone",
      excited: "excited, energetic tone",
      serious: "serious, composed tone",
      sad: "sad, quiet tone",
      playful: "playful, cheerful tone",
    },
    files: {
      "config.json": {
        bytes: 4336,
        sha256:
          "405f0dcd92f7feba6011ed4eac5c8d4f74cba9712f07fd5cfa3063bbdd95402c",
      },
      "special_tokens_map.json": {
        bytes: 1632,
        sha256:
          "068594063e37662c02b21acf42ebb334ef6a74fb810e68a2368f88f08351de76",
      },
      "tokenization_voxcpm2.py": {
        bytes: 2895,
        sha256:
          "84489ea32b6ee0cae22ed5480cacb6df85c46624c3119be9a2021c3649a12729",
      },
      "tokenizer.json": {
        bytes: 3676772,
        sha256:
          "f8984687e4a92a3503d521396d454b7d68e9fdaab2a0288eb3536c7c1aa4bc20",
      },
      "tokenizer_config.json": {
        bytes: 5059,
        sha256:
          "e78a3ebb48a0b9437efd1823b6b726c823da89e49dd8bcc90c02419d9baa772b",
      },
      "audiovae.pth": {
        bytes: 376951122,
        sha256:
          "94b5d51e107e0507d4acc976cfdadb64edd6fd06d1f751dadbf2fd1594274bf1",
      },
      "model.safetensors": {
        bytes: 4580080592,
        sha256:
          "f7f964cfa9da23653baec6e6f7750719977ad944ed9f95fe52fe3a620506891d",
      },
    },
  },
  chatterbox: {
    label: "Chatterbox Multilingual V3",
    repo: "ResembleAI/chatterbox",
    revision: "5bb1f6ee58e50c3b8d408bc82a6d3740c2db6e18",
    capabilities: {
      clones: true,
      transcript: false,
      style: false,
      exaggeration: true,
    },
    /** 0.5 is the engine's own neutral. */
    exaggeration: {
      neutral: 0.5,
      warm: 0.55,
      excited: 0.8,
      serious: 0.4,
      sad: 0.4,
      playful: 0.7,
    },
    files: {
      "Cangjie5_TC.json": {
        bytes: 1920163,
        sha256:
          "7073fd9de919443ae88e0bd2449917a65fe54898a4413ed1edcc4b67f28bce8c",
      },
      "grapheme_mtl_merged_expanded_v1.json": {
        bytes: 69989,
        sha256:
          "69632f47220a788a52ce2661d096453c5655e9bf25289d89a8d832c46ee07dbf",
      },
      "ve.pt": {
        bytes: 5698626,
        sha256:
          "4b16d836bc598509860f6fa068165a8bb5e9ac84f05582dfcf278a5a372879f1",
      },
      "s3gen.pt": {
        bytes: 1057165844,
        sha256:
          "9b9ff07e60b20c136e2b1b3d7563a24604e8d2c4c267888d1ee929dd0151d2a3",
      },
      "t3_mtl23ls_v3.safetensors": {
        bytes: 2143989928,
        sha256:
          "5abca8321ede76f8e61f1cc0d19aea6c946b28871017ce8726f8a69203f05953",
      },
    },
  },
});

export const DEVICES = Object.freeze(["cuda", "cpu"]);

/** Reading and hashing gigabytes from a slow disk comes before the first word. */
const LOAD_MS = 10 * 60_000;
/** A sentence takes seconds. After this the process is taken for hung. */
const SPEAK_MS = 3 * 60_000;
const NEUTRAL = "neutral";

const isFile = (path) =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const isText = (value) => typeof value === "string" && value.trim() !== "";

function refuse(code, message) {
  throw new VoiceError(code, message);
}

/**
 * The text of a reply without what VoxCPM2 takes for an instruction: brackets
 * describe a style, and `<|...|>` are its own tokens. Only this file may give
 * it instructions.
 */
const plainText = (text) =>
  text
    .replace(/<\|.*?\|>/gs, " ")
    .replace(/[()[\]{}<>（）【】]+/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/(?:\s*,)+/g, ",")
    .replace(/^[\s,]+|[\s,]+$/g, "");

/**
 * Checks a request against what the engine can do and says how to speak it.
 * It is pure, so that a refusal needs neither a model nor a process.
 *
 * @param {keyof typeof ENGINES} engine
 * @param {CloneRequest} request
 */
export function planSpeech(engine, request) {
  const { capabilities, styles, exaggeration, label } = ENGINES[engine];
  const { text, speakerClip, refTranscript, emotion = NEUTRAL } = request;
  if (!isText(text)) refuse("invalid_request", "There is no text to speak");
  if (
    !isText(speakerClip?.path) ||
    !isAbsolute(speakerClip.path) ||
    !/^[0-9a-f]{64}$/.test(speakerClip.sha256)
  ) {
    refuse("reference_missing", `${label} needs a recording of the speaker`);
  }
  if (emotion !== NEUTRAL && !Object.hasOwn(styles ?? exaggeration, emotion)) {
    refuse("invalid_emotion", `${label} does not know this emotion`);
  }
  // A recording of another emotion never stands in for the one that was asked.
  const isExact = speakerClip.emotion === emotion;
  if (!isExact && speakerClip.emotion !== NEUTRAL) {
    refuse("emotion_mismatch", "The recording has another emotion");
  }
  if (capabilities.transcript && !isText(refTranscript)) {
    refuse(
      "transcript_missing",
      `${label} needs the exact text of the recording`,
    );
  }
  if (!capabilities.style) {
    return { text, exaggeration: exaggeration[emotion] };
  }
  const spoken = plainText(text);
  if (!/[\p{L}\p{N}]/u.test(spoken)) {
    refuse("invalid_request", "There is no text to speak");
  }
  // VoxCPM2 continues a recording whose text it knows and keeps its mood. An
  // instruction works only while the recording gives nothing but the voice.
  return isExact
    ? { text: spoken, transcript: refTranscript, style: null }
    : { text: spoken, transcript: null, style: styles[emotion] };
}

/**
 * @typedef {object} CloneRequest
 * @property {string} text One sentence.
 * @property {{ speed?: number }} [voice] A cloned voice speaks at the pace of
 *   its recording, so any speed but 1 is refused.
 * @property {{ path: string, sha256: string, emotion: string }} speakerClip
 * @property {string} [refTranscript] Exactly what is said in the recording.
 * @property {string} [emotion]
 */

export class CloneEngine {
  #name;
  #baseDir;
  #device;
  #startWorker;
  #stub;
  #patience;
  #worker = null;
  /** The process, once it has loaded the model. */
  #ready = null;

  /**
   * @param {object} options
   * @param {keyof typeof ENGINES} options.engine
   * @param {string} options.baseDir
   * @param {"cuda" | "cpu"} options.device
   * @param {(options: { name: string, command: string, args: string[] }) => Worker} [options.startWorker]
   *   Tests pass a stand-in.
   * @param {(plan: object) => { pcm: Buffer, rate: number }} [options.stub] For
   *   tests only: makes the sound instead of a model. Requests and recordings
   *   are checked as always.
   */
  constructor({
    engine,
    baseDir,
    device,
    startWorker = (options) => new Worker(options),
    stub = null,
    patience = { load: LOAD_MS, speak: SPEAK_MS },
  }) {
    if (!Object.hasOwn(ENGINES, engine)) {
      refuse("invalid_params", "Voice has no such speech engine");
    }
    if (!DEVICES.includes(device)) {
      refuse("invalid_params", "Voice cannot use this device for speech");
    }
    this.#name = engine;
    this.#baseDir = baseDir;
    this.#device = device;
    this.#startWorker = startWorker;
    this.#stub = stub;
    this.#patience = patience;
  }

  get capabilities() {
    return ENGINES[this.#name].capabilities;
  }

  get #python() {
    const folder = join(this.#baseDir, "runtimes", this.#name);
    return join(folder, "Scripts", "python.exe");
  }

  get #modelDir() {
    return join(this.#baseDir, "models", this.#name);
  }

  /** Throws when a part is absent. Its content is checked when it is loaded. */
  check() {
    if (this.#stub) return;
    const { files, label } = ENGINES[this.#name];
    if (!isFile(this.#python)) {
      refuse(
        "runtime_missing",
        `The runtime of ${label} is not installed: ${this.#python}`,
      );
    }
    for (const name of Object.keys(files)) {
      const path = join(this.#modelDir, name);
      if (!isFile(path)) {
        refuse(
          "model_missing",
          `The model of ${label} is not installed: ${path}`,
        );
      }
    }
  }

  /**
   * @param {CloneRequest} request
   * @param {{ signal: AbortSignal }} options
   */
  async *synthesize(request, { signal }) {
    const plan = planSpeech(this.#name, request);
    if ((request.voice?.speed ?? 1) !== 1) {
      const { label } = ENGINES[this.#name];
      refuse(
        "speed_unsupported",
        `${label} cannot change its speed. Set it to 1`,
      );
    }
    this.check();
    checkRecording(request.speakerClip);
    if (this.#stub) {
      yield this.#stub(plan);
      return;
    }
    const worker = await this.#load();
    if (signal.aborted) return;
    const { path, sha256 } = request.speakerClip;
    const answer = this.#ask(
      worker,
      { op: "speak", ...plan, reference: path, referenceSha256: sha256 },
      this.#patience.speak,
    );
    const { promise: aborted, resolve: abort } = Promise.withResolvers();
    signal.addEventListener("abort", () => abort(null), { once: true });
    // The worker finishes a sentence nobody wants any more: loading the model
    // again would take longer.
    answer.catch(() => {});
    const result = await Promise.race([answer, aborted]);
    if (result) yield { pcm: result.payload, rate: result.header.rate };
  }

  /** Drops what the process may still know about a recording that was purged. */
  async forget() {
    await this.close();
  }

  /** Ends the process. A later sentence would start a new one. */
  async close() {
    const worker = this.#worker;
    this.#worker = null;
    this.#ready = null;
    await worker?.kill();
  }

  #load() {
    if (this.#ready && !this.#worker.ended) return this.#ready;
    const worker = this.#startWorker({
      name: "The speech engine",
      command: this.#python,
      args: [
        "-I",
        fileURLToPath(new URL("./tts_clone_worker.py", import.meta.url)),
        this.#name,
        this.#modelDir,
        this.#device,
        JSON.stringify(ENGINES[this.#name].files),
      ],
    });
    this.#worker = worker;
    this.#ready = this.#ask(worker, { op: "load" }, this.#patience.load).then(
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

  async #ask(worker, header, patience) {
    const { promise: late, reject } = Promise.withResolvers();
    const timer = setTimeout(() => {
      reject(new VoiceError("engine_hung", "The speech engine did not answer"));
      void worker.kill();
    }, patience);
    try {
      return await Promise.race([worker.request(header), late]);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** The recording may have been purged or damaged since it was chosen. */
function checkRecording({ path, sha256 }) {
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    refuse("reference_missing", "The recording of the speaker is gone");
  }
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
    refuse("reference_altered", "The recording of the speaker was changed");
  }
}
