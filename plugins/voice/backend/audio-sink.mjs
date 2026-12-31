// Plays 16-bit mono PCM on the default Windows device. A process of its own
// does it, so that a stop never waits for the engine.

import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { VoiceError } from "./errors.mjs";
import { Worker } from "./worker.mjs";

/** A player that has not stopped by then is ended: that is silent as well. */
const STOP_MS = 400;

/** @implements {import("../src/playback/playback.mjs").Sink} */
export class WaveSink {
  #command;
  #rate;
  #verify;
  #epoch = 0;
  #probes = new Set();
  #startWorker;
  #patience;
  #worker = null;

  /**
   * @param {object} options
   * @param {string} options.command The selected engine interpreter.
   * @param {(options: { name: string, command: string, args: string[] }) => Worker} [options.startWorker]
   *   Tests pass a stand-in.
   */
  constructor({
    command,
    rate = 24000,
    verify,
    startWorker = (options) => new Worker(options),
    patience = STOP_MS,
  }) {
    if (!isAbsolute(command)) throw new TypeError("Expected an absolute player command");
    this.#command = command;
    this.#rate = rate;
    this.#verify = verify;
    this.#startWorker = startWorker;
    this.#patience = patience;
  }

  async #open(temporary, rate) {
    const epoch = this.#epoch;
    await this.#verify?.();
    if (epoch !== this.#epoch) throw new VoiceError("cancelled", "Playback cancelled");
    const worker = this.#startWorker({
      name: "The sound player",
      command: this.#command,
      args: [
        // The player uses only the standard library. Skip site initialization
        // and engine package startup hooks inside the device probe deadline.
        "-I", "-B", "-S",
        fileURLToPath(new URL("./audio_sink_worker.py", import.meta.url)),
      ],
    });
    this.#probes.add(worker);
    const { promise, reject } = Promise.withResolvers();
    const timer = setTimeout(() => reject(new VoiceError("player_hung",
      "The sound player did not answer. Check the output device.")), 1500);
    try {
      const { header } = await Promise.race([worker.request({ op: "probe", rate }), promise]);
      if (header.player !== true || typeof header.python !== "string" ||
          resolve(header.python).toLowerCase() !== resolve(this.#command).toLowerCase())
        throw new VoiceError("player_unavailable", "The selected sound player did not start");
      if (epoch !== this.#epoch) throw new VoiceError("cancelled", "Playback cancelled");
      if (!temporary) this.#worker = worker;
    } finally {
      clearTimeout(timer);
      this.#probes.delete(worker);
      if (this.#worker !== worker) await worker.close();
    }
  }

  probe() {
    return this.#open(true, this.#rate);
  }

  /** Resolves when less than half a second is left to play. */
  async write({ pcm, rate }) {
    if (!this.#worker || this.#worker.ended) {
      const epoch = this.#epoch;
      await this.#open(false, rate);
      if (epoch !== this.#epoch) return;
    }
    await this.#worker.request({ op: "write", rate }, pcm);
  }

  async drain() {
    await this.#worker.request({ op: "drain" });
  }

  async stop({ fade }) {
    this.#epoch++;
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
    this.#epoch++;
    const worker = this.#worker;
    this.#worker = null;
    await Promise.all([worker?.close(), ...Array.from(this.#probes, (probe) => probe.kill())]);
  }
}
