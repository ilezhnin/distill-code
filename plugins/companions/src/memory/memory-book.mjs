// The memories of one companion, each with the evidence it rests on.
//
// A book is a value. Every change returns a new book and leaves the old one as
// it was, so a refused change changes nothing, and a revocation can be tried on
// a copy to see what it would hide. Nothing is ever removed from a book.
//
// The caller decides who may write, revoke and read, and vouches for the author
// it names. The book keeps these rules by itself:
//
// - A memory names what it rests on directly: passages of recorded turns and
//   other memories. Only the operator may write one without evidence.
// - Whatever rests on something revoked is out of use, however far away it is.
// - What the operator replaces is revoked. What a companion or sleep replaces is
//   only archived, and neither can replace what the operator wrote or revoked.
// - What sleep wrote can be archived, which undoes it: it is out of use, what it
//   replaced is back, and what it rests on is not touched.
// - Revoking a memory covers its earlier versions and the same words wherever a
//   companion or sleep wrote them. Only the operator can say them again.
// - A memory that carries a secret is refused, and the error does not repeat it.
//
//   let book = new MemoryBook();
//   book = book.remember(
//     {
//       id: "m1",
//       author: "companion",
//       kind: "fact",
//       text: "The cat is called Murka.",
//       sources: [{ session: "s1", turn: "t4", start: 0, end: 22 }],
//     },
//     (session, turn) => ledger.text(session, turn),
//   );
//   // The operator edits it.
//   book = book.remember({
//     id: "m2",
//     author: "operator",
//     kind: "fact",
//     text: "The cat is called Barsik.",
//     sources: [],
//     replaces: ["m1"],
//   });
//   const saved = JSON.stringify(book);
//   book = MemoryBook.open(JSON.parse(saved));

import { findSecret } from "./secrets.mjs";

/**
 * A part of a recorded turn, in string positions. `session` and `turn` together
 * name one text that never changes: an edited message is another turn.
 * @typedef {{ session: string, turn: string, start: number, end: number }} Passage
 *
 * What a memory rests on directly.
 * @typedef {Passage | { memory: string }} Source
 *
 * What can be revoked: a source, or a whole turn.
 * @typedef {Source | { session: string, turn: string }} Mark
 *
 * @typedef {object} Memory
 * @property {string} id
 * @property {"operator" | "companion" | "sleep"} author
 * @property {string} kind The caller's own label, such as "fact".
 * @property {string} text
 * @property {readonly Source[]} sources
 * @property {readonly string[]} replaces Ids of the memories it replaced.
 *
 * `active` is in use, `replaced` has a newer version, `archived` was undone,
 * `stale` rests on something out of use, `revoked` was withdrawn by the operator.
 * @typedef {object} MemoryState
 * @property {"active" | "replaced" | "archived" | "stale" | "revoked"} status
 * @property {string | null} replacedBy
 * @property {readonly Source[]} revokedSources The sources that are out of use.
 *
 * @typedef {(session: string, turn: string) => string | undefined} ReadTurn
 */

const VERSION = 1;
const AUTHORS = ["operator", "companion", "sleep"];
const ID = /^[!-~]{1,200}$/;
const KIND = /^[a-z][a-z0-9-]{0,39}$/;
const VISIBLE = /[^\s\p{C}\p{DI}]/u;

const MESSAGES = {
  invalid_input: "A field is missing, unknown or malformed.",
  unsupported_version: "The saved book has a version this code does not know.",
  duplicate_id: "A memory with this id exists.",
  missing_evidence: "The memory does not say what it rests on.",
  unknown_memory: "The memory is not in the book.",
  unknown_passage: "The recorded turn has no words at this place.",
  cycle: "A memory can only name memories written before it.",
  secret: "The memory carries a secret.",
  revoked_source: "The memory rests on something that was revoked.",
  revoked_statement: "The operator has revoked this statement.",
  operator_precedence:
    "Only the operator can replace what the operator wrote or revoked.",
  already_replaced: "The memory has been replaced already.",
  not_from_sleep: "Only a memory that sleep wrote can be archived.",
};

/** A refusal. `details` names ids, fields and places, never the text. */
export class MemoryError extends Error {
  /**
   * @param {keyof typeof MESSAGES} code
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, details = {}) {
    super(MESSAGES[code]);
    this.name = "MemoryError";
    this.code = code;
    this.details = details;
  }
}

/**
 * @param {keyof typeof MESSAGES} code
 * @param {Record<string, unknown>} [details]
 * @returns {never}
 */
function fail(code, details) {
  throw new MemoryError(code, details);
}

/** Two statements are the same when their letters and digits are. */
export const wording = (/** @type {string} */ text) =>
  text
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]|\p{DI}/gu, "")
    .toUpperCase();

/**
 * An unknown field is refused: a misspelt `replaces` would leave the old
 * wording in use.
 * @param {any} value
 * @param {string} name
 * @param {string[]} fields
 */
function readObject(value, name, fields) {
  if (typeof value !== "object" || value === null) {
    fail("invalid_input", { field: name });
  }
  const unknown = Object.keys(value).find((field) => !fields.includes(field));
  if (unknown !== undefined) fail("invalid_input", { field: unknown });
  return value;
}

/**
 * @param {any} value
 * @param {string} name
 * @returns {any[]}
 */
function readList(value, name) {
  if (!Array.isArray(value)) fail("invalid_input", { field: name });
  return [...value];
}

/**
 * @param {any} value
 * @param {string} name
 * @returns {string}
 */
function readId(value, name) {
  if (typeof value !== "string" || !ID.test(value)) {
    fail("invalid_input", { field: name });
  }
  return value;
}

/**
 * @param {any} value
 * @returns {Mark}
 */
function readMark(value) {
  const { memory, ...place } = readObject(value, "source", [
    "memory",
    "session",
    "turn",
    "start",
    "end",
  ]);
  if (memory !== undefined) {
    if (Object.keys(place).length > 0) {
      fail("invalid_input", { field: "source" });
    }
    return Object.freeze({ memory: readId(memory, "memory") });
  }
  const session = readId(place.session, "session");
  const turn = readId(place.turn, "turn");
  const { start, end } = place;
  if (start === undefined && end === undefined) {
    return Object.freeze({ session, turn });
  }
  if (!Number.isSafeInteger(start)) fail("invalid_input", { field: "start" });
  if (!Number.isSafeInteger(end)) fail("invalid_input", { field: "end" });
  if (start < 0 || end <= start) fail("unknown_passage", { session, turn });
  return Object.freeze({ session, turn, start, end });
}

/**
 * @param {any} value
 * @returns {Source}
 */
function readSource(value) {
  const source = readMark(value);
  if ("turn" in source && !("start" in source)) {
    fail("invalid_input", { field: "start" });
  }
  return source;
}

/**
 * Checks all that can be said about a memory without the rest of the book.
 * @param {any} value
 * @returns {Memory}
 */
function readMemory(value) {
  const fields = ["id", "author", "kind", "text", "sources", "replaces"];
  // Every field is read once, so what was checked is what is kept.
  const {
    id,
    author,
    kind,
    text,
    sources,
    replaces = [],
  } = readObject(value, "memory", fields);
  readId(id, "id");
  if (!AUTHORS.includes(author)) fail("invalid_input", { field: "author" });
  if (typeof kind !== "string" || !KIND.test(kind)) {
    fail("invalid_input", { field: "kind" });
  }
  if (typeof text !== "string" || !text.isWellFormed() || !wording(text)) {
    fail("invalid_input", { field: "text" });
  }
  const secret = findSecret(text) ?? findSecret(kind);
  if (secret) fail("secret", { memory: id, secret });
  // The operator's word needs no evidence, but the caller has to say so.
  if (sources === undefined) fail("missing_evidence", { memory: id });
  const evidence = readList(sources, "sources").map(readSource);
  if (evidence.length === 0 && author !== "operator") {
    fail("missing_evidence", { memory: id });
  }
  return Object.freeze({
    id,
    author,
    kind,
    text,
    sources: Object.freeze(evidence),
    replaces: Object.freeze(
      readList(replaces, "replaces").map((old) => readId(old, "replaces")),
    ),
  });
}

/**
 * The recorded turn must have words there, cut at whole characters.
 * @param {Passage} passage
 * @param {ReadTurn} [readTurn]
 */
function checkPassage({ session, turn, start, end }, readTurn) {
  const text = readTurn?.(session, turn);
  const words =
    typeof text === "string" && end <= text.length
      ? text.slice(start, end)
      : "";
  if (!VISIBLE.test(words) || !words.isWellFormed()) {
    fail("unknown_passage", { session, turn });
  }
}

export class MemoryBook {
  /** In the order they were written. @type {Map<string, Memory>} */
  #memories = new Map();
  /** @type {Map<string, Mark>} */
  #marks = new Map();
  /** @type {Map<string, string>} */
  #replacedBy = new Map();
  /** Written by sleep and undone. @type {Set<string>} */
  #archived = new Set();
  /** Withdrawn by the operator. @type {Set<string>} */
  #revoked = new Set();
  /** Revoked, or resting on something unusable. @type {Set<string>} */
  #unusable = new Set();

  /** An empty book. A saved one comes from `open`, which checks it. */
  constructor(/** @type {unknown[]} */ ...given) {
    if (given.length > 0) {
      throw new TypeError("Open a saved book with MemoryBook.open().");
    }
  }

  /**
   * Opens what `toJSON` returned. The book is accepted or refused as a whole.
   * The passages are not looked up again.
   * @param {unknown} saved
   */
  static open(saved) {
    const {
      version,
      memories,
      revoked,
      archived = [],
    } = readObject(saved, "book", [
      "version",
      "memories",
      "revoked",
      "archived",
    ]);
    if (version !== VERSION) fail("unsupported_version");
    return MemoryBook.#build(
      readList(memories, "memories").map(readMemory),
      readList(revoked, "revoked").map(readMark),
      readList(archived, "archived").map((id) => readId(id, "archived")),
    );
  }

  /**
   * @param {Memory[]} memories
   * @param {Mark[]} marks
   * @param {Iterable<string>} archived
   */
  static #build(memories, marks, archived) {
    const book = new MemoryBook();
    // A memory can be replaced again once its replacement was undone.
    book.#archived = new Set(archived);
    const ids = new Set(memories.map(({ id }) => id));
    for (const memory of memories) book.#add(memory, ids);
    for (const id of book.#archived) {
      const memory = book.#memories.get(id);
      if (!memory) fail("unknown_memory", { memory: id });
      if (memory.author !== "sleep") fail("not_from_sleep", { memory: id });
    }
    for (const mark of marks) book.#marks.set(JSON.stringify(mark), mark);
    book.#settle();
    return book;
  }

  /**
   * Everything a memory names must stand before it. So no memory can rest on
   * itself, whatever the detour.
   * @param {Memory} memory
   * @param {Set<string>} ids All ids of the book, those still to come included.
   */
  #add(memory, ids) {
    const find = (/** @type {string} */ id) =>
      this.#memories.get(id) ??
      fail(ids.has(id) ? "cycle" : "unknown_memory", { memory: id });
    if (this.#memories.has(memory.id)) {
      fail("duplicate_id", { memory: memory.id });
    }
    for (const source of memory.sources) {
      if ("memory" in source) find(source.memory);
    }
    for (const id of memory.replaces) {
      if (find(id).author === "operator" && memory.author !== "operator") {
        fail("operator_precedence", { memory: id });
      }
      const by = this.#replacement(id);
      if (by !== null) fail("already_replaced", { memory: id, by });
      this.#replacedBy.set(id, memory.id);
    }
    this.#memories.set(memory.id, memory);
  }

  /** Works out what is revoked and what is out of use because of it. */
  #settle() {
    const memories = [...this.#memories.values()];
    const sameWords = Map.groupBy(
      memories.filter(({ author }) => author !== "operator"),
      ({ text }) => wording(text),
    );
    for (const mark of this.#marks.values()) {
      if ("memory" in mark) this.#revoked.add(mark.memory);
    }
    for (const { author, replaces } of memories) {
      if (author === "operator") {
        for (const id of replaces) this.#revoked.add(id);
      }
    }
    // The loop also visits what it adds. A mark can name a memory that this book
    // has never seen.
    for (const id of this.#revoked) {
      const memory = this.#memories.get(id);
      if (!memory) continue;
      for (const earlier of memory.replaces) this.#revoked.add(earlier);
      for (const same of sameWords.get(wording(memory.text)) ?? []) {
        this.#revoked.add(same.id);
      }
    }
    // Sources stand before what rests on them, so one pass reaches everything.
    for (const { id, sources } of memories) {
      if (
        this.#revoked.has(id) ||
        this.#archived.has(id) ||
        sources.some((source) => !this.#isUsable(source))
      ) {
        this.#unusable.add(id);
      }
    }
  }

  /**
   * The memory that replaced this one and was not undone.
   * @param {string} id
   */
  #replacement(id) {
    const by = this.#replacedBy.get(id);
    return by === undefined || this.#archived.has(by) ? null : by;
  }

  /** @param {Source} source */
  #isUsable(source) {
    if ("memory" in source) return !this.#unusable.has(source.memory);
    return !this.#marks
      .values()
      .some(
        (mark) =>
          "turn" in mark &&
          mark.session === source.session &&
          mark.turn === source.turn &&
          (!("start" in mark) ||
            (mark.start < source.end && source.start < mark.end)),
      );
  }

  /**
   * Adds a memory. To edit one, add a memory that `replaces` it. A correction
   * inherits no sources: name what the new wording still rests on, or pass an
   * empty list when it is the operator's word alone.
   * @param {Omit<Memory, "replaces"> & { replaces?: readonly string[] }} draft
   *   Its sources are all that the author was shown, not only what it quotes.
   * @param {ReadTurn} [readTurn] Gives the text of the turns that it cites.
   * @returns {MemoryBook}
   */
  remember(draft, readTurn) {
    const memory = readMemory(draft);
    for (const source of memory.sources) {
      if ("turn" in source) checkPassage(source, readTurn);
    }
    if (memory.author !== "operator") {
      const revoked = memory.replaces.find((id) => this.#revoked.has(id));
      if (revoked) fail("operator_precedence", { memory: revoked });
    }
    const next = MemoryBook.#build(
      [...this.#memories.values(), memory],
      [...this.#marks.values()],
      this.#archived,
    );
    const { status, revokedSources } = next.inspect(memory.id);
    if (revokedSources.length > 0) {
      fail("revoked_source", { sources: revokedSources });
    }
    if (status === "revoked") fail("revoked_statement", { memory: memory.id });
    return next;
  }

  /**
   * Withdraws memories, passages or whole turns for good. A mark may name what
   * the book has never seen, because a decision to forget also reaches older
   * copies. Repeating a mark changes nothing.
   * @param {readonly Mark[]} marks
   * @returns {MemoryBook}
   */
  revoke(marks) {
    const added = readList(marks, "marks").map(readMark);
    if (added.length === 0) fail("invalid_input", { field: "marks" });
    return MemoryBook.#build(
      [...this.#memories.values()],
      [...this.#marks.values(), ...added],
      this.#archived,
    );
  }

  /**
   * Puts memories that sleep wrote out of use, and whatever rests on them.
   * @param {readonly string[]} ids
   * @returns {MemoryBook}
   */
  archive(ids) {
    return MemoryBook.#build(
      [...this.#memories.values()],
      [...this.#marks.values()],
      [...this.#archived, ...readList(ids, "ids")],
    );
  }

  /** The memories in use, oldest first. Only these may reach a model. */
  visible() {
    return this.#memories
      .values()
      .filter(({ id }) => this.#status(id) === "active")
      .toArray();
  }

  /** Every memory with its state, for the operator. */
  all() {
    return [...this.#memories.keys()].map((id) => this.inspect(id));
  }

  /**
   * One memory with its state.
   * @param {string} id
   * @returns {Readonly<Memory & MemoryState>}
   */
  inspect(id) {
    const memory =
      this.#memories.get(id) ?? fail("unknown_memory", { memory: id });
    return Object.freeze({
      ...memory,
      status: this.#status(id),
      replacedBy: this.#replacement(id),
      revokedSources: Object.freeze(
        memory.sources.filter((source) => !this.#isUsable(source)),
      ),
    });
  }

  /** @param {string} id */
  #status(id) {
    if (this.#revoked.has(id)) return "revoked";
    if (this.#archived.has(id)) return "archived";
    if (this.#replacement(id) !== null) return "replaced";
    return this.#unusable.has(id) ? "stale" : "active";
  }

  /** Plain data for the caller's store. */
  toJSON() {
    return {
      version: VERSION,
      memories: [...this.#memories.values()],
      revoked: [...this.#marks.values()],
      ...(this.#archived.size > 0 && { archived: [...this.#archived] }),
    };
  }
}
