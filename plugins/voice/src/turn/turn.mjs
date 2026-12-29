// Speaks a turn while it is being written. The filter keeps back what must not
// be heard, the speakable stage turns the rest into words, the chunker cuts them
// into sentences, and the queue has every sentence synthesized and played while
// the next ones are still to come.
//
//   const queue = new SpeechQueue({ engine, sink });
//   queue.switchChat("chat-1");
//   const turn = startTurn({ queue, chat: "chat-1", grammar, maxLength: 300 });
//   const segment = turn.openSegment({ message: "message-7", voice });
//   segment.write(bytes);
//   segment.close();
//
// Provisional: the calls follow the chat feed, whose contract is not fixed yet.
// The caller starts live turns only. A replayed one would be heard like any
// other.

import { SentenceChunker } from "../chunker/chunker.mjs";
import { createFilter } from "../filter/filter.mjs";
import { createSpeakable } from "../speakable/speakable.mjs";

/** An engine has no sound for a sentence without any of these, such as "---". */
const VOICED = /[\p{L}\p{N}]/u;

/**
 * Call it when the turn starts. Whether a message is heard is decided when it
 * begins: its chat must have the floor in the queue then.
 *
 * @param {object} options
 * @param {import("../playback/playback.mjs").SpeechQueue} options.queue
 * @param {string} options.chat
 * @param {import("../filter/filter.mjs").Grammar} options.grammar
 * @param {number} options.maxLength What the `length` of a sentence never
 *   exceeds.
 * @param {(message: string, release: () => boolean) => void} [options.onReady]
 *   Called with the first sentence of each message, and again after `hold()`.
 *   Nothing of the message is heard before `release()`, which returns false when
 *   nothing of it can be heard any more. Without `onReady` a message speaks at
 *   once.
 */
export function startTurn({ queue, chat, grammar, maxLength, onReady, planOnly = false }) {
  /** The replies of this turn in the queue, by message. */
  const replies = new Map();
  let stopped = false;

  function replyTo(message) {
    if (!replies.has(message)) {
      const held = onReady ? [] : null;
      // A manual plan must not acquire or disturb the floor before validation.
      const output = planOnly ? null : queue.openReply({ chat, message });
      const reply = {
        output, said: 0, held, cancelled: false,
        isOver: () => reply.cancelled || reply.output?.isOver() === true,
        cancel(options) {
          reply.held = null;
          reply.cancelled = true;
          return reply.output?.cancel(options) ?? Promise.resolve();
        },
      };
      replies.set(message, reply);
    }
    const reply = replies.get(message);
    // A message that begins after the stop is opened too, but over at once.
    if (stopped) reply.cancel();
    return reply;
  }

  /** The queue counts the sentences of a message through all segments. */
  function say(reply, { text, voice }) {
    const answer = reply.output.say({ index: reply.said, text, voice });
    if (answer === "queued") reply.said += 1;
  }

  /** Says it now, or keeps it until the message is released. */
  function sayOrHold(message, reply, sentence) {
    if (reply.isOver()) return;
    if (!reply.held) return say(reply, sentence);
    reply.held.push(sentence);
    if (reply.held.length > 1) return;
    onReady(message, () => {
      if (reply.isOver()) return false;
      reply.output ??= queue.openReply({ chat, message });
      const sentences = reply.held ?? [];
      reply.held = null;
      for (const held of sentences) say(reply, held);
      return !reply.isOver();
    });
  }

  return Object.freeze({
    /**
     * Opens the next segment of a message: its text up to a tool call or to the
     * end. A sentence never goes on in the next segment. `voice` goes to the
     * engine with every sentence of this one.
     */
    openSegment({ message, voice }) {
      const reply = replyTo(message);
      const filter = createFilter(grammar);
      const speakable = createSpeakable();
      const chunker = new SentenceChunker({ maxLength });
      const speak = (sentences) => {
        for (const text of sentences) {
          if (VOICED.test(text)) sayOrHold(message, reply, { text, voice });
        }
      };
      return Object.freeze({
        /** Takes the next bytes, cut anywhere. Every byte comes once, in order. */
        write(bytes) {
          if (reply.isOver()) return;
          speak(chunker.push(speakable.push(filter.push(bytes))));
        },
        /** No more text comes: the segment is complete or was cut off. */
        close() {
          if (reply.isOver()) return;
          speak(chunker.push(speakable.push(filter.end())));
          speak(chunker.push(speakable.end()));
          speak(chunker.end());
        },
      });
    },

    /**
     * The turn was stopped. Nothing of it is heard any more, whatever still
     * arrives, also when another message of it begins. Other turns speak on.
     * `queue.stop()` instead ends whatever has begun in any turn, and a message
     * that begins later is heard.
     *
     * Takes the options of `queue.stop()` and returns a promise like it does: it
     * resolves when the device is silent.
     */
    stop(options) {
      stopped = true;
      let silence = Promise.resolve();
      for (const { cancel } of replies.values()) silence = cancel(options);
      return silence;
    },

    eligible(message) {
      return !stopped && !replies.get(message)?.isOver();
    },

    /** Stops this message, including future segments, and no other one. */
    stopMessage(message, options) {
      return replyTo(message).cancel(options);
    },

    /**
     * What still comes of a message that was released waits for `onReady` and
     * `release()` again.
     */
    hold(message) {
      replyTo(message).held ??= [];
    },
  });
}
