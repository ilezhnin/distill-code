// Listens to the operator. A Python process holds the microphone, Silero VAD
// and one recognizer, and tells what it hears. Nothing is downloaded, and
// nothing stands in for a missing part.
//
//   <baseDir>/runtimes/stt/Scripts/python.exe   Python 3.12 with onnx-asr
//                                               0.13.0 and onnxruntime
//   <baseDir>/models/silero-vad/silero_vad.onnx
//   <baseDir>/models/gigaam-v4/<file>           for "gigaam"
//   <baseDir>/models/whisper/<file>             for "whisper"
//   <baseDir>/runtimes/whisper/<file>           whisper.cpp, for "whisper"

import { statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { VoiceError } from "./errors.mjs";
import { Worker } from "./worker.mjs";

/** The publishers' files at one revision. The worker checks each before use. */
const VAD = {
  // snakers4/silero-vad v6.3
  "models/silero-vad/silero_vad.onnx": {
    bytes: 2204103,
    sha256: "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31",
  },
};

export const RECOGNIZERS = Object.freeze({
  gigaam: {
    // istupakov/gigaam-v4-onnx at 8dc5855a691fb7f77081a46bf74c33980647c137,
    // the ONNX export of ai-sage/GigaAM-v4 that onnx-asr reads.
    label: "GigaAM-v4",
    model: "models/gigaam-v4",
    program: null,
    files: {
      "models/gigaam-v4/config.json": {
        bytes: 259,
        sha256:
          "90a6eaf3b2c8de5b64cd42cebd7b7816a0cec6d75cc175b6647b84b1a0649b7d",
      },
      "models/gigaam-v4/v4_rnnt_e2e_vocab.txt": {
        bytes: 9982,
        sha256:
          "4af4f59269ff664ea6a55838b12fa0cb5e07bd5e019202b4d38b3fbc9275e923",
      },
      "models/gigaam-v4/v4_rnnt_encoder.int8.onnx": {
        bytes: 249687548,
        sha256:
          "2709bd3955d33d3f966e2ede092f957bf629010f48fbc120e3773343d8c7f922",
      },
      "models/gigaam-v4/v4_rnnt_e2e_decoder.int8.onnx": {
        bytes: 2156695,
        sha256:
          "8a2c5bda3f593e74edca88a63fc1fc29925a78f37ca31ec4a1183ba6449d6612",
      },
      "models/gigaam-v4/v4_rnnt_e2e_joint.int8.onnx": {
        bytes: 704031,
        sha256:
          "b8a9206d22d64530a1ec8171f5a346da40da12f7af5d3a02d49c6fd0e4b19d03",
      },
    },
  },
  whisper: {
    // ggerganov/whisper.cpp at 5359861c739e955e79d9a303bcbc70fb988958b1, and
    // whisper-bin-x64.zip of the build b5907 (whisper.cpp 1.9.6). The program
    // loads the ggml-cpu-*.dll beside it that suits the processor.
    label: "Whisper",
    model: "models/whisper/ggml-small-q5_1.bin",
    program: "runtimes/whisper/whisper-cli.exe",
    files: {
      "models/whisper/ggml-small-q5_1.bin": {
        bytes: 190085487,
        sha256:
          "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
      },
      "runtimes/whisper/whisper-cli.exe": {
        bytes: 500736,
        sha256:
          "5d6dfed3346283b7deda6059540903c9fcffb438bdb9691dbbef8703215e74ab",
      },
      "runtimes/whisper/whisper.dll": {
        bytes: 1315840,
        sha256:
          "9b97c86cc0980bf630c673916b2ab7a3f8f591bc8ed59361210d21d111b61e79",
      },
      "runtimes/whisper/ggml-base.dll": {
        bytes: 730112,
        sha256:
          "8d39c07aa87336605b9f635a620dca54717a05ee469a0a8360a98548c13f79f0",
      },
      "runtimes/whisper/ggml-cpu-alderlake.dll": {
        bytes: 1020928,
        sha256:
          "ad8f82b0844638d32ae3430164253c2959c6ced3df91dfe537bf4a4659a78192",
      },
      "runtimes/whisper/ggml-cpu-cannonlake.dll": {
        bytes: 1064448,
        sha256:
          "ee77279108cabd969f343d59e1b276cd4865e253fd9a95ff2964a3ffc8deb1e1",
      },
      "runtimes/whisper/ggml-cpu-cascadelake.dll": {
        bytes: 1069056,
        sha256:
          "5fc36128c3fd4bdd9695a15a6fb107f0ddae8dfdfff5ebeb2c164cb86fab6c44",
      },
      "runtimes/whisper/ggml-cpu-haswell.dll": {
        bytes: 1021952,
        sha256:
          "4f73242546d21ac9d969d7f0b65b59425b6735f200a282217e4bcdb1241b7412",
      },
      "runtimes/whisper/ggml-cpu-icelake.dll": {
        bytes: 1069056,
        sha256:
          "0c81fb0c1eb667d16704db6769746452204765948e0acccf5a4ac0c24d48de87",
      },
      "runtimes/whisper/ggml-cpu-sandybridge.dll": {
        bytes: 1051136,
        sha256:
          "7359322839c10611644a5f4905ae2bf94727f0d75199f7952c0156bbc07428a4",
      },
      "runtimes/whisper/ggml-cpu-skylakex.dll": {
        bytes: 1064448,
        sha256:
          "1677c24c9dfc47e78af1a23151c39d7275198bc6195c6d3c6b303ab845527d48",
      },
      "runtimes/whisper/ggml-cpu-sse42.dll": {
        bytes: 854016,
        sha256:
          "12750ca1f363f89aac65897eec07e263f529fd4935d0ee12922663c7904b95e2",
      },
      "runtimes/whisper/ggml-cpu-x64.dll": {
        bytes: 859136,
        sha256:
          "c693e520294a5c4c664676d32a5adbd4dd4afc737abd7f722299833d46807ad1",
      },
      "runtimes/whisper/ggml.dll": {
        bytes: 62464,
        sha256:
          "854b3c776bf7b5dfe12dc64206a81fece241582d49adff87346b934e1f006361",
      },
    },
  },
});

/** The host waits a minute for a command, and this has to be told before. */
const LOAD_MS = 50_000;
const ANSWER_MS = 10_000;

const isFile = (path) =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/** @implements {import("../src/capture/capture.mjs").Input} */
export class SpeechInput {
  #baseDir;
  #recognizer;
  #startWorker;
  #patience;
  #worker = null;
  /** The process, once it has loaded the models. */
  #ready = null;

  /**
   * @param {object} options
   * @param {string} options.baseDir
   * @param {keyof typeof RECOGNIZERS} options.recognizer
   * @param {(options: { name: string, command: string, args: string[] }) => Worker} [options.startWorker]
   *   Tests pass a stand-in.
   */
  constructor({
    baseDir,
    recognizer,
    startWorker = (options) => new Worker(options),
    patience = { load: LOAD_MS, answer: ANSWER_MS },
  }) {
    if (!Object.hasOwn(RECOGNIZERS, recognizer)) {
      const text = "Voice has no such speech recognition";
      throw new VoiceError("invalid_params", text);
    }
    this.#baseDir = baseDir;
    this.#recognizer = recognizer;
    this.#startWorker = startWorker;
    this.#patience = patience;
  }

  get #python() {
    return join(this.#baseDir, "runtimes", "stt", "Scripts", "python.exe");
  }

  /** Everything the process will use, by its path. */
  get #files() {
    const files = { ...VAD, ...RECOGNIZERS[this.#recognizer].files };
    return Object.fromEntries(
      Object.entries(files).map(([path, want]) => [
        join(this.#baseDir, path),
        want,
      ]),
    );
  }

  /** Throws when a part is absent. Its content is checked when it is loaded. */
  check() {
    const { label } = RECOGNIZERS[this.#recognizer];
    if (!isFile(this.#python)) {
      const text = `The runtime of the speech recognition is not installed: ${this.#python}`;
      throw new VoiceError("runtime_missing", text);
    }
    for (const path of Object.keys(this.#files)) {
      if (!isFile(path)) {
        const text = `A part of ${label} is not installed: ${path}`;
        throw new VoiceError("model_missing", text);
      }
    }
  }

  async listen({ handsFree }) {
    this.check();
    const worker = await this.#load();
    const listen = { op: "listen", hands_free: handsFree };
    await this.#ask(worker, listen, this.#patience.answer);
    const order = (op) => {
      // A process that is gone fails the next event, which says so.
      worker.request({ op }).catch(() => {});
    };
    return {
      events: this.#events(worker),
      finish: () => order("finish"),
      cancel: () => order("cancel"),
    };
  }

  /** Ends the process, and with it the recording. */
  async close() {
    const worker = this.#worker;
    this.#worker = null;
    this.#ready = null;
    await worker?.kill();
  }

  async *#events(worker) {
    for (;;) {
      // Silence can last, so nothing limits how long this takes.
      const { header } = await worker.request({ op: "next" });
      if (header.event === "end") return;
      yield { type: header.event, text: header.text };
    }
  }

  #load() {
    if (this.#ready && !this.#worker.ended) return this.#ready;
    const { model, program } = RECOGNIZERS[this.#recognizer];
    const [vad] = Object.keys(VAD);
    const config = {
      recognizer: this.#recognizer,
      model: join(this.#baseDir, model),
      vad: join(this.#baseDir, vad),
      program: program && join(this.#baseDir, program),
      files: this.#files,
    };
    const worker = this.#startWorker({
      name: "The speech recognition",
      command: this.#python,
      args: [
        "-I",
        fileURLToPath(new URL("./stt_worker.py", import.meta.url)),
        JSON.stringify(config),
      ],
    });
    this.#worker = worker;
    const load = this.#ask(worker, { op: "load" }, this.#patience.load);
    this.#ready = load.then(
      () => worker,
      (error) => {
        // The next start tries again: the operator may have repaired it.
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
      const text = "The speech recognition did not answer";
      reject(new VoiceError("recognition_hung", text));
      void worker.kill();
    }, patience);
    try {
      return await Promise.race([worker.request(header), late]);
    } finally {
      clearTimeout(timer);
    }
  }
}
