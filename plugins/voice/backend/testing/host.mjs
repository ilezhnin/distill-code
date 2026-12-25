// The host's end of the pipe, for tests. It is as strict as the real one: each
// line has to be one message, and whatever is not expected fails the test.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { decode } from "../rpc.mjs";

export class TestHost {
  /** What the plugin asked for: [method, params]. */
  calls = [];
  /** Answers by method. One that throws an object answers with that error. */
  serve = {
    "ui.setState": ({ contribution, active, generation }) => {
      if (contribution !== "speak" || !active) return null;
      if (generation !== undefined) return null;
      this.lastGeneration += 1;
      return { generation: this.lastGeneration };
    },
  };
  /** The id of the last call by method. */
  ids = new Map();
  /** The number of the last run that the plugin has started by itself. */
  lastGeneration = 100;
  #write;
  #waiting = new Map();
  #last = 0;
  #partial = "";

  /** @param {(line: string) => void} write */
  constructor(write) {
    this.#write = write;
  }

  request(method, params = {}) {
    this.#last += 1;
    const id = this.#last;
    const { promise, resolve, reject } = Promise.withResolvers();
    this.#waiting.set(id, { resolve, reject });
    this.send({ id, method, params });
    return Object.assign(promise, { id });
  }

  /** An answer to a request that the test writes itself. */
  expect(id) {
    this.#waiting.set(id, { resolve() {}, reject() {} });
  }

  send(message) {
    this.#write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  /** Tells what needs no answer, and waits until the plugin has read it. */
  async notify(method, params) {
    this.send({ method, params });
    await this.request("ping");
  }

  /** An event of the chat feed. */
  event(kind, params) {
    return this.notify("chat.event", { ...params, kind });
  }

  receive(bytes) {
    this.#partial += bytes;
    const lines = this.#partial.split("\n");
    this.#partial = lines.pop();
    for (const line of lines) this.#read(line);
  }

  #read(line) {
    const message = decode(Buffer.from(line));
    assert.ok(message, `not a message: ${line}`);
    if (message.kind === "response") {
      const waiting = this.#waiting.get(message.id);
      assert.ok(waiting, `an answer nobody waits for: ${line}`);
      this.#waiting.delete(message.id);
      if (message.error) waiting.reject(message.error);
      else waiting.resolve(message.result);
      return;
    }
    assert.equal(message.kind, "request", line);
    const { id, method, params } = message;
    for (const claim of ["pluginId", "plugin", "principal", "origin", "epoch"])
      assert.ok(!Object.hasOwn(params, claim), `${method} claims ${claim}`);
    this.calls.push([method, params]);
    this.ids.set(method, id);
    assert.ok(this.serve[method], `unexpected call ${method}`);
    Promise.resolve()
      .then(() => this.serve[method](params))
      .then(
        (result) => this.send({ id, result }),
        (error) => this.send({ id, error }),
      );
  }

  #shown(isRun) {
    return this.calls
      .filter(
        ([method, { contribution }]) =>
          method === "ui.setState" && (contribution === "speak") === isRun,
      )
      .map(([, params]) => params);
  }

  /** The states the plugin showed for a chat, oldest first. */
  states(chat) {
    return this.#shown(false)
      .filter((state) => state.chat === chat)
      .map(({ visible, text }) => (visible ? text : null));
  }

  /**
   * What the plugin told about its readings, oldest first: "+17" for one that
   * runs, "-17" for one that has ended, "+" for one it asks a number for.
   */
  runs() {
    return this.#shown(true).map(
      ({ active, generation = "" }) => `${active ? "+" : "-"}${generation}`,
    );
  }
}

/** Starts a backend like the host does. */
export function startBackend(entry) {
  const child = spawn(process.execPath, [entry], { windowsHide: true });
  const host = new TestHost((line) => child.stdin.write(line));
  let errors = "";
  child.stdout.setEncoding("utf8").on("data", (text) => host.receive(text));
  child.stderr.setEncoding("utf8").on("data", (text) => {
    errors += text;
  });
  const exited = new Promise((resolve) => child.on("exit", resolve));
  return {
    child,
    host,
    exited,
    errors: () => errors,
    /** What the stub device noted. */
    notes: () =>
      errors
        .split("\n")
        .filter((line) => line.startsWith("{"))
        .map((line) => JSON.parse(line)),
  };
}

export const STUB = fileURLToPath(
  new URL("./stub-backend.mjs", import.meta.url),
);

export async function until(holds, what, limit = 5000) {
  const end = Date.now() + limit;
  while (!holds()) {
    assert.ok(Date.now() < end, `waited too long for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
