// Qwen3-TTS, Russian, on an NVIDIA graphics card. One Python process holds the
// model and speaks one sentence at a time, in chunks that are fetched one by one.
// Nothing is downloaded and nothing stands in for a missing part: whatever is
// absent or altered is an error.
//
//   <baseDir>/models/qwen/tts/        the speech model
//   <baseDir>/models/qwen/ruaccent/   what sets the stress marks
//   <baseDir>/qwen-runtime-v2/           Python 3.12 with torch for CUDA
//   <dataDir>/qwen-receipt.json       says that all of the above has passed
//
// The process starts with the first sentence and ends after five idle minutes,
// so that the graphics memory is free again.
//
// It clones every voice from a recording. Four recordings are in the package.
// The voice CUSTOM_VOICE is the speaker of a chat instead: its recording comes
// from the speaker library with each sentence, and the process is ended when
// one is purged there, because it keeps what it has made of a recording.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

import { respell } from "../src/speakable/respell.mjs";
import { VoiceError } from "./errors.mjs";
import { GAIN_DB, isGainDb } from "./library.mjs";
import { receiptPath, verifier, Worker } from "./worker.mjs";

/** The published files: path, bytes and SHA-256. */
export const MODELS = Object.freeze({
  tts: {
    repo: "siriusfreak/qwen3-tts-12hz-1.7b-ru-stress-cf",
    revision: "c16b3af3db3095120efc1ebb73f6522442bcb3b1",
    folder: "models/qwen/tts",
    files: {
      "config.json": [
        4494,
        "b4f01752d15a488abde3e1ab44723ae4f4b9e68a4037257b098b3737893cc1f9",
      ],
      "generation_config.json": [
        245,
        "f1b90b4513f3b34c62851049e2492d7b4c5940daf1276f89c82b8ef04127f3aa",
      ],
      "merges.txt": [
        1671839,
        "599bab54075088774b1733fde865d5bd747cbcc7a547c5bc12610e874e26f5e3",
      ],
      "model.safetensors": [
        3857413776,
        "3bd0eb6fe97120d8039a138032f72d238f366f57392a6f99a849103c3839f51b",
      ],
      "preprocessor_config.json": [
        127,
        "efdde1022ea9d76928bf7a9cd53139138f5ba2e466e837f08f6105ab1af1c119",
      ],
      "tokenizer_config.json": [
        7344,
        "dc3c31c3bdaedd5016382bb3cbe07323026775ad51f5a4fb564505992ae4a670",
      ],
      "vocab.json": [
        2776833,
        "ca10d7e9fb3ed18575dd1e277a2579c16d108e32f27439684afa0e10b1440910",
      ],
      "speech_tokenizer/config.json": [
        2336,
        "ee65bb901c876664ab8707c487157aa1a6ee57c65969b28fb5ec9dc211e68167",
      ],
      "speech_tokenizer/configuration.json": [
        76,
        "6bc26d64eb5024b4d1dab5a52371958b429256d6c9d59787f1f5294a54e0cebd",
      ],
      "speech_tokenizer/model.safetensors": [
        682293092,
        "836b7b357f5ea43e889936a3709af68dfe3751881acefe4ecf0dbd30ba571258",
      ],
      "speech_tokenizer/preprocessor_config.json": [
        234,
        "fcb3805e597e786d4067706e602f6688524640f8d3396790e2e09b5942fcbdfb",
      ],
    },
  },
  ruaccent: {
    repo: "ruaccent/accentuator",
    revision: "b78ae5ea1e62beaf138bed1865cd8c3b0b5ca855",
    folder: "models/qwen/ruaccent",
    files: {
      "dictionary/accents.json.gz": [
        20954156,
        "aa460ebba90de00fbbf3d41d121961f605b98667e45efb7920f127473b15515e",
      ],
      "dictionary/omographs.json.gz": [
        219047,
        "04a9e81c68d65f65ba493fe0110f99e79087548c2beeec3032e2b66e28706f36",
      ],
      "dictionary/yo_homographs.json.gz": [
        5747,
        "c4ee777bbbab87f9eac838f370ad92974e079d02b21903e480c54b5f0c8c60d1",
      ],
      "dictionary/yo_words.json.gz": [
        548914,
        "a19fa89a964a0691d9fe4ee384783e3934904891843d8f59a1c480d67947a82a",
      ],
      "nn/nn_accent/config.json": [
        841,
        "e377f159a8fc8673e211f100d4a237d5fe3dceb3b6789a5a738bf50bda23be49",
      ],
      "nn/nn_accent/model.onnx": [
        803402,
        "4e393144e45626f6f1062a0784ef06f921b97321a8e7b87ac2a09a892286500a",
      ],
      "nn/nn_accent/special_tokens_map.json": [
        99,
        "2acac3fb89054158ccbeff3c52744ca93979f738002709c0aea001597213024b",
      ],
      "nn/nn_accent/tokenizer_config.json": [
        257,
        "efea18a18af2809330eb0f431ab86979304d2559571e887de7b6359e3f18f0d8",
      ],
      "nn/nn_accent/vocab.txt": [
        140,
        "242882b2f27800e49a6babf46867dabf6dc9b6535b600776a68815fe4d4f4382",
      ],
      "nn/nn_omograph/turbo3.1/added_tokens.json": [
        279418,
        "071c01df9ba59b64b9d0d9af0eaac5412a5fc558d540a214ada4ee7531d38096",
      ],
      "nn/nn_omograph/turbo3.1/config.json": [
        723,
        "fa47e006d2a15a164d36e0303b5f8344a795f2108a3e55724133a87710216136",
      ],
      "nn/nn_omograph/turbo3.1/merges.txt": [
        1213606,
        "120c75258d87ba748b2025f517819fd0e0386e8d31cc6b29a21f900d395dd825",
      ],
      "nn/nn_omograph/turbo3.1/model.onnx": [
        359306923,
        "2cb6a174c4cdb45bd3132b4f7c8a3779fc4b6869863180ed7d0e421bcd453dbd",
      ],
      "nn/nn_omograph/turbo3.1/special_tokens_map.json": [
        280,
        "06e405a36dfe4b9604f484f6a1e619af1a7f7d09e34a8555eb0b77b66318067f",
      ],
      "nn/nn_omograph/turbo3.1/tokenizer.json": [
        5532343,
        "eb84a77af38a91f6f327486c7827d8541f8d446250f8d408909999b6be817afa",
      ],
      "nn/nn_omograph/turbo3.1/tokenizer_config.json": [
        492,
        "f159df92d0b0be03e1ceb0768222aa4c21dcfd37c5763b6b395b6864e023c7fb",
      ],
      "nn/nn_omograph/turbo3.1/vocab.json": [
        1555282,
        "ba028ba89c029a473ac369716b4d52bb252a38004fc5dd085d18f4ada4a760b3",
      ],
      "nn/nn_yo_homograph_resolver/config.json": [
        625,
        "adf7fd2c67be1498071f447ec4a23dbe84904c49f95d1d3e6c7d9df269b9a2e9",
      ],
      "nn/nn_yo_homograph_resolver/model.onnx": [
        14332169,
        "42cc85bf0c4b319dfe3d89fa17b162a92fd5e1c651a657cb3d5f44978d4e70ac",
      ],
      "nn/nn_yo_homograph_resolver/special_tokens_map.json": [
        125,
        "b6d346be366a7d1d48332dbc9fdf3bf8960b5d879522b7799ddba59e76237ee3",
      ],
      "nn/nn_yo_homograph_resolver/tokenizer.json": [
        126952,
        "f2bf174f2fe62ff11c28d56555f9c0cf16b24e162ef53bcf42ff85ebcf6ebfa8",
      ],
      "nn/nn_yo_homograph_resolver/tokenizer_config.json": [
        401,
        "804b8a4b4a02c9d38af8c88706206718759061ff9a102ad8483e9ac00011188c",
      ],
      "nn/nn_yo_homograph_resolver/vocab.txt": [
        48576,
        "9276b81ff34cd9560563a476de6735abf5ed9a3871131644992230dc4e630056",
      ],
    },
  },
});

/** Over the Python version, the lock file and MODELS. The installer has `pinsOf`. */
export const PINS =
  "3a83a0ae18b730b52e57d697ed5d14691f206661b85217844f87ae22cf251114";
/** What the operator said yes to: LICENSE.md and NOTICE.md of the recordings. */
export const ACCEPTED = Object.freeze({
  licence: "e136a6af001dd43a9002f20f39dd56d200afa9a6d408e28a625d90c9a0c22143",
  notice: "dbbdbbdafb75160b6674aa2214f1a885408e402fd848649d6867162ffa5ee8d4",
});

const PACKAGES = "qwen-runtime-v2/Lib/site-packages";
/**
 * What has to be there, whatever a receipt says. The receipt adds files to this
 * list and cannot shorten it.
 */
export const REQUIRED_FILES = Object.freeze([
  ...Object.values(MODELS).flatMap(({ folder, files }) =>
    Object.entries(files).map(([name, [bytes]]) => ({
      path: `${folder}/${name}`,
      bytes,
    })),
  ),
  ...[
    "qwen-runtime-v2/pyvenv.cfg",
    "qwen-runtime-v2/Scripts/python.exe",
    ...[
      "torch/__init__.py",
      "torch/_C.cp312-win_amd64.pyd",
      "torch/lib/c10.dll",
      "torch/lib/c10_cuda.dll",
      "torch/lib/torch_cpu.dll",
      "torch/lib/torch_cuda.dll",
      "torch/lib/torch_python.dll",
      "faster_qwen3_tts/__init__.py",
      "faster_qwen3_tts/model.py",
      "faster_qwen3_tts/streaming.py",
      "faster_qwen3_tts/sampling.py",
      "faster_qwen3_tts/talker_graph.py",
      "faster_qwen3_tts/predictor_graph.py",
      "transformers/__init__.py",
      "tokenizers/tokenizers.pyd",
      "onnxruntime/__init__.py",
      "onnxruntime/capi/onnxruntime_pybind11_state.pyd",
      "qwen_tts/__init__.py",
      "ruaccent/__init__.py",
      "ruaccent/ruaccent.py",
      "torch-2.16.0+cu132.dist-info/RECORD",
      "torchaudio-2.11.1+cu132.dist-info/RECORD",
      "transformers-5.16.1.dist-info/RECORD",
      "tokenizers-0.23.3.dist-info/RECORD",
      "onnxruntime-1.32.0.dist-info/RECORD",
      "faster_qwen3_tts-0.5.4.dist-info/RECORD",
      "qwen_tts_hf-0.1.1.post1.dist-info/RECORD",
      "ruaccent-1.5.8.3.dist-info/RECORD",
    ].map((name) => `${PACKAGES}/${name}`),
  ].map((path) => ({ path })),
]);

/** The recordings the voices are cloned from. */
export const PRESETS = JSON.parse(
  readFileSync(new URL("./presets/presets.json", import.meta.url), "utf8"),
).presets;
/** The voice that has no recording here: it is the speaker from the library. */
export const CUSTOM_VOICE = "custom";

/** The WAV file of a voice of the package, if it still is the one of presets.json. */
export function readPreset(name, folder = new URL("./presets/", import.meta.url)) {
  const { file, sha256 } = PRESETS[name];
  let bytes;
  try {
    bytes = readFileSync(new URL(file, folder));
  } catch {
    throw refusal("preset_damaged");
  }
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
    throw refusal("preset_damaged");
  }
  return bytes;
}

const RATE = 24_000;
/** 10 ms, for a sentence that has no letter the model is given. */
const SILENCE = Buffer.alloc((RATE / 100) * 2);
/** Free graphics memory in MiB without which no process is started. */
export const NEEDED_MIB = 6656;
const LOAD_MS = 120_000;
const CHUNK_MS = 10_000;
/** Then the process is ended, and it has to be gone 3 seconds after the stop. */
const STOP_MS = 2500;
const IDLE_MS = 5 * 60_000;
const LEAVE_MS = 1000;
const SMI_MS = 3000;

/** The host takes no longer text for a status, so each has 120 letters at most. */
const WORDS = {
  runtime_missing:
    "Natural voices are not installed. Open Voice settings to prepare them.",
  runtime_damaged:
    "Natural voices are incomplete or changed. Open Voice settings to prepare them.",
  engine_hung:
    "Natural voices stopped answering and were ended. Read the message again, or choose Russian voices.",
  gpu_missing:
    "No NVIDIA graphics card answered. Choose Russian voices, which run on the processor.",
  reference_missing:
    "Natural voices got no recording of the speaker. Use Choose who speaks, or choose another voice.",
  reference_gone:
    "The recording of the speaker is gone. Add it again, or choose another voice.",
  reference_altered:
    "The recording of the speaker was changed. Add it again, or choose another voice.",
  transcript_missing:
    "Natural voices need the exact text of the recording. Add the recording again with it.",
  preset_damaged:
    "A recording in the Voice package is missing or changed. Install Voice again.",
  invalid_gain:
    `The loudness of the recording is not a number from ${GAIN_DB.min} to ${GAIN_DB.max} dB. Add the recording again.`,
};
const refusal = (code) => new VoiceError(code, WORDS[code]);

/** Rounded down, so that it never names the amount that is needed. */
const inGb = (mib) => (Math.floor((mib / 1024) * 10) / 10).toFixed(1);
export const lowMemory = (mib) =>
  new VoiceError(
    "gpu_memory_low",
    `Natural voices need 6.5 GB of graphics memory, ${inGb(mib)} GB is free. Close a program that uses it or choose Russian voices.`,
  );

export const runtimeOf = (baseDir) => join(baseDir, "qwen-runtime-v2");
export const pythonOf = (baseDir) =>
  join(runtimeOf(baseDir), "Scripts", "python.exe");
export const receiptOf = (dataDir) => receiptPath(dataDir, "qwen");
export const runtimeOptions = (baseDir, dataDir) => ({
  engine: "qwen", python: pythonOf(baseDir), dataDir, pins: PINS, accepted: ACCEPTED,
  models: [{ folder: join(baseDir, "models", "qwen"), prefix: "models/qwen" }],
});
export const modelDirOf = (baseDir, { folder }) =>
  join(baseDir, ...folder.split("/"));

// --- the receipt ---------------------------------------------------------------

/** Relative, "/" between the parts, below one of the two folders, no way out. */
const INSIDE =
  /^(?:models\/qwen|qwen-runtime-v2)(?:\/(?![. ]+(?:\/|$))[^\\/:]+)+$/;

/**
 * The files a receipt vouches for, by path, or null when it is not one of a
 * complete installation. Voice's own list decides what has to be there.
 */
export function entriesOf(files, required = REQUIRED_FILES) {
  if (!Array.isArray(files)) return null;
  const entries = new Map();
  for (const entry of files) {
    if (!Array.isArray(entry) || entry.length !== 3) return null;
    const [path, bytes, digest] = entry;
    const isSound =
      typeof path === "string" &&
      INSIDE.test(path) &&
      !entries.has(path) &&
      Number.isSafeInteger(bytes) &&
      bytes >= 0 &&
      typeof digest === "string" && /^[0-9a-f]{64}$/.test(digest);
    if (!isSound) return null;
    entries.set(path, { bytes, digest });
  }
  const isListed = ({ path, bytes }) => {
    const listed = entries.get(path)?.bytes ?? 0;
    return listed > 0 && (bytes === undefined || listed === bytes);
  };
  return required.every(isListed) ? entries : null;
}

function readReceipt(baseDir, dataDir) {
  try {
    return JSON.parse(readFileSync(receiptOf(dataDir), "utf8")) ?? {};
  } catch (error) {
    if (error.code !== "ENOENT") throw refusal("runtime_damaged");
    // Without a receipt an installation was broken off, or never begun.
    const isThere = statSync(runtimeOf(baseDir), { throwIfNoEntry: false });
    throw refusal(isThere ? "runtime_damaged" : "runtime_missing");
  }
}

// Quick readiness gate. Full hashes are checked asynchronously before launch.
function checkReceipt(baseDir, dataDir, required) {
  if (!dataDir) throw refusal("runtime_missing");
  const { format, pins, accepted, files } = readReceipt(baseDir, dataDir);
  const entries = format === 2 && pins === PINS &&
    accepted?.licence === ACCEPTED.licence && accepted?.notice === ACCEPTED.notice &&
    entriesOf(files, required);
  if (!entries || !required.every(({ path }) => {
    const stat = statSync(join(baseDir, path), { throwIfNoEntry: false });
    return stat?.isFile() && stat.size === entries.get(path).bytes;
  })) throw refusal("runtime_damaged");
}

// --- the graphics card ---------------------------------------------------------

/** Free memory of the first card in MiB. */
function askCard({ signal } = {}) {
  const { promise, resolve, reject } = Promise.withResolvers();
  // The PATH of a backend holds the Windows folders only.
  const windows = process.env.SystemRoot ?? "C:\\Windows";
  execFile(
    join(windows, "System32", "nvidia-smi.exe"),
    ["--id=0", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
    { signal, timeout: SMI_MS, windowsHide: true },
    (error, printed) => {
      const free = Number.parseInt(printed, 10);
      if (error || !Number.isSafeInteger(free)) reject(refusal("gpu_missing"));
      else resolve(free);
    },
  );
  return promise;
}

/**
 * The end of the last process. Only then all of its memory is free. It belongs
 * to the module, because after a change of voice type another engine asks.
 */
let leaving = Promise.resolve();

/** Waits until the last process is gone. False when `limit` ms were too short. */
async function hasLeft(limit) {
  const { promise: late, resolve } = Promise.withResolvers();
  const timer = setTimeout(() => resolve(false), limit);
  const isGone = await Promise.race([leaving.then(() => true), late]);
  clearTimeout(timer);
  return isGone;
}

// --- the recording of a speaker ------------------------------------------------

/**
 * What the process is told about a recording from the speaker library. Throws
 * when it is not the one that was imported: it may have been purged or changed
 * since the library chose it. Nothing else is taken instead.
 *
 * @param {object} request
 * @param {{ path: string, sha256: string, gainDb: number }} [request.speakerClip]
 * @param {string} [request.refTranscript] Exactly what is said in it.
 */
function referenceOf({ speakerClip, refTranscript }) {
  const { path, sha256, gainDb } = speakerClip ?? {};
  const isNamed =
    typeof path === "string" &&
    isAbsolute(path) &&
    typeof sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(sha256);
  if (!isNamed) throw refusal("reference_missing");
  if (typeof refTranscript !== "string" || refTranscript.trim() === "") {
    throw refusal("transcript_missing");
  }
  if (!isGainDb(gainDb)) {
    throw refusal("invalid_gain");
  }
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch {
    throw refusal("reference_gone");
  }
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) {
    throw refusal("reference_altered");
  }
  return { refAudio: path, refText: refTranscript, gainDb };
}

// --- the engine ----------------------------------------------------------------

/** Since the start of Voice, over every engine that was made. */
const SINCE_START = { words: 0, unmatched: 0, stressFailed: 0, heldBack: 0 };

export class QwenEngine {
  #baseDir;
  #dataDir;

  get python() {
    return pythonOf(this.#baseDir);
  }
  #startWorker;
  #freeMemory;
  #required;
  #sums;
  #log;
  #limits;
  /**
   * Rises when the process is given up and nowhere else. What an older one still
   * says is dropped, and a load that was closed starts no process.
   */
  #epoch = 0;
  /** Sentences and loads. The idle timer runs only while there are none. */
  #users = 0;
  #timer = null;
  #worker = null;
  /** The process once it has loaded, for all who wait for it. */
  #ready = null;
  #isLoaded = false;
  /** Pending while the run before still holds the process. */
  #settled = Promise.resolve();
  #lastRun = 0;

  /**
   * @param {object} options
   * @param {string} options.dataDir
   * @param {string} options.baseDir
   * @param {(options: { name: string, command: string, args: string[] }) => Worker} [options.startWorker]
   *   Tests pass a stand-in, and so for the next three.
   * @param {(options: { signal?: AbortSignal }) => Promise<number>} [options.freeMemory]
   *   In MiB.
   * @param {{ path: string, bytes?: number }[]} [options.required]
   * @param {typeof SINCE_START} [options.sums]
   * @param {(code: string) => void} [options.log]
   */
  constructor({
    baseDir,
    dataDir,
    verify,
    startWorker = (options) => new Worker(options),
    freeMemory = askCard,
    required = REQUIRED_FILES,
    sums = SINCE_START,
    log = () => {},
    idleMs = IDLE_MS,
    loadMs = LOAD_MS,
    chunkMs = CHUNK_MS,
    stopMs = STOP_MS,
  }) {
    this.#baseDir = baseDir;
    this.#dataDir = dataDir;
    this.verify = verify ?? verifier(runtimeOptions(baseDir, dataDir));
    this.#startWorker = startWorker;
    this.#freeMemory = freeMemory;
    this.#required = required;
    this.#sums = sums;
    this.#log = log;
    this.#limits = { idleMs, loadMs, chunkMs, stopMs };
  }

  /** It speaks with a recording, and keeps what it has made of one. */
  get capabilities() {
    return { clones: true };
  }

  /** Whether this voice is the speaker of a chat, and no recording of ours. */
  usesSpeaker({ name }) {
    return name === CUSTOM_VOICE;
  }

  /** How a voice of the package sounds: the recording that it is cloned from. */
  recordingOf({ name }) {
    return readPreset(name);
  }

  /** Whether a sentence can be spoken without loading the model first. */
  get isWarm() {
    return this.#isLoaded && !this.#worker.ended;
  }

  /** What was lost or held back on the way, in words for the operator. */
  get summary() {
    const { words, unmatched, heldBack } = this.#sums;
    return `Since the start: ${unmatched} of ${words} words without a stress mark, ${heldBack} early endings held back.`;
  }

  /**
   * Throws when a part is absent or changed. Reads no large file. No other
   * voice is taken instead. Whether a speaker has a recording is not asked
   * here: the library knows it, and each sentence brings its own.
   */
  check({ name }) {
    if (name !== CUSTOM_VOICE && !Object.hasOwn(PRESETS, name)) {
      throw new VoiceError("unknown_voice", "There is no such natural voice");
    }
    checkReceipt(this.#baseDir, this.#dataDir, this.#required);
  }

  /**
   * Rejects when the graphics card cannot take the model now. The memory of a
   * process of ours is not missing, so with one there is nothing to look at.
   * Resolves to what the operator may read about it.
   */
  async probe({ signal } = {}) {
    if (this.isWarm) return "The model is loaded.";
    if (this.#ready && !this.#worker?.ended)
      throw new VoiceError("loading", "Preparing the voice. Wait for loading to finish or press Stop.");
    await hasLeft(LEAVE_MS);
    const free = await this.#freeMemory({ signal });
    if (free < NEEDED_MIB) throw lowMemory(free);
    return `${inGb(free)} GB of graphics memory is free, 6.5 GB is needed.`;
  }

  /**
   * Loads early. What goes wrong is told with the first sentence. The process
   * warms up with a recording of ours, so a speaker needs none for this.
   */
  prepare({ name }) {
    const loading = this.#load(name);
    loading.catch(() => {});
    return loading;
  }

  /**
   * `request` also holds `speakerClip` and `refTranscript` when the voice is the
   * speaker from the library.
   *
   * @type {import("../src/playback/playback.mjs").Engine["synthesize"]}
   */
  async *synthesize({ text, voice: { name }, ...request }, { signal }) {
    if (signal.aborted) return;
    // Before anything else: a recording that is gone or was changed is told
    // also where the text has nothing to say.
    const reference = name === CUSTOM_VOICE ? referenceOf(request) : {};
    const said = respell(text);
    if (!/[а-яё]/i.test(said)) {
      this.check({ name });
      yield { pcm: SILENCE, rate: RATE };
      return;
    }
    const leave = this.#enter();
    const { promise: aborted, resolve } = Promise.withResolvers();
    let worker;
    /** Set while the process works for this sentence. */
    let run = null;
    // The queue starts the next sentence right after an abort, so what that one
    // waits for is set here. A `finally` would be too late.
    signal.addEventListener(
      "abort",
      () => {
        if (run !== null) this.#settled = this.#letGo(worker, run);
        resolve(null);
      },
      { once: true },
    );
    const orStop = (work) => {
      work.catch(() => {});
      return Promise.race([work, aborted]);
    };
    const { chunkMs } = this.#limits;
    try {
      await orStop(this.#settled);
      if (signal.aborted) return;
      worker = await orStop(this.#load(name));
      if (signal.aborted) return; // The load goes on for the next click.
      this.#lastRun += 1;
      run = this.#lastRun;
      const speak = { op: "speak", run, text: said, voice: name, ...reference };
      let answer = await orStop(this.#ask(worker, speak, chunkMs));
      while (answer?.payload.length > 0) {
        yield { pcm: answer.payload, rate: RATE };
        if (signal.aborted) return;
        const more = { op: "more", run };
        answer = await orStop(this.#ask(worker, more, chunkMs));
      }
      if (signal.aborted) return;
      run = null; // Spoken to its end: there is nothing to stop.
      const { ended } = answer.header;
      if (ended === "max_seq_len" || ended === "max_new_tokens")
        throw new VoiceError("incomplete_speech", "The voice reached its limit and stopped before the end.");
      if (ended !== "eos")
        throw new VoiceError("invalid_response", "The speech engine did not confirm the end.");
      this.#count(answer.header);
    } finally {
      leave();
    }
  }

  /**
   * Drops what the process still holds of a recording that was purged: it keeps
   * what it has made of each one for as long as it runs.
   */
  async forget() {
    await this.close();
  }

  /** Ends the process. A later sentence would start a new one. */
  async close() {
    this.#giveUp();
    await leaving;
  }

  // There is no `await` between looking at the users and acting on it, here and
  // in the timer. A sentence finds the process with the timer cleared, or none.

  /** Takes a place among the users. Returns what gives it back. */
  #enter() {
    this.#users += 1;
    clearTimeout(this.#timer);
    return () => {
      this.#users -= 1;
      if (this.#users > 0 || !this.#worker) return;
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => {
        if (this.#users === 0) this.#giveUp();
      }, this.#limits.idleMs);
      this.#timer.unref();
    };
  }

  #giveUp() {
    this.#epoch += 1;
    clearTimeout(this.#timer);
    const worker = this.#worker;
    this.#worker = null;
    this.#ready = null;
    this.#isLoaded = false;
    this.#settled = Promise.resolve();
    if (worker) leaving = Promise.all([leaving, worker.kill()]);
  }

  /** One load for all who ask. */
  #load(name) {
    if (this.#worker?.ended) this.#giveUp();
    if (this.#ready) return this.#ready;
    const leave = this.#enter();
    const epoch = this.#epoch;
    const isCurrent = () => epoch === this.#epoch;
    const ready = this.#start(name, isCurrent)
      .catch((error) => {
        // The next sentence tries again: the operator may have repaired it.
        if (isCurrent()) this.#giveUp();
        throw error;
      })
      .finally(leave);
    ready.catch(() => {});
    this.#ready = ready;
    return ready;
  }

  async #start(name, isCurrent) {
    const { loadMs } = this.#limits;
    const closed = () =>
      new VoiceError("worker_ended", "Natural voices were ended");
    this.check({ name });
    if (!(await hasLeft(loadMs))) throw refusal("engine_hung");
    if (!isCurrent()) throw closed();
    const free = await this.#freeMemory({});
    if (!isCurrent()) throw closed();
    if (free < NEEDED_MIB) throw lowMemory(free);
    await this.verify();
    if (!isCurrent()) throw closed();
    const worker = this.#startWorker({
      name: "The speech engine",
      command: this.python,
      args: [
        "-I", "-B",
        fileURLToPath(new URL("./tts_qwen_worker.py", import.meta.url)),
        ...Object.values(MODELS).map((model) =>
          modelDirOf(this.#baseDir, model),
        ),
      ],
    });
    this.#worker = worker;
    try {
      await this.#ask(worker, { op: "load", voice: name }, loadMs);
    } catch (error) {
      if (
        !isCurrent() ||
        !["engine_failed", "worker_ended"].includes(error.code)
      )
        throw error;
      // The receipt does not see everything. The installer names the file.
      throw refusal("runtime_damaged");
    }
    if (!isCurrent()) throw closed();
    this.#isLoaded = true;
    return worker;
  }

  /** Never rejects: a process that does not let go is ended. */
  #letGo(worker, run) {
    return this.#ask(worker, { op: "stop", run }, this.#limits.stopMs).then(
      () => {},
      () => {},
    );
  }

  async #ask(worker, header, limit) {
    const epoch = this.#epoch;
    const { promise: late, reject } = Promise.withResolvers();
    const timer = setTimeout(() => {
      // In this order: the ended process would answer with another reason.
      reject(refusal("engine_hung"));
      if (epoch === this.#epoch) this.#giveUp();
    }, limit);
    try {
      return await Promise.race([worker.request(header), late]);
    } catch (error) {
      if (error.code !== "gpu_memory_low") throw error;
      throw lowMemory(Number(error.message));
    } finally {
      clearTimeout(timer);
    }
  }

  #count({ words, unmatched, stressFailed, heldBack }) {
    const sums = this.#sums;
    sums.words += words;
    sums.unmatched += unmatched;
    sums.stressFailed += stressFailed;
    sums.heldBack += heldBack;
    if (unmatched > 0 || stressFailed > 0) {
      this.#log(
        `stress unmatched=${unmatched} of=${words} failed=${stressFailed}`,
      );
    }
  }
}
