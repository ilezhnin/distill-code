// A helper process that stays up and answers requests. In both directions a
// message is one line of JSON and then as many raw bytes as its `bytes` says.
// It ends when its stdin closes, so it cannot outlive this process.

import { spawn } from "node:child_process";

import { VoiceError } from "./errors.mjs";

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
    this.#child = spawn(command, args, {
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
