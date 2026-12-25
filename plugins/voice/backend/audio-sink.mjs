// Plays 16-bit mono PCM on the default Windows device. A process of its own
// does it, so that a stop never waits for the engine.

import { fileURLToPath } from "node:url";

import { VoiceError } from "./errors.mjs";
import { pythonOf } from "./tts-nano-adapter.mjs";
import { Worker } from "./worker.mjs";

/** A player that has not stopped by then is ended: that is silent as well. */
const STOP_MS = 400;

/** @implements {import("../src/playback/playback.mjs").Sink} */
export class WaveSink {
  #command;
  #startWorker;
  #patience;
  #worker = null;

  /**
   * @param {object} options
   * @param {string} options.baseDir The folder that holds the speech runtime.
   * @param {(options: { name: string, command: string, args: string[] }) => Worker} [options.startWorker]
   *   Tests pass a stand-in.
   */
  constructor({
    baseDir,
    startWorker = (options) => new Worker(options),
    patience = STOP_MS,
  }) {
    this.#command = pythonOf(baseDir);
    this.#startWorker = startWorker;
    this.#patience = patience;
  }

  /** Resolves when less than half a second is left to play. */
  async write({ pcm, rate }) {
    if (!this.#worker || this.#worker.ended) {
      this.#worker = this.#startWorker({
        name: "The sound player",
        command: this.#command,
        args: [
          "-I",
          fileURLToPath(new URL("./audio_sink_worker.py", import.meta.url)),
        ],
      });
    }
    await this.#worker.request({ op: "write", rate }, pcm);
  }

  async drain() {
    await this.#worker.request({ op: "drain" });
  }

  async stop({ fade }) {
    const worker = this.#worker;
    if (!worker || worker.ended) return 0;
    const { promise: late, reject } = Promise.withResolvers();
    const timer = setTimeout(async () => {
      await worker.kill();
      const text = "The sound player did not stop and was ended";
      reject(new VoiceError("player_hung", text));
    }, this.#patience);
    // The kill also fails the request, with a less exact reason.
    const answer = worker.request({ op: "stop", fade });
    try {
      const { header } = await Promise.race([
        answer.catch((error) => (worker.ended ? late : Promise.reject(error))),
        late,
      ]);
      return header.ms;
    } finally {
      clearTimeout(timer);
    }
  }

  async close() {
    const worker = this.#worker;
    this.#worker = null;
    await worker?.close();
  }
}
