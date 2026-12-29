// The history of one companion: what was said, what is remembered, and what of
// it a model may be told. It joins the ledger, the memory book and the identity
// checks, and keeps the rules that none of them can keep alone:
//
// - A memory holds only while the words that it rests on are still in the chat.
//   After an edit there the new text has to be read again.
// - What the operator corrects or revokes does not come back as recent history.
//   The messages that the memory rests on are withheld, and with them every
//   reply of their turns, because it answers them. What else such a message says
//   can still be remembered, until its text changes.
// - Nothing of this is saved. It is worked out from the ledger and the book each
//   time, so no replay can undo it, not even one into an empty ledger.
//
//   let history = new CompanionHistory(id);
//   history = history.record(exchanges); // live or replayed
//   const { text, items } = history.context({
//     companions,
//     personas,
//     provider: "provider-a",
//     account: "account-1",
//     limit: 8000,
//   });
//   history = history.remember({
//     id: "m1",
//     author: "companion",
//     kind: "fact",
//     text: "The cat is called Murka.",
//     sources: [{ ...items[0].source, end: 22 }],
//   });
//   // The operator edits it.
//   history = history.correct(
//     {
//       id: "m2",
//       author: "operator",
//       kind: "fact",
//       text: "The cat is called Barsik.",
//       sources: [],
//       replaces: ["m1"],
//     },
//     { messages: exposedReplies },
//   );
//   const saved = JSON.stringify(history);
//   history = CompanionHistory.open(JSON.parse(saved));
//
// A history is a value: every change returns a new one, and a refused change
// changes nothing. As in the modules below it, the caller vouches for whoever
// asks and for the author it names.

import { createHash } from "node:crypto";
import {
  addCompanion,
  requireDisclosure,
  requirePersona,
} from "../identity/identity.mjs";
import {
  createLedger,
  recordExchanges,
  restoreLedger,
} from "../ledger/ledger.mjs";
import { MemoryBook, MemoryError } from "../memory/memory-book.mjs";

/**
 * A message, by its names in the ledger.
 * @typedef {{ lineage: string, turn: string, messageId: string }} Place
 *
 * What a memory can rest on. `session` is the lineage and `turn` is
 * "<turn>/<message id>/<SHA-256 of the text>", with every part escaped as in a
 * URL. An edited message is another turn, as the memory book asks.
 * @typedef {import("../memory/memory-book.mjs").Source} Source
 *
 * One line of a context: a message with its whole text as a source, or a memory
 * with the sources it rests on.
 * @typedef {(Place & { source: Source }) | { memory: string, sources: readonly Source[] }} Item
 */

const VERSION = 1;

const invalid = (field) => new MemoryError("invalid_input", { field });

/** Names a whole message, whatever its text is or will be. */
function markOf(place) {
  const [session, turn, message] = ["lineage", "turn", "messageId"].map(
    (field) => {
      const id = place?.[field];
      // A misspelt field would name no message, and nobody would notice.
      if (typeof id !== "string" || id === "") throw invalid(field);
      return encodeURIComponent(id);
    },
  );
  return { session, turn: `${turn}/${message}` };
}

function marksOf(messages) {
  if (!Array.isArray(messages)) throw invalid("messages");
  return messages.map(markOf);
}

/** Names the text that a message has now, from its start to its end. */
function passageOf(place, text) {
  const { session, turn } = markOf(place);
  const version = createHash("sha256").update(text).digest("base64url");
  return { session, turn: `${turn}/${version}`, start: 0, end: text.length };
}

// No part of a name holds a "/", because it is escaped.
const textKey = ({ session, turn }) => `${session}/${turn}`;
const messageKey = ({ session, turn }) =>
  [session, ...turn.split("/", 2)].join("/");

/** One line of a context. JSON keeps a text from posing as the next line. */
function toEntry(record, item) {
  const line = JSON.stringify(record);
  return Object.freeze({
    line, item: Object.freeze(item), author: record.author, said: record.memory ?? record.text,
    size: Buffer.byteLength(line) + 1, chars: [...line].length,
    wire: Buffer.byteLength(JSON.stringify(line)) - 2,
  });
}

const sizeOf = (entries) => entries.reduce((sum, { size }) => sum + size, 0);

/** The newest groups of entries that fit, without a gap between them. */
function newestThatFit(groups, limit) {
  let first = groups.length;
  let left = limit;
  while (first > 0) {
    left -= groups[first - 1].size;
    if (left < 0) break;
    first -= 1;
  }
  return groups.slice(first);
}

export class CompanionHistory {
  #id;
  #ledger = createLedger();
  #book = new MemoryBook();

  /**
   * An empty history. A saved one comes from `open`, which checks it.
   * @param {string} id The companion's id.
   */
  constructor(id) {
    const [companion] = addCompanion([], { id }); // Checks the id.
    this.#id = companion.id;
  }

  /**
   * Opens what `toJSON` returned. A damaged one is refused as a whole. With an
   * empty ledger in it, a replay of all turns brings back what is not revoked.
   */
  static open(saved) {
    const { version, companion, ledger, memories, ...unknown } = saved ?? {};
    if (version !== VERSION) throw new MemoryError("unsupported_version");
    for (const field of Object.keys(unknown)) throw invalid(field);
    return new CompanionHistory(companion).#with(
      restoreLedger(ledger),
      MemoryBook.open(memories),
    );
  }

  #with(ledger, book) {
    const next = new CompanionHistory(this.#id);
    next.#ledger = ledger;
    next.#book = book;
    return next;
  }

  /**
   * Records turns that have ended, live and replayed alike. The history itself
   * comes back when they bring nothing new.
   * @param {readonly import("../ledger/ledger.mjs").Exchange[]} exchanges
   */
  record(exchanges) {
    const { ledger, changes } = recordExchanges(this.#ledger, exchanges);
    if (ledger === this.#ledger) return this;
    // The book has no room for a very long name. What it cannot name could
    // never be revoked, so it is refused here.
    if (changes.length > 0) new MemoryBook().revoke(changes.map(markOf));
    return this.#with(ledger, this.#book);
  }

  /**
   * Adds a memory. A source is taken from a context and can be narrowed to the
   * words that count. What the operator replaces goes through `correct`.
   * @param {Parameters<MemoryBook["remember"]>[0]} draft
   */
  remember(draft) {
    if (draft?.author === "operator" && draft.replaces?.length > 0) {
      throw invalid("replaces");
    }
    return this.#remember(draft, []);
  }

  /**
   * Adds the operator's new wording for the memories that `draft.replaces`
   * names, and revokes the old one.
   * @param {Parameters<MemoryBook["remember"]>[0]} draft
   * @param {{ messages: readonly Place[] }} exposed What else has to go with the
   *   old wording: the replies of every turn that saw it, which only the host
   *   knows, and other messages that say it. So there is no default. Messages
   *   that were not recorded yet can be named too.
   */
  correct(draft, { messages } = {}) {
    if (draft?.author !== "operator") throw invalid("author");
    if (!(draft.replaces?.length > 0)) throw invalid("replaces");
    return this.#remember(draft, marksOf(messages));
  }

  #remember(draft, marks) {
    const { evidence } = this.#view();
    const added = this.#book.remember(draft, (session, turn) =>
      evidence.get(textKey({ session, turn })),
    );
    const next = this.#with(
      this.#ledger,
      marks.length > 0 ? added.revoke(marks) : added,
    );
    // The book knows what was revoked, but not what is withheld with it.
    if (!next.#view().memories.some(({ id }) => id === draft.id)) {
      throw new MemoryError("revoked_source", { memory: draft.id });
    }
    return next;
  }

  /**
   * Withdraws memories and whole messages for good. Both may be unknown here:
   * the decision also reaches what a replay brings later.
   * @param {{ memories: readonly string[], messages: readonly Place[] }} revoked
   *   To `messages` belong the replies that saw them, as in `correct`.
   */
  revoke({ memories, messages } = {}) {
    if (!Array.isArray(memories)) throw invalid("memories");
    const marks = memories.map((memory) => ({ memory }));
    return this.#with(
      this.#ledger,
      this.#book.revoke([...marks, ...marksOf(messages)]),
    );
  }

  /**
   * Undoes memories that sleep wrote. Unlike a revocation it withholds none of
   * the messages that they rest on.
   * @param {readonly string[]} memories
   */
  archive(memories) {
    return this.#with(this.#ledger, this.#book.archive(memories));
  }

  /**
   * What a model may be told now, if the companion's persona is in place and its
   * context may go to this account. Otherwise it throws, there is no other text.
   *
   * `text` has one JSON record in a line: the memories, then the messages, both
   * oldest first. `items` says for every line where it comes from. When not all
   * fits, the newest stays: whole turns without a gap, and memories, which can
   * reserve 70 percent of the room or what the turns leave. `omitted` counts the rest.
   *
   * @param {object} request
   * @param {object[]} request.companions From identity.mjs, like `personas`.
   * @param {object[]} request.personas
   * @param {string} request.provider
   * @param {string} request.account
   * @param {number} request.limit What `text` never exceeds, in bytes of UTF-8.
   * @returns {{ text: string, items: Item[], omitted: { memories: number, exchanges: number } }}
   */
  context({ companions, personas, provider, account, limit }) {
    requirePersona(companions, { id: this.#id, personas });
    requireDisclosure(companions, { id: this.#id, provider, account });
    const { entries, omitted } = this.project().select(limit);
    return {
      text: entries.map(({ line }) => line + "\n").join(""),
      items: entries.map(({ item }) => item),
      omitted,
    };
  }

  /** Local projection. Share the immutable rows across all fitting probes. */
  project(maxChars = Infinity) {
    const view = this.#view();
    const memories = view.memories.map(({ id, author, text, sources }) => [
      toEntry({ author, memory: text }, { memory: id, sources }),
    ]);
    const exchanges = view.exchanges.map((messages) =>
      messages.map(({ place, author, text, source }) =>
        toEntry({ author, text }, { ...place, source: Object.freeze(source) }),
      ),
    );
    const fits = (group) => group.every(({ chars }) => chars <= maxChars);
    const group = (rows) => ({ rows, size: sizeOf(rows) });
    const notes = memories.filter(fits).map(group);
    const turns = exchanges.filter(fits).map(group);
    const total = sizeOf(notes);
    return Object.freeze({
      memories: Object.freeze(memories.flat()),
      select(limit) {
        if (!Number.isSafeInteger(limit) || limit < 0) throw invalid("limit");
        const reserved = Math.min(total, Math.floor((limit * 7) / 10));
        const recent = newestThatFit(turns, limit - reserved);
        const remembered = newestThatFit(notes, limit - sizeOf(recent));
        const said = newestThatFit(turns, limit - sizeOf(remembered));
        return {
          entries: [...remembered, ...said].flatMap(({ rows }) => rows),
          omitted: {
            memories: memories.length - remembered.length,
            exchanges: exchanges.length - said.length,
          },
        };
      },
    });
  }

  /** Plain data for the caller's store. */
  toJSON() {
    return {
      version: VERSION,
      companion: this.#id,
      ledger: this.#ledger,
      memories: this.#book.toJSON(),
    };
  }

  /**
   * What is in use now: the messages by turn, the memories, and as `evidence`
   * the texts that a new memory can rest on.
   */
  #view() {
    const withdrawn = this.#withdrawn();
    const marksByMessage = Map.groupBy(withdrawn, messageKey);
    const evidence = new Map();
    const exchanges = [];
    for (const { lineage, turn, messages } of this.#ledger.exchanges) {
      const known = messages.map(({ id, author, text }) => {
        const place = { lineage, turn, messageId: id };
        const source = passageOf(place, text ?? "");
        const marks = marksByMessage.get(messageKey(source)) ?? [];
        return { place, author, text, source, marks };
      });
      const isAffected = known.some(({ marks }) => marks.length > 0);
      const inUse = [];
      for (const message of known) {
        const { author, text, source, marks } = message;
        if (text === null || (isAffected && author === "companion")) continue;
        // A passage of this very text leaves the rest of it as evidence. Any
        // other mark is for the whole message or for a text it had before.
        if (marks.some((mark) => mark.turn !== source.turn)) continue;
        evidence.set(textKey(source), text);
        if (marks.length === 0 && text.trim() !== "") inUse.push(message);
      }
      if (inUse.length > 0) exchanges.push(inUse);
    }
    const unsupported = this.#book
      .all()
      .flatMap(({ sources }) => sources)
      .filter((source) => "turn" in source && !evidence.has(textKey(source)));
    const revoked = [...withdrawn, ...unsupported];
    const book = revoked.length > 0 ? this.#book.revoke(revoked) : this.#book;
    return { evidence, exchanges, memories: book.visible() };
  }

  /**
   * What the operator withdrew from the chats: whole messages, and the passages
   * that a revoked memory rests on, also by way of other memories.
   */
  #withdrawn() {
    const { revoked } = this.#book.toJSON();
    const withdrawn = revoked.filter((mark) => "turn" in mark);
    const reached = new Set();
    // A memory rests on earlier ones only, so one pass from the end finds all.
    for (const { id, status, sources } of this.#book.all().reverse()) {
      if (status !== "revoked" && !reached.has(id)) continue;
      for (const source of sources) {
        if ("memory" in source) reached.add(source.memory);
        else withdrawn.push(source);
      }
    }
    return withdrawn;
  }
}
