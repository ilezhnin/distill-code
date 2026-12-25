// The plugin's end of the pipe: JSON-RPC 2.0, one message per line, with the
// rules of the host's own end (`plugin_host/rpc.rs` and `broker.rs`). A request
// is answered once. The host's notices and `$/cancel` have no id and get no
// answer, and neither does a line that is no message: two sides could otherwise
// go on refusing each other forever.

import { VoiceError } from "./errors.mjs";

const CANCEL = "$/cancel";
/** What the host tells without waiting for an answer. */
const NOTICES = new Set(["chat.event", "settings.changed", "chat.revoked"]);
/** A whole reply can arrive in one line, so this is above the host's own bound. */
const MAX_LINE_BYTES = 8 * 1024 * 1024;
const NUMBERS = { unknown_method: -32601, invalid_params: -32602 };
const REFUSED = -32000;
const MEMBERS = new Set([
  "jsonrpc",
  "id",
  "method",
  "params",
  "result",
  "error",
]);

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const isId = (id) =>
  (Number.isSafeInteger(id) && id >= 0) ||
  (typeof id === "string" && Buffer.byteLength(id) <= 64);
const isError = (error) =>
  isObject(error) &&
  Number.isSafeInteger(error.code) &&
  typeof error.message === "string";

/** One line as a message, or null. The reason is never given: it would quote. */
export function decode(line) {
  let message;
  try {
    message = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(line),
    );
  } catch {
    return null;
  }
  if (!isObject(message) || message.jsonrpc !== "2.0") return null;
  if (!Object.keys(message).every((key) => MEMBERS.has(key))) return null;
  const has = (key) => Object.hasOwn(message, key);
  if (has("id") && !isId(message.id)) return null;
  if (has("method")) {
    if (typeof message.method !== "string") return null;
    if (has("result") || has("error")) return null;
    if (has("params") && !isObject(message.params)) return null;
    const { id, method, params = {} } = message;
    return { kind: has("id") ? "request" : "notification", id, method, params };
  }
  if (!has("id") || has("params") || has("result") === has("error"))
    return null;
  if (has("error") && !isError(message.error)) return null;
  return { kind: "response", ...message };
}

/**
 * @param {object} options
 * @param {import("node:stream").Readable} options.input
 * @param {import("node:stream").Writable} options.output
 * @param {(method: string, params: object, signal: AbortSignal) => unknown} options.handle
 *   Called for each request and notice in the order they came, before the next
 *   line is read. What it returns or throws, also later, is the answer.
 * @param {() => void} options.onLost The host is gone, or the pipe is unusable.
 * @param {(code: string) => void} options.log Gets codes only.
 */
export function connect({ input, output, handle, onLost, log }) {
  /** The host's requests that are not answered yet. */
  const received = new Map();
  /** Our own requests that are not answered yet. */
  const sent = new Map();
  let partial = [];
  let size = 0;
  let last = 0;
  let lost = false;

  const send = (message) => {
    if (!lost)
      output.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  };

  function lose() {
    if (lost) return;
    lost = true;
    for (const { reject } of sent.values()) {
      reject(new VoiceError("host_gone", "The host is gone"));
    }
    sent.clear();
    for (const controller of received.values()) controller.abort();
    onLost();
  }

  function refuse(id, error) {
    const known = error instanceof VoiceError;
    // Another error could quote a reply. Its class is enough to find it.
    if (!known) log(`internal ${error?.name ?? typeof error}`);
    const code = known ? error.code : "internal";
    const message = known ? error.message : "Voice failed unexpectedly";
    const number = NUMBERS[code] ?? (known ? REFUSED : -32603);
    send({ id, error: { code: number, message, data: { code } } });
  }

  async function answer({ id, method, params }) {
    if (received.has(id)) return log("duplicate_id");
    const controller = new AbortController();
    received.set(id, controller);
    /** False when the host withdrew the request: that was its answer. */
    const settle = () => received.get(id) === controller && received.delete(id);
    try {
      const result = await handle(method, params, controller.signal);
      if (settle()) send({ id, result: result ?? null });
    } catch (error) {
      if (settle()) refuse(id, error);
    }
  }

  async function take({ method, params }) {
    try {
      await handle(method, params, new AbortController().signal);
    } catch (error) {
      const known = error instanceof VoiceError;
      log(`${method} ${known ? error.code : `internal ${error?.name}`}`);
    }
  }

  function read(line) {
    const message = decode(line);
    if (!message) return log("malformed");
    if (message.kind === "request") return void answer(message);
    if (message.kind === "notification") {
      if (NOTICES.has(message.method)) return void take(message);
      if (message.method !== CANCEL) return log("request_required");
      const { id } = message.params;
      const controller = received.get(id);
      if (!controller) return log("not_open");
      received.delete(id);
      controller.abort();
      return refuse(
        id,
        new VoiceError("cancelled", "The request was cancelled"),
      );
    }
    const call = sent.get(message.id);
    if (!call) return log("not_open");
    sent.delete(message.id);
    if (!Object.hasOwn(message, "error")) {
      try {
        call.onResult?.(message.result);
      } catch (error) {
        return call.reject(error);
      }
      return call.resolve(message.result);
    }
    const { data, message: text } = message.error;
    const code = typeof data?.code === "string" ? data.code : "host_refused";
    call.reject(new VoiceError(code, text));
  }

  input.on("data", (bytes) => {
    let rest = bytes;
    while (!lost) {
      const end = rest.indexOf(10);
      const piece = end < 0 ? rest : rest.subarray(0, end);
      size += piece.length;
      if (size > MAX_LINE_BYTES) {
        log("line_too_long");
        return lose();
      }
      partial.push(piece);
      if (end < 0) return;
      const line = Buffer.concat(partial);
      partial = [];
      size = 0;
      rest = rest.subarray(end + 1);
      if (line.toString("latin1").trim() !== "") read(line);
    }
  });
  for (const event of ["end", "close", "error"]) input.on(event, lose);
  output.on("error", lose);

  return Object.freeze({
    /**
     * Asks the host. Rejects with a `VoiceError` that has the host's code.
     * `onResult` gets the answer while it is read, before the next line is
     * handled. Behind an `await` it is too late for what must be known by then:
     * the answer and the next line can arrive in one piece.
     *
     * @param {string} method
     * @param {object} params
     * @param {{ onResult?: (result: unknown) => void }} [options]
     */
    call(method, params, { onResult } = {}) {
      if (lost) {
        return Promise.reject(new VoiceError("host_gone", "The host is gone"));
      }
      last += 1;
      const id = last;
      const { promise, resolve, reject } = Promise.withResolvers();
      sent.set(id, { resolve, reject, onResult });
      send({ id, method, params });
      return promise;
    },
  });
}
