// Run: node --test ledger.test.mjs
//
// Every chat, turn and message here is invented.

import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  createLedger,
  LedgerError,
  recordExchanges,
  restoreLedger,
} from "./ledger.mjs";

const said =
  (author) =>
  (id, text, revision = 1) => ({
    id,
    author,
    revision,
    text,
  });
const operator = said("operator");
const companion = said("companion");

const CAT = {
  lineage: "chat-a",
  turn: "turn-cat",
  ordinal: 1,
  startedAt: 1000,
  outcome: "completed",
  messages: [operator("a1", "The cat is ill."), companion("a2", "Since when?")],
};
const VET = {
  lineage: "chat-a",
  turn: "turn-vet",
  ordinal: 2,
  startedAt: 3000,
  outcome: "completed",
  messages: [operator("a3", "Since Monday."), companion("a4", "Call the vet.")],
};
const TEA = {
  lineage: "chat-b",
  turn: "turn-tea",
  ordinal: 1,
  startedAt: 2000,
  outcome: "completed",
  messages: [
    operator("b1", "I drink tea now."),
    companion("b2", "No more coffee?"),
  ],
};

const record = (ledger, ...copies) => recordExchanges(ledger, copies).ledger;
const ledgerOf = (...copies) => record(createLedger(), ...copies);
const save = (ledger) => JSON.stringify(ledger);
const reopen = (ledger) => restoreLedger(JSON.parse(save(ledger)));
const turnsOf = (ledger) => ledger.exchanges.map(({ turn }) => turn);
const textsOf = (ledger) =>
  ledger.exchanges.flatMap(({ messages }) => messages.map(({ text }) => text));

/** The same turn, read again at another revision. */
const readAt = (revision, exchange) => ({
  ...exchange,
  messages: exchange.messages.map((message) => ({ ...message, revision })),
});

/** The same turn with one message changed. */
const withMessage = (exchange, id, fields) => ({
  ...exchange,
  messages: exchange.messages.map((message) =>
    message.id === id ? { ...message, ...fields } : message,
  ),
});

/** The same turn, ended after its first messages. */
const cut = (exchange, length) => ({
  ...exchange,
  messages: exchange.messages.slice(0, length),
});

function* ordersOf(items) {
  if (items.length === 0) yield [];
  for (const [place, item] of items.entries()) {
    for (const rest of ordersOf(items.toSpliced(place, 1))) {
      yield [item, ...rest];
    }
  }
}

function refuses(code, action, where = {}) {
  assert.throws(action, (error) => {
    assert.ok(error instanceof LedgerError, inspect(error));
    assert.deepEqual({ ...error }, { name: "LedgerError", code, ...where });
    assert.match(error.message, /^[A-Z].+\.$/);
    return true;
  });
}

// Live and replay

test("a replay of known turns gives the same ledger back", () => {
  let ledger = ledgerOf(CAT);
  ledger = record(ledger, VET);
  assert.deepEqual(ledger.exchanges, [CAT, VET]);

  const replay = recordExchanges(ledger, [CAT, VET]);
  assert.equal(replay.ledger, ledger);
  assert.deepEqual(replay.changes, []);
});

test("one batch may deliver a turn twice", () => {
  const { ledger, changes } = recordExchanges(createLedger(), [CAT, CAT]);
  assert.deepEqual(ledger.exchanges, [CAT]);
  assert.deepEqual(
    changes.map(({ messageId, change }) => [messageId, change]),
    [
      ["a1", "added"],
      ["a2", "added"],
    ],
  );
});

test("a replay fills in the turns that were missed live", () => {
  const live = ledgerOf(CAT, TEA);
  const { ledger, changes } = recordExchanges(live, [CAT, VET]);
  assert.deepEqual(ledger.exchanges, [CAT, TEA, VET]);
  assert.deepEqual(changes, [
    { lineage: "chat-a", turn: "turn-vet", messageId: "a3", change: "added" },
    { lineage: "chat-a", turn: "turn-vet", messageId: "a4", change: "added" },
  ]);
  assert.deepEqual(live.exchanges, [CAT, TEA]);
});

test("the order of delivery does not matter", () => {
  const copies = [
    CAT,
    cut(VET, 1),
    withMessage(readAt(2, VET), "a3", { text: "Since Sunday." }),
    readAt(3, withMessage(VET, "a3", { text: "Since Friday." })),
    withMessage(readAt(2, CAT), "a2", { text: null }),
    TEA,
  ];
  const expected = [
    withMessage(readAt(2, CAT), "a2", { text: null }),
    TEA,
    readAt(3, withMessage(VET, "a3", { text: "Since Friday." })),
  ];
  let orders = 0;
  for (const order of ordersOf(copies)) {
    const batch = ledgerOf(...order);
    const single = order.reduce((ledger, copy) => {
      return record(reopen(ledger), copy);
    }, createLedger());
    assert.deepEqual(batch.exchanges, expected);
    assert.equal(save(single), save(batch));
    orders += 1;
  }
  assert.equal(orders, 720);
});

// Both authors

test("both authors keep their words and their order in a turn", () => {
  const steered = {
    ...CAT,
    messages: [
      operator("a1", "The cat is ill."),
      companion("a2", "Let me think."),
      operator("s1", "Quickly, please."),
      companion("a5", "Call the vet."),
    ],
  };
  assert.deepEqual(ledgerOf(steered).exchanges, [steered]);
});

test("a turn may have one author or no message at all", () => {
  const turns = [
    { ...cut(CAT, 1), outcome: "refused" },
    { ...VET, messages: [companion("a4", "Good morning.")] },
    { ...TEA, messages: [], outcome: "withdrawn" },
  ];
  const { ledger, changes } = recordExchanges(createLedger(), turns);
  assert.deepEqual(turnsOf(ledger), ["turn-cat", "turn-tea", "turn-vet"]);
  assert.equal(changes.length, 2);
  assert.equal(record(ledger, ...turns), ledger);
});

test("every way a turn can end is recorded, and an open turn is not", () => {
  for (const outcome of [
    ...["completed", "cancelled", "failed", "refused", "cut", "abandoned"],
    ...["timed-out", "interrupted", "withdrawn", "unknown"],
  ]) {
    const ended = { ...CAT, outcome };
    assert.deepEqual(ledgerOf(ended).exchanges, [ended]);
  }
  for (const outcome of ["open", "running", "Completed", "", null, undefined]) {
    refuses("invalid-input", () => ledgerOf({ ...CAT, outcome }));
  }
});

test("a message from anybody else is refused", () => {
  for (const author of ["user", "sleep", "Operator", "", null, undefined]) {
    const copy = withMessage(CAT, "a1", { author });
    refuses("invalid-input", () => ledgerOf(copy));
  }
});

// Forks

test("a fork delivers known turns without doubling them", () => {
  const own = {
    ...TEA,
    lineage: "chat-a-fork",
    turn: "turn-fork",
    ordinal: 2,
  };
  const ledger = record(ledgerOf(CAT, VET), CAT, own);
  assert.deepEqual(ledger.exchanges, [CAT, own, VET]);
});

test("a copy that ends early removes nothing", () => {
  const ledger = ledgerOf(CAT);
  assert.equal(record(ledger, cut(CAT, 1)), ledger);
  assert.equal(record(ledger, cut(CAT, 0)), ledger);

  const { ledger: whole, changes } = recordExchanges(ledgerOf(cut(CAT, 1)), [
    CAT,
  ]);
  assert.deepEqual(whole, ledger);
  assert.deepEqual(changes, [
    { lineage: "chat-a", turn: "turn-cat", messageId: "a2", change: "added" },
  ]);
});

test("the same turn and message ids in another chat are other messages", () => {
  const twin = { ...TEA, turn: CAT.turn, messages: CAT.messages };
  assert.deepEqual(ledgerOf(CAT, twin).exchanges, [CAT, twin]);
});

// Edits and removals

test("an edit replaces the text, and an older copy does not undo it", () => {
  const edited = readAt(2, withMessage(CAT, "a1", { text: "The dog is ill." }));
  const { ledger, changes } = recordExchanges(ledgerOf(CAT), [edited]);
  assert.deepEqual(ledger.exchanges, [edited]);
  assert.deepEqual(changes, [
    {
      lineage: "chat-a",
      turn: "turn-cat",
      messageId: "a1",
      change: "replaced",
    },
  ]);
  assert.equal(save(ledger).includes("The cat is ill."), false);
  assert.equal(record(ledger, CAT), ledger);
});

test("an older copy still brings the messages that were missing", () => {
  const edited = withMessage(cut(CAT, 1), "a1", {
    text: "Edited.",
    revision: 5,
  });
  const ledger = record(ledgerOf(edited), CAT);
  assert.deepEqual(ledger.exchanges, [
    { ...CAT, messages: [...edited.messages, CAT.messages[1]] },
  ]);
});

test("a text that was changed back outlives a copy from in between", () => {
  const between = readAt(
    2,
    withMessage(CAT, "a1", { text: "The dog is ill." }),
  );
  const first = ledgerOf(CAT);
  const { ledger, changes } = recordExchanges(first, [readAt(3, CAT)]);
  // Nothing new was said, but there is a newer revision to save.
  assert.deepEqual(changes, []);
  assert.notEqual(ledger, first);
  const restored = reopen(ledger);
  assert.equal(record(restored, between), restored);
});

test("a removed message stays removed through every replay", () => {
  const removed = readAt(2, withMessage(CAT, "a2", { text: null }));
  const { ledger, changes } = recordExchanges(ledgerOf(CAT, VET), [removed]);
  assert.deepEqual(changes, [
    { lineage: "chat-a", turn: "turn-cat", messageId: "a2", change: "removed" },
  ]);
  assert.equal(save(ledger).includes("Since when?"), false);
  // The turns of before, then a rebuilt feed that still has the text.
  for (const revision of [1, 2, 9]) {
    const replay = [CAT, VET].map((exchange) => readAt(revision, exchange));
    const again = recordExchanges(reopen(ledger), replay);
    assert.deepEqual(again.changes, []);
    assert.deepEqual(textsOf(again.ledger), [
      "The cat is ill.",
      null,
      "Since Monday.",
      "Call the vet.",
    ]);
  }
});

test("a message can be removed here while the chat still has it", () => {
  const [known] = ledgerOf(CAT).exchanges;
  const ledger = record(
    ledgerOf(CAT),
    withMessage(known, "a1", { text: null }),
  );
  assert.deepEqual(textsOf(ledger), [null, "Since when?"]);
  assert.equal(record(ledger, CAT), ledger);
});

test("a removal counts before the text and after a newer one", () => {
  const removed = readAt(2, withMessage(CAT, "a2", { text: null }));
  assert.deepEqual(textsOf(record(ledgerOf(readAt(9, CAT)), removed)), [
    "The cat is ill.",
    null,
  ]);
  const { ledger, changes } = recordExchanges(createLedger(), [removed]);
  assert.deepEqual(
    changes.map(({ messageId, change }) => [messageId, change]),
    [
      ["a1", "added"],
      ["a2", "removed"],
    ],
  );
  assert.equal(record(ledger, CAT), ledger);
});

test("changes tell the effect of the whole batch", () => {
  const edit = (revision, text) => withMessage(CAT, "a1", { revision, text });
  const changesOf = (ledger, ...copies) =>
    recordExchanges(ledger, copies).changes.map(({ change }) => change);
  assert.deepEqual(
    changesOf(ledgerOf(CAT), edit(2, "x"), edit(3, "The cat is ill.")),
    [],
  );
  assert.deepEqual(changesOf(ledgerOf(CAT), edit(2, "x"), edit(3, null)), [
    "removed",
  ]);
  assert.deepEqual(changesOf(createLedger(), CAT, edit(2, "x")), [
    "added",
    "added",
  ]);
});

// Conflicts

const CONTRADICTIONS = [
  ["turn-conflict", { ...CAT, ordinal: 7 }],
  ["turn-conflict", { ...CAT, startedAt: 1001 }],
  ["turn-conflict", { ...CAT, outcome: "cancelled" }],
  ["ordinal-conflict", { ...VET, ordinal: 1 }],
  ["message-conflict", { ...VET, messages: [CAT.messages[0]] }, "a1"],
  ["order-conflict", { ...CAT, messages: CAT.messages.toReversed() }, "a2"],
  ["order-conflict", { ...CAT, messages: CAT.messages.slice(1) }, "a2"],
  ["author-conflict", withMessage(CAT, "a1", { author: "companion" }), "a1"],
  ["text-conflict", withMessage(CAT, "a2", { text: "Since Sunday?" }), "a2"],
];

test("a copy that contradicts the ledger is refused, whichever came first", () => {
  for (const [code, copy, messageId] of CONTRADICTIONS) {
    const { lineage, turn } = copy;
    const ledger = ledgerOf(CAT);
    refuses(code, () => record(ledger, copy), {
      lineage,
      turn,
      ...(messageId && { messageId }),
    });
    assert.deepEqual(ledger, ledgerOf(CAT));
    assert.throws(() => record(ledgerOf(copy), CAT), { code });
    assert.throws(() => ledgerOf(CAT, copy), { code });
  }
});

test("a newer revision excuses an edit and no other contradiction", () => {
  for (const [code, copy] of CONTRADICTIONS) {
    const action = () => record(ledgerOf(CAT), readAt(9, copy));
    if (code === "text-conflict") action();
    else assert.throws(action, { code });
  }
});

test("one contradiction refuses the whole batch", () => {
  const ledger = ledgerOf(CAT);
  const wrong = withMessage(CAT, "a1", { text: "The dog is ill." });
  refuses("text-conflict", () => record(ledger, TEA, wrong, VET), {
    lineage: "chat-a",
    turn: "turn-cat",
    messageId: "a1",
  });
  assert.deepEqual(ledger.exchanges, [CAT]);
  assert.deepEqual(record(ledger, TEA, VET).exchanges, [CAT, TEA, VET]);
});

test("a known turn cannot grow by a message of another turn", () => {
  const grown = { ...CAT, messages: [...CAT.messages, VET.messages[0]] };
  refuses("message-conflict", () => record(ledgerOf(CAT, VET), grown), {
    lineage: "chat-a",
    turn: "turn-cat",
    messageId: "a3",
  });
});

test("a removal does not hide a wrong author or another order", () => {
  const removed = withMessage(CAT, "a1", { text: null });
  for (const code of ["author-conflict", "order-conflict"]) {
    const [, copy] = CONTRADICTIONS.find(([known]) => known === code);
    assert.throws(() => record(ledgerOf(removed), copy), { code });
  }
});

// Order

const at = (lineage, ordinal, startedAt) => ({
  lineage,
  turn: `${lineage}-${ordinal}`,
  ordinal,
  startedAt,
  outcome: "completed",
  messages: [],
});

function hasOrder(turns, expected) {
  for (const order of ordersOf(turns)) {
    assert.deepEqual(turnsOf(ledgerOf(...order)), expected);
  }
}

test("a chat follows its ordinals, even when the clock steps back", () => {
  hasOrder(
    [at("a", 2, 900), at("a", 10, 950), at("a", 1, 1000)],
    ["a-1", "a-2", "a-10"],
  );
});

test("a turn without a known time stays with the turn before it", () => {
  hasOrder(
    [at("a", 1, 0), at("a", 2, 100), at("a", 3, 0), at("b", 1, 90)],
    ["a-1", "b-1", "a-2", "a-3"],
  );
});

test("chats are joined by time", () => {
  hasOrder(
    [at("a", 1, 100), at("a", 2, 300), at("b", 7, 200), at("b", 8, 400)],
    ["a-1", "b-7", "a-2", "b-8"],
  );
});

test("a clock that steps back cannot make the order run in a circle", () => {
  // By ordinal a-1 is before a-2, by time a-2 is before b-1 and b-1 before a-1.
  hasOrder(
    [at("a", 1, 100), at("a", 2, 50), at("b", 1, 60)],
    ["b-1", "a-1", "a-2"],
  );
});

test("equal times have one order on every machine", () => {
  // In every alphabet "ä" is near "a". By its code it is after "z".
  hasOrder(
    [at("z", 1, 5), at("ä", 1, 5), at("a", 1, 5), at("a", 2, 5)],
    ["a-1", "a-2", "z-1", "ä-1"],
  );
});

// Snapshot

test("a saved ledger comes back equal and goes on", () => {
  const ledger = ledgerOf(
    readAt(2, withMessage(CAT, "a2", { text: null })),
    readAt(
      2,
      withMessage(TEA, "b1", { text: 'Tee \u{1F375}\r\n\u2028\0 "чай"' }),
    ),
    readAt(2, withMessage(VET, "a3", { text: "" })),
  );
  const restored = reopen(ledger);
  assert.deepEqual(restored, ledger);
  assert.equal(save(restored), save(ledger));
  assert.deepEqual(reopen(createLedger()), createLedger());

  assert.equal(record(restored, CAT, TEA, VET), restored);
  const next = at("chat-a", 3, 4000);
  assert.deepEqual(record(restored, next), record(ledger, next));
  refuses("text-conflict", () => record(restored, readAt(2, VET)), {
    lineage: "chat-a",
    turn: "turn-vet",
    messageId: "a3",
  });
});

test("the order inside a saved ledger is not trusted", () => {
  const ledger = ledgerOf(CAT, TEA, VET);
  const exchanges = ledger.exchanges.toReversed();
  assert.deepEqual(restoreLedger({ version: 1, exchanges }), ledger);
});

test("a damaged saved ledger is refused as a whole", () => {
  const damaged = [
    ...[undefined, null, "", "{}", 1, [], {}],
    { version: 1 },
    { exchanges: [] },
    { version: "1", exchanges: [] },
    { version: "2", exchanges: [] },
    { version: 0, exchanges: [] },
    { version: 1, exchanges: {} },
    { version: 1, exchanges: [null] },
    { version: 1, exchanges: [CAT], checked: true },
    { version: 1, exchanges: [CAT, CAT] },
    { version: 1, exchanges: [CAT, { ...CAT, ordinal: 2 }] },
    {
      version: 1,
      exchanges: [CAT, withMessage(VET, "a3", { text: undefined })],
    },
  ];
  for (const saved of damaged) {
    refuses("invalid-input", () => restoreLedger(saved));
  }
  for (const [code, copy] of CONTRADICTIONS) {
    if (copy.turn === CAT.turn) continue;
    const exchanges = [CAT, copy];
    assert.throws(() => restoreLedger({ version: 1, exchanges }), { code });
  }
});

test("a newer saved ledger is refused as newer, not as damaged", () => {
  const saved = { version: 2, exchanges: { all: [] }, more: true };
  refuses("newer-version", () => restoreLedger(saved));
});

test("only a ledger made here can be recorded in", () => {
  const ledger = ledgerOf(CAT);
  for (const other of [undefined, null, {}, { ...ledger }, [CAT]]) {
    refuses("invalid-input", () => recordExchanges(other, [TEA]));
  }
});

// Input

test("a malformed copy is refused", () => {
  const { outcome: _, ...open } = CAT;
  const { text: __, ...silent } = CAT.messages[0];
  const holes = CAT.messages.slice();
  holes.length = 3;
  const malformed = [
    ...[undefined, null, "turn-cat", [], {}],
    open,
    { ...CAT, companion: "c1" },
    { ...CAT, messages: undefined },
    { ...CAT, messages: { 0: CAT.messages[0], length: 1 } },
    { ...CAT, messages: holes },
    { ...CAT, messages: [silent] },
    { ...CAT, messages: [CAT.messages[0], CAT.messages[0]] },
    withMessage(CAT, "a1", { removed: true }),
    withMessage(CAT, "a1", { text: undefined }),
    withMessage(CAT, "a1", { text: 5 }),
    withMessage(CAT, "a1", { text: "Tea \u{1F375}".slice(0, -1) }),
  ];
  for (const value of [undefined, null, 5, "", " a", "a\n", "a\0b", "\ud83c"]) {
    malformed.push({ ...CAT, lineage: value }, { ...CAT, turn: value });
    malformed.push(withMessage(CAT, "a1", { id: value }));
  }
  for (const value of [undefined, null, "1", -1, 1.5, NaN, Infinity, 2 ** 53]) {
    malformed.push({ ...CAT, ordinal: value }, { ...CAT, startedAt: value });
    malformed.push(withMessage(CAT, "a1", { revision: value }));
  }
  const ledger = ledgerOf(TEA);
  for (const copy of malformed) {
    refuses("invalid-input", () => record(ledger, VET, copy));
  }
  for (const batch of [undefined, null, CAT, new Set([CAT])]) {
    refuses("invalid-input", () => recordExchanges(ledger, batch));
  }
  assert.deepEqual(ledger, ledgerOf(TEA));
});

test("ids may hold any sign and never run into each other", () => {
  const ids = [
    ...["a", "b", "1", "__proto__", "toString"],
    // Joined by a sign, "a,b" and "a" would be "a" and "b,a".
    ...["a,b", "b,a", 'a","b', 'b","a'],
  ];
  const turns = ids.flatMap((lineage) =>
    ids.map((turn, ordinal) => ({
      ...at(lineage, ordinal, 0),
      turn,
      messages: [operator(turn, `${lineage} ${turn}`)],
    })),
  );
  const ledger = ledgerOf(...turns);
  assert.equal(ledger.exchanges.length, ids.length ** 2);
  assert.equal(record(ledger, ...turns), ledger);
  for (const { lineage, turn, messages } of ledger.exchanges) {
    assert.equal(messages[0].text, `${lineage} ${turn}`);
  }
});

test("a negative zero is the zero it is saved as", () => {
  const zero = { ...readAt(-0, CAT), ordinal: -0, startedAt: -0 };
  assert.deepEqual(reopen(ledgerOf(zero)), ledgerOf(zero));
});

test("the ledger shares nothing with the caller", () => {
  const input = structuredClone([CAT]);
  const { ledger } = recordExchanges(createLedger(), input);
  const saved = JSON.parse(save(ledger));
  const restored = restoreLedger(saved);
  for (const [exchange] of [input, saved.exchanges]) {
    exchange.turn = "changed";
    exchange.messages[0].text = "changed";
    exchange.messages.pop();
  }
  assert.deepEqual(ledger.exchanges, [CAT]);
  assert.deepEqual(restored, ledger);

  const parts = (value) =>
    typeof value === "object" && value !== null
      ? [value, ...Object.values(value).flatMap(parts)]
      : [];
  const grown = record(ledger, VET, readAt(2, CAT));
  for (const part of [ledger, restored, grown].flatMap(parts)) {
    assert.ok(Object.isFrozen(part), inspect(part));
  }
});

test("what was checked is what is kept", () => {
  let reads = 0;
  const sly = {
    ...CAT.messages[0],
    get text() {
      reads += 1;
      return reads === 1 ? "The cat is ill." : 42;
    },
  };
  const ledger = ledgerOf({ ...CAT, messages: [sly, CAT.messages[1]] });
  assert.deepEqual(ledger.exchanges, [CAT]);
});

test("an error never repeats what was said", () => {
  const secret = "invented-secret";
  const quiet = (action) =>
    assert.throws(action, (error) => {
      assert.ok(error instanceof LedgerError);
      assert.equal(inspect(error, { depth: 9 }).includes(secret), false);
      return true;
    });
  const spoken = withMessage(CAT, "a2", { text: secret });
  quiet(() => record(ledgerOf(CAT), spoken));
  quiet(() => record(ledgerOf(spoken), CAT));
  quiet(() => ledgerOf(withMessage(spoken, "a2", { revision: -1 })));
  quiet(() => ledgerOf({ ...CAT, outcome: secret }));
  quiet(() => ledgerOf(withMessage(CAT, "a1", { [secret]: secret })));
  quiet(() => restoreLedger({ version: 1, exchanges: [], [secret]: secret }));
});

// Random histories

/** Whole numbers below a limit, always the same ones for a seed. */
function numbersFrom(seed) {
  let state = seed;
  return (limit) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
}

/**
 * Chats that grow, get edited and lose messages, and copies taken meanwhile.
 * Some messages are deleted in the ledger only: the chat goes on delivering them.
 */
function inventHistory(pick) {
  const chats = ["a", "b", "c"].map((lineage) => ({ lineage, turns: [] }));
  const revisions = new Map(chats.map((chat) => [chat, 0]));
  const deleted = new Set();
  const copies = [];
  const deliver = (chat, turn, length = turn.messages.length) =>
    copies.push(readAt(revisions.get(chat), cut(turn, length)));
  for (let step = 0; step < 60; step += 1) {
    const chat = chats[pick(chats.length)];
    const turn = chat.turns[pick(chat.turns.length)];
    const message = turn?.messages[pick(turn.messages.length)];
    const action = pick(5);
    if (action === 0 || !message) {
      const { lineage, turns } = chat;
      const ordinal = turns.length + 1;
      const messages = Array.from({ length: pick(4) }, (_, place) =>
        said(["operator", "companion"][pick(2)])(`${ordinal}.${place}`, "new"),
      );
      turns.push({ ...at(lineage, ordinal, pick(100)), messages });
    } else if (action === 1) {
      // Few texts, so that a message often gets an earlier text back.
      if (message.text !== null) message.text = ["x", "y", "new"][pick(3)];
      revisions.set(chat, revisions.get(chat) + 1);
    } else if (action === 2 && pick(3) === 0) {
      message.text = null;
      revisions.set(chat, revisions.get(chat) + 1);
    } else if (action === 3 && pick(3) === 0) {
      deleted.add(message);
      deliver(chat, withMessage(turn, message.id, { text: null }));
    } else {
      deliver(chat, turn, pick(turn.messages.length + 1));
    }
  }
  for (const chat of chats) for (const turn of chat.turns) deliver(chat, turn);
  // Joins the chats turn by turn: the next one is the one that started first.
  const expected = [];
  const lastState = (message) =>
    deleted.has(message) ? { ...message, text: null } : message;
  const queues = chats.map((chat) =>
    chat.turns.map((turn) =>
      readAt(revisions.get(chat), {
        ...turn,
        messages: turn.messages.map(lastState),
      }),
    ),
  );
  while (queues.some((queue) => queue.length > 0)) {
    const [next] = queues
      .filter((queue) => queue.length > 0)
      .sort((a, b) => a[0].startedAt - b[0].startedAt);
    expected.push(next.shift());
  }
  return { copies, expected };
}

test("any delivery of a random history ends in its last state", () => {
  let edits = 0;
  for (let seed = 1; seed <= 200; seed += 1) {
    const pick = numbersFrom(seed);
    const { copies, expected } = inventHistory(pick);
    let ledger = createLedger();
    while (copies.length > 0) {
      const batch = Array.from({ length: Math.min(3, copies.length) }, () =>
        copies.splice(pick(copies.length), 1).at(0),
      );
      const { ledger: next, changes } = recordExchanges(ledger, batch);
      edits += changes.filter(({ change }) => change === "replaced").length;
      ledger = pick(4) === 0 ? reopen(next) : next;
    }
    assert.deepEqual(ledger.exchanges, expected, `seed ${seed}`);
  }
  assert.ok(edits > 100, `${edits} edits`);
});

test("audit_c14_regression", () => {
  const unknown = { ...CAT, outcome: "unknown" };
  const { ledger } = recordExchanges(createLedger(), [unknown, CAT, unknown]);
  assert.deepEqual(ledger.exchanges, [CAT]);
  const edit = { ...unknown, messages: [operator("a1", null, 2)] };
  const next = recordExchanges(ledger, [edit, CAT]).ledger;
  assert.equal(next.exchanges[0].messages[0].text, null);
  assert.equal(next.exchanges[0].outcome, "completed");
});

test("audit_c14_control", () => {
  const { ledger } = recordExchanges(createLedger(), [CAT]);
  assert.throws(() => recordExchanges(ledger, [VET, { ...CAT, outcome: "cancelled" }]), { code: "turn-conflict" });
  assert.deepEqual(ledger.exchanges, [CAT]);
});
