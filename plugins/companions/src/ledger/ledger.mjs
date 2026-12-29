// The ledger of one companion: what the operator and the companion said to each
// other in any chat and with any provider, each message once.
//
// The chat feed delivers a turn when it ends, and again on every replay, rebuild
// and fork. Each delivery is a copy of the turn. The ledger holds what all
// copies say together, whatever order they came in:
//
// - Lineage, turn and message id name one message. Its copies never become a
//   second one.
// - A text read at a newer revision replaces an older one. An older copy changes
//   nothing.
// - A removed message stays removed, whatever a later copy says.
// - A copy may end early, as in a fork taken inside the turn. What it leaves out
//   is not removed.
// - A copy that contradicts the ledger is refused, and nothing is recorded.
//
// A ledger is frozen plain data, so it is its own snapshot:
//
//   let ledger = createLedger();
//   ({ ledger } = recordExchanges(ledger, [
//     {
//       lineage: "chat-1",
//       turn: "turn-1",
//       ordinal: 1,
//       startedAt: 1766577600000,
//       outcome: "completed",
//       messages: [
//         { id: "m1", author: "operator", revision: 1, text: "Hello" },
//         { id: "m2", author: "companion", revision: 1, text: "Hi" },
//       ],
//     },
//   ]));
//   const saved = JSON.stringify(ledger);
//   ledger = restoreLedger(JSON.parse(saved));
//
// The caller keeps one ledger per companion and decides which turns may enter
// it and who may read them.

/**
 * @typedef {object} Message
 * @property {string} id
 * @property {"operator" | "companion"} author
 * @property {number} revision The history revision the text was read at.
 * @property {string | null} text The whole visible text, or null once removed.
 *
 * One turn that has ended. Every value is the one of the chat where the turn was
 * first said, also when a fork of that chat delivers it.
 * @typedef {object} Exchange
 * @property {string} lineage The chat where the turn was first said.
 * @property {string} turn
 * @property {number} ordinal The place of the turn in that chat.
 * @property {number} startedAt In milliseconds since 1970, UTC. 0 if unknown.
 * @property {string} outcome One of OUTCOMES.
 * @property {readonly Message[]} messages In order, from the first of the turn.
 *
 * @typedef {object} Ledger
 * @property {number} version
 * @property {readonly Exchange[]} exchanges Oldest first.
 *
 * @typedef {object} Change
 * @property {string} lineage
 * @property {string} turn
 * @property {string} messageId
 * @property {"added" | "replaced" | "removed"} change
 */

const VERSION = 1;
const AUTHORS = ["operator", "companion"];
// A turn that is still open has none of these. "unknown" is for messages that
// are older than the record of turns.
const OUTCOMES = [
  "completed",
  "cancelled",
  "failed",
  "refused",
  "cut",
  "abandoned",
  "timed-out",
  "interrupted",
  "withdrawn",
  "unknown",
];

const REFUSALS = {
  "newer-version": "The saved ledger has a newer version than this code knows.",
  "turn-conflict": "The turn is known with another ordinal, start or outcome.",
  "ordinal-conflict": "Another turn of this lineage has the same ordinal.",
  "message-conflict": "Another turn of this lineage has the same message.",
  "order-conflict": "The turn is known with its messages in another order.",
  "author-conflict": "The message is known from the other author.",
  "text-conflict": "The message is known with another text at this revision.",
};

/**
 * Every refusal. `code` is "invalid-input" or a key of REFUSALS. A code that
 * ends in "-conflict" means that two copies contradict each other: the error
 * names the refused copy by `lineage` and `turn`, and by `messageId` when one
 * message is the reason. It never holds what was said.
 */
export class LedgerError extends Error {
  /**
   * @param {string} code
   * @param {{ lineage?: string, turn?: string, messageId?: string }} [where]
   * @param {string} [message]
   */
  constructor(code, where = {}, message = REFUSALS[code]) {
    super(message);
    this.name = "LedgerError";
    this.code = code;
    Object.assign(this, where);
  }
}

const invalid = (message) => new LedgerError("invalid-input", {}, message);

// The ledgers made here. They are frozen, so they need no second check.
const made = new WeakSet();

/** @returns {Ledger} A ledger without exchanges. */
export function createLedger() {
  return finish([]);
}

/**
 * Records copies of turns, live and replayed alike. When one is refused, none is
 * recorded. `changes` lists the messages whose text is new, replaced or removed.
 * The given ledger itself comes back when there is nothing to save.
 *
 * @param {Ledger} ledger
 * @param {readonly Exchange[]} exchanges
 * @returns {{ ledger: Ledger, changes: Change[] }}
 */
export function recordExchanges(ledger, exchanges) {
  if (!made.has(ledger)) {
    throw invalid(
      "A ledger must come from createLedger, recordExchanges or restoreLedger.",
    );
  }
  const copies = readList(exchanges, "Exchanges", readExchange);
  const index = indexExchanges(ledger.exchanges);
  const before = new Map();
  for (const copy of copies) {
    const key = keyOf(copy.lineage, copy.turn);
    const known = index.turns.get(key);
    const exchange = known ? mergeExchange(known, copy) : copy;
    if (exchange === known) continue;
    enter(index, exchange);
    if (!before.has(key)) before.set(key, known);
  }
  if (before.size === 0) return { ledger, changes: [] };
  return {
    ledger: finish(index.turns.values()),
    changes: [...before].flatMap(([key, known]) =>
      changesSince(known, index.turns.get(key)),
    ),
  };
}

/**
 * Checks a saved ledger and returns it ready for use. A damaged one is refused
 * as a whole.
 *
 * @param {any} saved
 * @returns {Ledger}
 */
export function restoreLedger(saved) {
  if (Number.isSafeInteger(saved?.version) && saved.version > VERSION) {
    throw new LedgerError("newer-version");
  }
  const { version, exchanges } = readFields(saved, "A saved ledger", [
    "version",
    "exchanges",
  ]);
  if (version !== VERSION) throw invalid("A saved ledger must have version 1.");
  const list = readList(exchanges, "Exchanges", readExchange);
  const { turns } = indexExchanges(list);
  if (turns.size !== list.length) {
    throw invalid("A saved ledger must hold each turn once.");
  }
  return finish(list);
}

// JSON keeps ("a", "b,c") and ("a,b", "c") apart, and 1 and "1".
const keyOf = (lineage, item) => JSON.stringify([lineage, item]);

/** Finds a turn by its key, and the turn that holds an ordinal or a message. */
function indexExchanges(exchanges) {
  const index = { turns: new Map(), holders: new Map() };
  for (const exchange of exchanges) enter(index, exchange);
  return index;
}

function enter({ turns, holders }, exchange) {
  const { lineage, turn, ordinal, messages } = exchange;
  const hold = (item, code, where) => {
    const key = keyOf(lineage, item);
    if ((holders.get(key) ?? turn) !== turn) {
      throw new LedgerError(code, { lineage, turn, ...where });
    }
    holders.set(key, turn);
  };
  hold(ordinal, "ordinal-conflict");
  for (const { id } of messages) {
    hold(id, "message-conflict", { messageId: id });
  }
  turns.set(keyOf(lineage, turn), exchange);
}

/** What two copies say together: `known` itself when the other adds nothing. */
function mergeExchange(known, copy) {
  const { lineage, turn } = known;
  if (
    known.ordinal !== copy.ordinal ||
    known.startedAt !== copy.startedAt ||
    (known.outcome !== copy.outcome && known.outcome !== "unknown" && copy.outcome !== "unknown")
  ) {
    throw new LedgerError("turn-conflict", { lineage, turn });
  }
  const messages = [
    ...known.messages.map((message, place) =>
      mergeMessage(message, copy.messages[place] ?? message, known),
    ),
    ...copy.messages.slice(known.messages.length),
  ];
  const outcome = known.outcome === "unknown" ? copy.outcome : known.outcome;
  if (outcome === known.outcome && messages.every((message, place) => message === known.messages[place])) {
    return known;
  }
  return Object.freeze({ ...known, outcome, messages: Object.freeze(messages) });
}

function mergeMessage(known, copy, { lineage, turn }) {
  const conflict = (code) =>
    new LedgerError(code, { lineage, turn, messageId: copy.id });
  if (known.id !== copy.id) throw conflict("order-conflict");
  if (known.author !== copy.author) throw conflict("author-conflict");
  const removed = known.text === null || copy.text === null;
  if (
    !removed &&
    known.text !== copy.text &&
    known.revision === copy.revision
  ) {
    throw conflict("text-conflict");
  }
  // The newer revision is kept for an equal text too. Otherwise a copy from
  // between two equal texts would pass for the newest one.
  const { revision, text } = copy.revision > known.revision ? copy : known;
  const merged = { ...known, revision, text: removed ? null : text };
  return merged.revision === known.revision && merged.text === known.text
    ? known
    : Object.freeze(merged);
}

/** @returns {Change[]} */
function changesSince(before, { lineage, turn, messages }) {
  return messages.flatMap(({ id, text }, place) => {
    const known = before?.messages[place];
    if (known && known.text === text) return [];
    const change = text === null ? "removed" : known ? "replaced" : "added";
    return [{ lineage, turn, messageId: id, change }];
  });
}

/** @returns {Ledger} */
function finish(exchanges) {
  const ledger = Object.freeze({
    version: VERSION,
    exchanges: Object.freeze(oldestFirst(exchanges)),
  });
  made.add(ledger);
  return ledger;
}

/**
 * Inside a lineage the ordinal decides, because a clock can step back. Between
 * lineages the time decides, and a turn is never older than the turns before it
 * in its own lineage. Comparing every pair by whichever of the two applies could
 * run in a circle and would then depend on the order of arrival.
 */
function oldestFirst(exchanges) {
  const sorted = [...exchanges].sort(
    (a, b) => compare(a.lineage, b.lineage) || a.ordinal - b.ordinal,
  );
  const times = new Map();
  sorted.forEach((exchange, place) => {
    const previous = sorted[place - 1];
    const reached =
      previous?.lineage === exchange.lineage ? times.get(previous) : 0;
    times.set(exchange, Math.max(reached, exchange.startedAt));
  });
  // The sort is stable: equal times stay in the order of lineage and ordinal.
  return sorted.sort((a, b) => times.get(a) - times.get(b));
}

// Not localeCompare: its order depends on the machine.
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// The readers take each value once and return frozen copies, so what was
// checked is what is kept.

function readExchange(value) {
  const { lineage, turn, ordinal, startedAt, outcome, messages } = readFields(
    value,
    "An exchange",
    ["lineage", "turn", "ordinal", "startedAt", "outcome", "messages"],
  );
  if (!OUTCOMES.includes(outcome)) {
    throw invalid("An exchange must have the outcome of a turn that ended.");
  }
  const list = readList(messages, "Messages", readMessage);
  if (new Set(list.map(({ id }) => id)).size !== list.length) {
    throw invalid("An exchange must hold each message once.");
  }
  return Object.freeze({
    lineage: readId(lineage, "A lineage"),
    turn: readId(turn, "A turn"),
    ordinal: readCount(ordinal, "An ordinal"),
    startedAt: readCount(startedAt, "A start"),
    outcome,
    messages: list,
  });
}

function readMessage(value) {
  const { id, author, revision, text } = readFields(value, "A message", [
    "id",
    "author",
    "revision",
    "text",
  ]);
  if (!AUTHORS.includes(author)) {
    throw invalid("A message must come from the operator or the companion.");
  }
  // Half of a surrogate pair is a cut text, and it would not survive a file.
  if (text !== null && !(typeof text === "string" && text.isWellFormed())) {
    throw invalid("A message must have Unicode text, or null once removed.");
  }
  return Object.freeze({
    id: readId(id, "A message id"),
    author,
    revision: readCount(revision, "A revision"),
    text,
  });
}

/** Ids are compared as they are: two spellings are two ids. */
function readId(value, name) {
  if (
    typeof value !== "string" ||
    value === "" ||
    value !== value.trim() ||
    !value.isWellFormed() ||
    /\p{Cc}/u.test(value)
  ) {
    throw invalid(
      `${name} must be non-empty text without control characters or outer spaces.`,
    );
  }
  return value;
}

function readCount(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw invalid(`${name} must be a whole number from 0.`);
  }
  // JSON saves -0 as 0.
  return value || 0;
}

function readList(value, name, read) {
  if (!Array.isArray(value)) throw invalid(`${name} must be an array.`);
  // Array.from also visits holes, which map would skip unchecked.
  return Object.freeze(Array.from(value, (item) => read(item)));
}

/**
 * An unknown field is refused, because dropping it could lose what it says. A
 * missing one is refused by its own reader.
 */
function readFields(value, name, fields) {
  if (
    typeof value !== "object" ||
    value === null ||
    Object.keys(value).some((field) => !fields.includes(field))
  ) {
    throw invalid(`${name} must have only these fields: ${fields.join(", ")}.`);
  }
  return value;
}
