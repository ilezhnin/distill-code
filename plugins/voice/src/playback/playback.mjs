// Speaks replies in order, one utterance at a time. While one plays, the next
// ones are synthesized. The engine and the sink are injected: there is no
// device, clock or file in here. Which chat may speak, when speech stops and
// how a chat is left are the caller's decisions. A device needs one queue for
// all chats: that is what keeps two of them from speaking together.
//
//   const speech = new SpeechQueue({ engine, sink, onChange });
//   speech.switchChat("chat-1");
//   const reply = speech.openReply({ chat: "chat-1", message: "message-7" });
//   reply.say({ index: 0, text: "First sentence.", voice });
//
// An utterance is `queued`, `synthesizing`, `playing` and then one of `spoken`,
// `interrupted`, `failed` or, when nothing of it was played, `cancelled`. When
// the device is lost, what waits behind goes back to `queued`.

/**
 * @typedef {object} Engine
 * @property {(request: { text: string, voice: unknown }, options: { signal: AbortSignal }) => AsyncIterable<unknown>} synthesize
 *   Yields the audio of one utterance in one or more chunks. A chunk can wait
 *   for its turn, so its memory must not be used again. Calls come one at a time,
 *   except that an aborted call is not waited for: what it still yields is
 *   dropped.
 */

/**
 * A `write` or `drain` that rejects means that the device is lost. That
 * utterance has failed and is not repeated; after a `stop` the next one tries
 * again. A sink can also wait for a device in `write`, but the utterance counts
 * as playing meanwhile.
 *
 * @typedef {object} Sink
 * @property {(chunk: unknown) => Promise<void>} write
 *   Resolves when the sink can take more.
 * @property {() => Promise<void>} drain
 *   Resolves when everything written has been heard.
 * @property {(options: { fade: boolean }) => Promise<number>} stop
 *   Drops what has not been heard and resolves once the device is silent, to the
 *   milliseconds heard since the last `drain` or `stop`. Nothing is written
 *   before that. A `write` or `drain` that is still pending may settle in any
 *   way or never.
 */

/**
 * @typedef {object} Change
 * @property {string} chat
 * @property {string} message
 * @property {number} index
 * @property {string} state
 * @property {number} [position] Of an `interrupted` utterance: what `stop` said.
 * @property {"engine" | "sink"} [cause] Of a `failed` utterance.
 * @property {unknown} [error] Of a `failed` utterance, or of an `interrupted`
 *   one that the sink could not stop.
 */

/**
 * `code` is "invalid-input", "closed", "index-gap" or "index-conflict". The
 * message never holds the text of a reply, so it cannot carry it into a log.
 */
export class PlaybackError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PlaybackError";
    this.code = code;
  }
}

function check(valid, message) {
  if (!valid) throw new PlaybackError("invalid-input", message);
}

const isId = (value) => typeof value === "string" && value !== "";
const isIndex = (value) => Number.isSafeInteger(value) && value >= 0;

function readFade({ fade = false } = {}) {
  check(typeof fade === "boolean", "fade must be true or false.");
  return fade;
}

/** A copy, so that nothing the caller learns later can change a queued one. */
function copyVoice(voice) {
  try {
    return structuredClone(voice);
  } catch {
    throw new PlaybackError("invalid-input", "voice must be plain data.");
  }
}

export class SpeechQueue {
  #engine;
  #sink;
  #onChange;
  #ahead;
  #chat = null;
  #closed = false;
  /** Rises when everything opened so far is over. Older replies stay silent. */
  #generation = 0;
  /** The utterances that are not over, in speaking order. */
  #queue = [];
  /** The synthesis that the engine is working on. */
  #running = null;
  /** Pending while the sink is being stopped. Nothing is written until then. */
  #stopping = null;
  /** The utterance that this stop cuts off. */
  #cutOff = null;

  /**
   * @param {object} options
   * @param {Engine} options.engine
   * @param {Sink} options.sink
   * @param {(change: Change) => void} [options.onChange] Called in the order of
   *   the changes, after the call that caused one has returned.
   * @param {number} [options.ahead] How many utterances behind the first one may
   *   be synthesized before their turn.
   */
  constructor({ engine, sink, onChange, ahead = 2 } = {}) {
    check(
      typeof engine?.synthesize === "function",
      "The engine needs synthesize().",
    );
    for (const method of ["write", "drain", "stop"]) {
      check(
        typeof sink?.[method] === "function",
        `The sink needs ${method}().`,
      );
    }
    check(
      onChange === undefined || typeof onChange === "function",
      "onChange must be a function.",
    );
    check(isIndex(ahead), "ahead must be a whole number from 0.");
    this.#engine = engine;
    this.#sink = sink;
    this.#onChange = onChange;
    this.#ahead = ahead;
  }

  /**
   * Gives the floor to `chat`, or to no chat with `null`. Everything of the chat
   * that had it is over, except that `finishSentence` lets the playing utterance
   * reach its end. A chat that already has the floor just keeps speaking.
   *
   * This, `stop`, `cancel` and `close` act at once: nothing they ended is written
   * to the sink any more. They return a promise that resolves when nothing they
   * ended can be heard either, and rejects when the sink could not stop.
   */
  switchChat(chat, { finishSentence = false } = {}) {
    check(chat === null || isId(chat), "chat must be an id or null.");
    check(
      typeof finishSentence === "boolean",
      "finishSentence must be true or false.",
    );
    this.#assertOpen();
    if (chat === this.#chat) return this.#silence();
    this.#chat = chat;
    this.#generation += 1;
    return this.#end(
      (utterance) => !(finishSentence && utterance.state === "playing"),
    );
  }

  /**
   * Starts one reading of a message. Open it when the message begins: a reply
   * that was opened before a `stop` or a `switchChat`, or while another chat had
   * the floor, is never heard afterwards. To read a message again, open it again.
   */
  openReply({ chat, message } = {}) {
    check(isId(chat), "chat must be an id.");
    check(isId(message), "message must be an id.");
    this.#assertOpen();
    const reply = {
      chat,
      message,
      hasFloor: chat === this.#chat,
      cancelled: false,
      generation: this.#generation,
      texts: [],
    };
    return Object.freeze({
      /**
       * Adds the next utterance. `index` counts them from 0 without a gap.
       * Returns "queued", "duplicate" for one that was said before, "cancelled"
       * when the reply is over, or "no-floor" when it began in a chat that did
       * not have the floor. Only "queued" utterances are spoken.
       */
      say: (utterance) => this.#say(reply, utterance),
      /** Ends this reply alone. What is still to come of it stays silent. */
      cancel: (options) => {
        const fade = readFade(options);
        reply.cancelled = true;
        reply.texts.length = 0;
        return this.#end((utterance) => utterance.reply === reply, fade);
      },
      /** Whether nothing more of it can be heard, whatever is said. */
      isOver: () => !reply.hasFloor || this.#isCancelled(reply),
    });
  }

  /** Ends every reply that has been opened. One that is opened later speaks. */
  stop(options) {
    const fade = readFade(options);
    this.#generation += 1;
    return this.#end(() => true, fade);
  }

  /**
   * Stops for good. The engine and the sink are not called any more, except to
   * stop what is playing. They belong to the caller, who releases them.
   */
  close() {
    this.#closed = true;
    this.#chat = null;
    return this.stop();
  }

  /** What is not over yet, in speaking order: for a status or a backlog limit. */
  snapshot() {
    const cutOff = this.#cutOff ? [this.#cutOff] : [];
    return {
      chat: this.#chat,
      /** The sink was told to stop and has not said yet that it is silent. */
      stopping: this.#stopping !== null,
      utterances: [...cutOff, ...this.#queue].map(
        ({ reply: { chat, message }, index, text, state }) => ({
          chat,
          message,
          index,
          text,
          state,
        }),
      ),
    };
  }

  #assertOpen() {
    if (this.#closed) {
      throw new PlaybackError("closed", "The speech queue is closed.");
    }
  }

  #isCancelled({ cancelled, generation }) {
    return cancelled || generation !== this.#generation;
  }

  #say(reply, { index, text, voice } = {}) {
    check(isIndex(index), "index must be a whole number from 0.");
    check(
      typeof text === "string" && text.trim() !== "",
      "text must hold something to say.",
    );
    if (!reply.hasFloor) return "no-floor";
    if (this.#isCancelled(reply)) return "cancelled";
    const next = reply.texts.length;
    if (index < next) {
      if (reply.texts[index] === text) return "duplicate";
      throw new PlaybackError(
        "index-conflict",
        `Utterance ${index} was said before with another text.`,
      );
    }
    if (index > next) {
      throw new PlaybackError(
        "index-gap",
        `Utterance ${next} comes next, not ${index}.`,
      );
    }
    const utterance = {
      reply,
      index,
      text,
      voice: copyVoice(voice),
      state: "queued",
      synthesis: null,
    };
    reply.texts.push(text);
    this.#queue.push(utterance);
    this.#change(utterance, "queued");
    this.#pump();
    return "queued";
  }

  /** Starts whatever can start now. */
  #pump() {
    if (!this.#running) {
      const next = this.#queue
        .slice(0, this.#ahead + 1)
        .find((utterance) => !utterance.synthesis);
      if (next) this.#synthesize(next);
    }
    const [first] = this.#queue;
    if (this.#stopping || !first || first.state === "playing") return;
    if (first.synthesis?.chunks.length > 0) this.#play(first);
  }

  /**
   * One attempt to make the audio. It counts only while it is the utterance's
   * `synthesis`: every late answer finds that it no longer is.
   */
  async #synthesize(utterance) {
    const { text, voice } = utterance;
    const controller = new AbortController();
    const synthesis = {
      controller,
      chunks: [],
      done: false,
      failure: null,
      news: Promise.withResolvers(),
    };
    const tell = () => {
      synthesis.news.resolve();
      synthesis.news = Promise.withResolvers();
    };
    utterance.synthesis = synthesis;
    this.#running = synthesis;
    this.#change(utterance, "synthesizing");
    let empty = true;
    try {
      const audio = this.#engine.synthesize(
        { text, voice },
        { signal: controller.signal },
      );
      if (typeof audio?.[Symbol.asyncIterator] !== "function") {
        throw new TypeError("synthesize() must return an async iterable.");
      }
      for await (const chunk of audio) {
        if (utterance.synthesis !== synthesis) return;
        empty = false;
        synthesis.chunks.push(chunk);
        tell();
        this.#pump();
      }
      if (empty) throw new Error("The engine returned no audio.");
    } catch (error) {
      synthesis.failure = { cause: "engine", error };
    }
    if (utterance.synthesis !== synthesis) return;
    synthesis.done = true;
    this.#running = null;
    if (synthesis.failure && utterance.state !== "playing") {
      this.#finish(utterance, "failed", synthesis.failure);
    }
    tell();
    this.#pump();
  }

  /** Hands the audio over. Nothing can run between a check and the next write. */
  async #play(utterance) {
    const { synthesis } = utterance;
    const { chunks } = synthesis;
    this.#change(utterance, "playing");
    try {
      while (chunks.length > 0 || !synthesis.done) {
        if (chunks.length > 0) await this.#sink.write(chunks.shift());
        else await synthesis.news.promise;
        if (utterance.synthesis !== synthesis) return;
      }
      await this.#sink.drain();
    } catch (error) {
      if (utterance.synthesis === synthesis) this.#loseDevice(utterance, error);
      return;
    }
    if (utterance.synthesis !== synthesis) return;
    // When the engine failed half way, what it had made was still played.
    if (synthesis.failure) this.#finish(utterance, "failed", synthesis.failure);
    else this.#finish(utterance, "spoken");
    this.#pump();
  }

  /** What waits behind keeps its place, but its audio is made again. */
  #loseDevice(utterance, error) {
    this.#discard(utterance);
    this.#finish(utterance, "failed", { cause: "sink", error });
    for (const waiting of this.#queue) {
      if (!waiting.synthesis) continue;
      this.#discard(waiting);
      this.#change(waiting, "queued");
    }
    this.#stopSink(false);
    this.#pump();
  }

  /** Ends the utterances that `isOver` picks. */
  #end(isOver, fade = false) {
    const ended = this.#queue.filter(isOver);
    this.#queue = this.#queue.filter((utterance) => !isOver(utterance));
    if (ended[0]?.state === "playing") {
      this.#cutOff = ended.shift();
      this.#stopSink(fade);
      this.#discard(this.#cutOff);
    }
    for (const utterance of ended) {
      this.#discard(utterance);
      this.#change(utterance, "cancelled");
    }
    this.#pump();
    return this.#silence();
  }

  /** Voids an attempt: whatever the engine or the sink still answers is late. */
  #discard(utterance) {
    const { synthesis } = utterance;
    utterance.synthesis = null;
    if (!synthesis || synthesis.done) return;
    this.#running = null;
    synthesis.controller.abort();
  }

  #stopSink(fade) {
    const settle = (details) => {
      const cutOff = this.#cutOff;
      this.#cutOff = null;
      this.#stopping = null;
      if (cutOff) this.#change(cutOff, "interrupted", details);
      this.#pump();
    };
    // The async function turns an error that `stop` throws into a rejection.
    this.#stopping = (async () => this.#sink.stop({ fade }))().then(
      (position) => settle({ position }),
      (error) => {
        settle({ error });
        throw error;
      },
    );
    // A caller may ignore the promise: `interrupted` reports the error too, and
    // after a lost device `failed` has already said what is wrong.
    this.#stopping.catch(() => {});
  }

  #silence() {
    return this.#stopping ?? Promise.resolve();
  }

  #finish(utterance, state, details) {
    this.#queue = this.#queue.filter((other) => other !== utterance);
    this.#change(utterance, state, details);
  }

  #change(utterance, state, details) {
    utterance.state = state;
    if (!this.#onChange) return;
    const {
      reply: { chat, message },
      index,
    } = utterance;
    const change = Object.freeze({ chat, message, index, state, ...details });
    // Later, so that what the listener calls or throws cannot disturb the queue.
    queueMicrotask(() => this.#onChange(change));
  }
}
