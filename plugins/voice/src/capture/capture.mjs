// Dictation: what the operator says becomes the draft of one chat, or is sent
// there as their message. The microphone, the queue that speaks and the host
// are injected.
//
//   const dictation = new Dictation({ input, queue, host, isEnabled });
//   await dictation.start({ chat: "chat-1", mode: "push-to-talk" });
//   await dictation.stop();
//
// `push-to-talk` records from `start` to `stop`. `hands-free` finds the
// utterances by itself until `stop`. In both the operator goes first: Voice
// falls silent when a push-to-talk starts and whenever speech is heard.
//
// Text belongs to the capture it was said in. Every way out of a capture, such
// as another chat, another microphone or a switched off setting, ends it at
// once, and what is still recognized or answered for it is dropped. The host
// gets the capture and the draft revision that Voice knows with every call, and
// refuses when the operator has changed the draft meanwhile. Voice then stops
// and never tries again: the text stays with it until `stop` asks for it.
// The two calls exist since host API 1.1.

import { randomUUID } from "node:crypto";

export const MODES = Object.freeze(["push-to-talk", "hands-free"]);

const MESSAGES = {
  dictation_off: "Dictation is switched off in the settings of Voice",
  invalid_mode: "Dictation has no such mode",
  not_listening: "Voice is not listening in this chat",
  cancelled: "Dictation was stopped",
  microphone_changed: "The microphone was changed. Start dictation again",
  host_answer: "The host did not say which draft it has now",
};

/** A refusal. The message never holds anything that was said. */
export class CaptureError extends Error {
  constructor(code) {
    super(MESSAGES[code]);
    this.name = "CaptureError";
    this.code = code;
  }
}

/**
 * @typedef {{ type: "speech" | "microphone" | "end" } | { type: "partial" | "final", text: string }} Heard
 *
 * @typedef {object} Recording
 * @property {AsyncIterable<Heard>} events Ends after `end`. Throws when the
 *   recognizer or the microphone fails.
 * @property {() => void} finish Records no more, and still tells what was said.
 * @property {() => void} cancel Records no more and forgets everything.
 *
 * @typedef {object} Input
 * @property {(options: { handsFree: boolean }) => Promise<Recording>} listen
 *   Resolves once it records.
 *
 * @typedef {{ chat: string, capture: string, revision: unknown, text: string }} Dictated
 *   `revision` is null until the host has named one for this capture.
 *
 * @typedef {object} Host
 * @property {(dictated: Dictated) => Promise<{ revision: unknown }>} setDraft
 * @property {(dictated: Dictated) => Promise<{ revision: unknown }>} submit
 */

export class Dictation {
  #input;
  #queue;
  #host;
  #isEnabled;
  #onChange;
  /** The capture that goes on. Whatever belongs to another one is late. */
  #capture = null;
  /** The text of a capture that failed, until it is asked for or replaced. */
  #left = null;

  /**
   * @param {object} options
   * @param {Input} options.input
   * @param {{ stop(): Promise<void> }} options.queue
   * @param {Host} options.host
   * @param {() => boolean} options.isEnabled Asked before each start and call.
   * @param {(change: { chat: string, state: "listening" | "hearing" | "writing" | "idle" | "failed", error?: Error }) => void} [options.onChange]
   */
  constructor({ input, queue, host, isEnabled, onChange = () => {} }) {
    this.#input = input;
    this.#queue = queue;
    this.#host = host;
    this.#isEnabled = isEnabled;
    this.#onChange = onChange;
  }

  /** The chat that is listened to, or null. */
  get chat() {
    return this.#capture?.chat ?? null;
  }

  /**
   * Starts a capture, instead of any other. With `send` each utterance is sent
   * as the operator's message; otherwise the text only becomes the draft.
   */
  async start({ chat, mode = MODES[0], send = false }) {
    if (!MODES.includes(mode)) throw new CaptureError("invalid_mode");
    if (!this.#isEnabled()) throw new CaptureError("dictation_off");
    this.cancel();
    this.#left = null;
    const capture = {
      id: randomUUID(),
      chat,
      send: send === true,
      revision: null,
      /** The utterances that are complete and not sent. */
      said: [],
      partial: "",
      sent: 0,
      /** What the host has still to be told, oldest first. */
      calls: [],
      telling: null,
      recording: null,
      over: Promise.withResolvers(),
    };
    capture.over.promise.catch(() => {});
    this.#capture = capture;
    if (mode === "push-to-talk") this.#hush();
    let recording;
    try {
      recording = await this.#input.listen({
        handsFree: mode === "hands-free",
      });
    } catch (error) {
      if (this.#capture !== capture) throw new CaptureError("cancelled");
      this.#fail(capture, error);
      throw error;
    }
    if (this.#capture !== capture) {
      recording.cancel();
      throw new CaptureError("cancelled");
    }
    capture.recording = recording;
    this.#onChange({ chat, state: "listening" });
    void this.#follow(capture);
  }

  /**
   * Ends the capture and waits until what was said has reached the host. After
   * one that failed it returns the text that did not get there.
   *
   * @returns {Promise<{ delivered: boolean, sent: number, text: string }>}
   *   `text` is what was not sent: it is in the draft, or nowhere when it was
   *   not `delivered`.
   */
  async stop({ chat }) {
    const capture = this.#capture;
    if (capture?.chat === chat && capture.recording) {
      this.#onChange({ chat, state: "writing" });
      capture.recording.finish();
      return capture.over.promise;
    }
    const left = this.#left;
    if (left?.chat !== chat) throw new CaptureError("not_listening");
    this.#left = null;
    return { delivered: false, sent: left.sent, text: left.text };
  }

  /** Ends the capture at once. What was not told to the host is dropped. */
  cancel() {
    const capture = this.#capture;
    if (!capture) return;
    this.#leave(capture);
    capture.over.reject(new CaptureError("cancelled"));
    this.#onChange({ chat: capture.chat, state: "idle" });
  }

  /** The operator is in `chat` now, or in none with null. */
  switchChat(chat) {
    if (this.#capture?.chat !== chat) this.cancel();
    if (this.#left?.chat !== chat) this.#left = null;
  }

  /** `chat` is switched off or gone. */
  leaveChat(chat) {
    if (this.#capture?.chat === chat) this.cancel();
    if (this.#left?.chat === chat) this.#left = null;
  }

  /** Voice falls silent. A stop that fails is told by the utterance it cut. */
  #hush() {
    this.#queue.stop().catch(() => {});
  }

  #leave(capture) {
    this.#capture = null;
    capture.calls = [];
    capture.recording?.cancel();
  }

  #fail(capture, error) {
    if (this.#capture !== capture) return;
    const text = textOf(capture);
    const { chat, sent } = capture;
    this.#leave(capture);
    if (text) this.#left = { chat, text, sent };
    capture.over.reject(error);
    this.#onChange({ chat, state: "failed", error });
  }

  /** Nothing is waited for between two events, so speech is noticed at once. */
  async #follow(capture) {
    try {
      for await (const heard of capture.recording.events) {
        if (this.#capture !== capture) return;
        this.#take(capture, heard);
      }
      while (capture.telling) await capture.telling;
    } catch (error) {
      this.#fail(capture, error);
      return;
    }
    if (this.#capture !== capture) return;
    const { chat, sent } = capture;
    this.#capture = null;
    capture.over.resolve({ delivered: true, sent, text: textOf(capture) });
    this.#onChange({ chat, state: "idle" });
  }

  #take(capture, { type, text }) {
    if (type === "microphone") throw new CaptureError("microphone_changed");
    if (type === "speech") {
      this.#hush();
      this.#onChange({ chat: capture.chat, state: "hearing" });
    } else if (type === "partial") {
      capture.partial = text;
      this.#tell(capture, "setDraft");
    } else if (type === "final") {
      const wasShown = capture.partial !== "";
      capture.partial = "";
      if (text) capture.said.push(text);
      if (text && capture.send) this.#tell(capture, "submit", text);
      else if (text || wasShown) this.#tell(capture, "setDraft");
      this.#onChange({ chat: capture.chat, state: "listening" });
    }
  }

  /**
   * One call at a time. A draft that nobody has seen yet gives way, and one is
   * put together only when its turn comes: an utterance may be sent by then.
   */
  #tell(capture, method, text) {
    if (capture.calls.at(-1)?.method === "setDraft") capture.calls.pop();
    capture.calls.push({ method, text });
    if (capture.telling) return;
    capture.telling = this.#work(capture);
    capture.telling.catch((error) => this.#fail(capture, error));
  }

  async #work(capture) {
    while (capture.calls.length > 0) {
      if (!this.#isEnabled()) throw new CaptureError("dictation_off");
      const { method, text = textOf(capture) } = capture.calls.shift();
      const { chat, id, revision } = capture;
      const call = { chat, capture: id, revision, text };
      const answer = await this.#host[method](call);
      // The capture may be over. Its list is empty then.
      if (this.#capture !== capture) return;
      if (answer?.revision === undefined || answer.revision === null) {
        throw new CaptureError("host_answer");
      }
      capture.revision = answer.revision;
      if (method === "submit") {
        // The oldest one: they are sent in the order they were said.
        capture.said.shift();
        capture.sent += 1;
      }
    }
    // Release ownership in the same tick as the empty observation.
    capture.telling = null;
  }
}

const textOf = ({ said, partial }) =>
  [...said, partial].filter(Boolean).join(" ");
