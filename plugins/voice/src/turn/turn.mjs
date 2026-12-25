// Speaks a turn while it is being written. The filter keeps back what must not
// be heard, the chunker cuts the rest into sentences, and the queue has every
// sentence synthesized and played while the next ones are still to come.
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
 */
export function startTurn({ queue, chat, grammar, maxLength }) {
  /** The replies of this turn in the queue, by message. */
  const replies = new Map();
  let stopped = false;

  function replyTo(message) {
    if (!replies.has(message)) {
      replies.set(message, { ...queue.openReply({ chat, message }), said: 0 });
    }
    const reply = replies.get(message);
    // A message that begins after the stop is opened too, but over at once.
    if (stopped) reply.cancel();
    return reply;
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
      const chunker = new SentenceChunker({ maxLength });
      const speak = (sentences) => {
        for (const text of sentences) {
          if (!VOICED.test(text)) continue;
          // The queue counts the sentences of a message through all segments.
          const answer = reply.say({ index: reply.said, text, voice });
          if (answer === "queued") reply.said += 1;
        }
      };
      return Object.freeze({
        /** Takes the next bytes, cut anywhere. Every byte comes once, in order. */
        write(bytes) {
          speak(chunker.push(filter.push(bytes)));
        },
        /** No more text comes: the segment is complete or was cut off. */
        close() {
          speak(chunker.push(filter.end()));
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
     * Returns a promise like that of `queue.stop()`: it resolves when the device
     * is silent.
     */
    stop() {
      stopped = true;
      let silence = Promise.resolve();
      for (const { cancel } of replies.values()) silence = cancel();
      return silence;
    },
  });
}
