// Runs the real filter, chunker and queue together. The engine and the device
// are stand-ins whose audio is text. Every reply here is invented.
//
// Run: node --test turn.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SpeechQueue } from "../playback/playback.mjs";
import { startTurn } from "./turn.mjs";

const GRAMMAR = {
  marker: { open: "{{", close: "}}", position: "start" },
  controlElements: ["reason"],
  toolPayloads: [{ open: "<<call>>", close: "<</call>>" }],
  engineTags: ["(laughs)"],
  credentials: [
    { prefix: "tok_", alphabet: "a-z0-9", min: 8 },
    { label: "TEST KEY" },
  ],
};

const encode = (text) => new TextEncoder().encode(text);
/** Lets everything run that needs no answer from the test. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** Answers at once and keeps every request. */
function quickEngine() {
  const requests = [];
  return {
    requests,
    async *synthesize({ text, voice }) {
      requests.push({ text, voice });
      yield text;
    },
  };
}
function quickSink() {
  const written = [];
  return {
    written,
    write: async (chunk) => void written.push(chunk),
    drain: async () => {},
    stop: async () => 0,
  };
}

/** Answers that wait until the test gives them, in the order of the calls. */
function answers() {
  const waiting = [];
  return {
    later: (value) =>
      new Promise((resolve) => waiting.push(() => resolve(value))),
    /** Gives the oldest one. Says whether there was any. */
    next() {
      const give = waiting.shift();
      give?.();
      return give !== undefined;
    },
  };
}

/** Gives two chunks for a sentence, one by one, also long after an abort. */
function slowEngine() {
  const { later, next } = answers();
  return {
    next,
    async *synthesize({ text }) {
      yield await later(`${text} 1/2`);
      yield await later(`${text} 2/2`);
    },
  };
}
function slowSink() {
  const { later, next } = answers();
  const written = [];
  return {
    next,
    written,
    write(chunk) {
      written.push(chunk);
      return later();
    },
    drain: () => later(),
    stop: () => later(0),
  };
}

/** A turn of "chat-a", which has the floor. */
function setUp({ engine = quickEngine(), sink = quickSink() } = {}) {
  const speech = new SpeechQueue({ engine, sink });
  speech.switchChat("chat-a");
  const start = (chat = "chat-a", onReady) =>
    startTurn({
      ...{ queue: speech, chat, grammar: GRAMMAR, maxLength: 200, onReady },
    });
  return { engine, sink, speech, start, turn: start() };
}

/** Gives every answer that is still due, until nothing is asked any more. */
async function answerAll({ engine, sink }) {
  while ([engine.next(), sink.next()].includes(true)) await settled();
}

/** Writes a whole segment, in one piece or in several. */
function say(turn, message, ...pieces) {
  const segment = turn.openSegment({ message });
  for (const piece of pieces) segment.write(encode(piece));
  segment.close();
}

it("drops held speech and makes a delayed release harmless", async () => {
  const { sink, start } = setUp();
  let release;
  const turn = start("chat-a", (_, go) => { release = go; });
  say(turn, "m1", "Раз. Два.");
  await turn.stopMessage("m1");
  assert.equal(turn.eligible("m1"), false);
  assert.equal(release(), false);
  await settled();
  assert.deepEqual(sink.written, []);
});

describe("a reply that is being written", () => {
  it("is heard sentence by sentence before it is complete", async () => {
    const log = [];
    const sink = quickSink();
    sink.write = async (chunk) => void log.push(`heard: ${chunk}`);
    const segment = setUp({ sink }).turn.openSegment({ message: "m1" });
    for (const piece of [
      "Сборка гот",
      "ова. Сейч",
      "ас идут тесты. Ост",
      "алось немного.",
    ]) {
      log.push(`arrived: ${piece}`);
      segment.write(encode(piece));
      await settled();
    }
    log.push("the segment ends");
    segment.close();
    await settled();
    assert.deepEqual(log, [
      "arrived: Сборка гот",
      "arrived: ова. Сейч",
      "heard: Сборка готова.",
      "arrived: ас идут тесты. Ост",
      "heard: Сейчас идут тесты.",
      "arrived: алось немного.",
      "the segment ends",
      "heard: Осталось немного.",
    ]);
  });

  it("speaks every segment with its own voice and joins no two of them", async () => {
    const { turn, engine, sink } = setUp();
    const speak = (voice, text) => {
      const segment = turn.openSegment({ message: "m1", voice });
      segment.write(encode(text));
      segment.close();
    };
    speak({ emotion: "calm" }, "Смотрю журнал");
    speak({ emotion: "tense" }, "Там ошибка! И ещё одна");
    speak(undefined, "Исправляю.");
    await settled();
    assert.deepEqual(engine.requests, [
      { text: "Смотрю журнал", voice: { emotion: "calm" } },
      { text: "Там ошибка!", voice: { emotion: "tense" } },
      { text: "И ещё одна", voice: { emotion: "tense" } },
      { text: "Исправляю.", voice: undefined },
    ]);
    assert.deepEqual(
      sink.written,
      engine.requests.map(({ text }) => text),
    );
  });

  it("leaves out what has no sound", async () => {
    const { turn, engine } = setUp();
    say(turn, "m1", "Да!\n\n---\n\n🎉\n\n42.\n\n...");
    say(turn, "m2", "👍");
    await settled();
    assert.deepEqual(
      engine.requests.map(({ text }) => text),
      ["Да!", "сорок два."],
    );
  });

  it("stays silent in a chat that does not have the floor", async () => {
    const { turn, start, sink } = setUp();
    say(start("chat-b"), "m1", "Чужой ответ.");
    say(turn, "m1", "Свой ответ.");
    await settled();
    assert.deepEqual(sink.written, ["Свой ответ."]);
  });

  it("fails loudly when its bytes are not text", async () => {
    const { turn, sink } = setUp();
    const segment = turn.openSegment({ message: "m1" });
    segment.write(encode("Сборка готова. Тес"));
    assert.throws(() => segment.write(Uint8Array.of(0xff)), {
      code: "invalid-utf8",
    });
    assert.throws(() => segment.close(), { code: "closed" });
    await settled();
    assert.deepEqual(sink.written, ["Сборка готова."]);
  });
});

describe("control text (K-V3a)", () => {
  const REPLY = [
    "{{emotion: warm. Очень.}} Сбор\u200Bка \u001B[31mготова\u001B[0m. ",
    "<reason>Похвалю себя. Или не надо?</reason>",
    '<<call>>{"text": "Запусти тесты."}<</call>>\n',
    "```sh\nnpm test # Проверка. Ещё одна.\n```\n",
    '(laughs) <prosody rate="fast">Тесты</prosody> идут дальше. ',
    "Старый ключ tok_1abc23def456 уже не нужен.\n",
    "-----BEGIN TEST KEY-----\nabc. Def.\n-----END TEST KEY-----\n",
    "Осталось {{немного}}.",
  ].join("");
  const SPOKEN = [
    "Сборка готова.",
    "Тесты идут дальше.",
    "Старый ключ уже не нужен.",
    "Осталось немного.",
  ];
  const BYTES = encode(REPLY);

  /** What the engine was asked for when a segment arrives in these pieces. */
  async function speak(...pieces) {
    const { turn, engine, sink, speech } = setUp();
    const segment = turn.openSegment({ message: "m1" });
    for (const piece of pieces) {
      segment.write(piece);
      await settled();
    }
    segment.close();
    while (speech.snapshot().utterances.length > 0) await settled();
    const texts = engine.requests.map(({ text }) => text);
    assert.deepEqual(sink.written, texts);
    return texts;
  }

  it("reaches neither engine nor device, wherever the stream is cut", async () => {
    for (let at = 0; at <= BYTES.length; at += 1) {
      const texts = await speak(BYTES.subarray(0, at), BYTES.subarray(at));
      assert.deepEqual(texts, SPOKEN, `cut after byte ${at}`);
    }
    const single = Array.from(BYTES, (byte) => Uint8Array.of(byte));
    assert.deepEqual(await speak(...single), SPOKEN, "byte by byte");
  });

  it("gives back a last word that only looks like its start", async () => {
    assert.deepEqual(await speak(encode("По-английски: to")), [
      "По-английски: to",
    ]);
  });

  it("reaches neither of them when the reply breaks off", async () => {
    const whole = SPOKEN.join(" ");
    for (let at = 0; at <= BYTES.length; at += 1) {
      const text = (await speak(BYTES.subarray(0, at))).join(" ");
      // At the very end the filter still passes on symbols, which have no sound,
      // and "tok", the start of every key, which could be a word.
      const heard = text.replace(/(?: to?k?)?[^\p{L}\p{N}]*$/u, "");
      assert.ok(whole.startsWith(heard), `ends after byte ${at}: ${text}`);
    }
  });
});

/**
 * A turn step by step: two messages, the first one in two segments. "audio" is
 * the next chunk of the engine, "played" the next answer of the device.
 */
const TURN = [
  ["open", "m1"],
  ["write", "Первая готова. Втор"],
  ["audio"],
  ["write", "ая готова. Третья готова. Четвёр"],
  ["audio"],
  ["audio"],
  ["played"],
  ["played"],
  ["write", "тая готова."],
  ["played"],
  ["audio"],
  ["close"],
  ["played"],
  ["open", "m1"],
  ["write", "Пятая готова. Шестая го"],
  ["audio"],
  ["write", "това."],
  ["close"],
  ["audio"],
  ["open", "m2"],
  ["write", "Седьмая готова. Вось"],
  ["played"],
  ["write", "мая готова."],
  ["close"],
  ["audio"],
  ["played"],
];
const NEXT_MESSAGE = TURN.findIndex(([, detail]) => detail === "m2");
const chunks = (...names) =>
  names.flatMap((name) => [`${name} готова. 1/2`, `${name} готова. 2/2`]);
const FIRST = ["Первая", "Вторая", "Третья", "Четвёртая", "Пятая", "Шестая"];
const SECOND = ["Седьмая", "Восьмая"];

/**
 * Runs the turn with `act` before step `at`, and then until the engine and the
 * device have nothing left to answer. Returns what the device got after `act`,
 * what it got at all, and in which states the sentences were.
 */
async function runTurn(at, act) {
  const engine = slowEngine();
  const sink = slowSink();
  const { speech, turn } = setUp({ engine, sink });
  let segment;
  const run = {
    open(message) {
      segment = turn.openSegment({ message });
    },
    write: (text) => segment.write(encode(text)),
    close: () => segment.close(),
    audio: engine.next,
    played: sink.next,
  };
  let states;
  let before;
  for (const [index, [step, detail]] of TURN.entries()) {
    if (index === at) {
      states = speech.snapshot().utterances.map(({ state }) => state);
      act({ speech, turn });
      before = sink.written.length;
    }
    run[step](detail);
    await settled();
  }
  await answerAll({ engine, sink });
  assert.deepEqual(speech.snapshot().utterances, [], "nothing is stuck");
  const { written } = sink;
  return { heard: written.slice(before), written, states };
}

describe("what is late (K-V5a)", () => {
  it("is heard when nothing was stopped", async () => {
    const { heard } = await runTurn(0, () => {});
    assert.deepEqual(heard, chunks(...FIRST, ...SECOND));
  });

  const ends = {
    "the turn was stopped": [({ turn }) => turn.stop(), []],
    "the chat was left": [({ speech }) => speech.switchChat("chat-b"), []],
    "the chat was switched off": [({ speech }) => speech.switchChat(null), []],
    // A message that begins later is heard: it can answer a new question.
    "speaking was stopped": [
      ({ speech }) => speech.stop({ fade: true }),
      chunks(...SECOND),
    ],
  };
  for (const [name, [act, later]] of Object.entries(ends))
    it(`is not heard when ${name}, at any moment`, async () => {
      const seen = new Set();
      // Before the first step no message has begun yet.
      for (let at = 1; at < TURN.length; at += 1) {
        const { heard, states } = await runTurn(at, act);
        const expected = at <= NEXT_MESSAGE ? later : [];
        assert.deepEqual(heard, expected, `before step ${at}`);
        for (const state of states) seen.add(state);
      }
      assert.deepEqual([...seen].sort(), ["playing", "queued", "synthesizing"]);
    });

  for (const [message, own, others] of [
    ["m1", FIRST, SECOND],
    ["m2", SECOND, FIRST],
  ])
    it(`is not heard when only ${message} was stopped, and the other message is, at any moment`, async () => {
      const act = ({ turn }) => turn.stopMessage(message);
      const isOf = (names) => (chunk) => chunks(...names).includes(chunk);
      for (let at = 0; at < TURN.length; at += 1) {
        const { heard, written } = await runTurn(at, act);
        const when = `before step ${at}`;
        assert.deepEqual(heard.filter(isOf(own)), [], when);
        assert.deepEqual(written.filter(isOf(others)), chunks(...others), when);
      }
    });

  it("is not heard when the turn was stopped before it said anything", async () => {
    const { heard } = await runTurn(0, ({ turn }) => turn.stop());
    assert.deepEqual(heard, []);
  });

  it("is not heard once the queue is closed, and a new message is refused", async () => {
    const engine = slowEngine();
    const sink = slowSink();
    const { speech, turn } = setUp({ engine, sink });
    const segment = turn.openSegment({ message: "m1" });
    segment.write(encode("Первая готова. Вторая го"));
    await settled();
    engine.next();
    await settled();
    speech.close();
    segment.write(encode("това. Третья готова."));
    segment.close();
    assert.throws(() => say(turn, "m2", "Четвёртая готова."), {
      code: "closed",
    });
    await answerAll({ engine, sink });
    assert.deepEqual(sink.written, ["Первая готова. 1/2"]);
  });
});

describe("a message that has to be released", () => {
  it("is silent until then, and again after hold()", async () => {
    const { start, sink } = setUp();
    const asked = [];
    const turn = start("chat-a", (message, release) => {
      asked.push({ message, release });
    });
    say(turn, "m1", "Раз. Два.");
    say(turn, "m2", "Три.");
    await settled();
    assert.deepEqual(
      asked.map(({ message }) => message),
      ["m1", "m2"],
    );
    assert.deepEqual(sink.written, []);
    assert.equal(asked[0].release(), true);
    say(turn, "m1", "Четыре.");
    await settled();
    assert.deepEqual(sink.written, ["Раз.", "Два.", "Четыре."]);
    turn.hold("m1");
    say(turn, "m1", "Пять. Шесть.");
    await settled();
    assert.equal(asked.length, 3);
    assert.equal(asked[2].message, "m1");
    assert.equal(sink.written.length, 3);
    assert.equal(asked[2].release(), true);
    await settled();
    assert.deepEqual(sink.written.slice(3), ["Пять.", "Шесть."]);
  });

  it("stays silent when it was stopped before", async () => {
    const { start, sink } = setUp();
    const asked = [];
    const turn = start("chat-a", (message, release) => {
      asked.push({ message, release });
    });
    say(turn, "m1", "Раз.");
    say(turn, "m2", "Два.");
    turn.stopMessage("m1");
    assert.equal(asked[0].release(), false);
    assert.equal(asked[1].release(), true);
    say(turn, "m1", "Три.");
    turn.hold("m1");
    say(turn, "m1", "Четыре.");
    await settled();
    assert.equal(asked.length, 2);
    assert.deepEqual(sink.written, ["Два."]);
  });
});

describe("stopping a turn", () => {
  it("leaves the next turn its voice", async () => {
    const { turn, start, sink } = setUp();
    say(turn, "m1", "Старый ответ.");
    await settled();
    turn.stop();
    const next = start();
    say(turn, "m2", "Поздний ответ.");
    say(next, "m3", "Новый ответ.");
    await settled();
    assert.deepEqual(sink.written, ["Старый ответ.", "Новый ответ."]);
  });

  it("does not silence the chat that has the floor by now", async () => {
    const engine = slowEngine();
    const sink = slowSink();
    const { speech, turn, start } = setUp({ engine, sink });
    say(turn, "m1", "Первая готова.");
    await settled();
    speech.switchChat("chat-b");
    say(start("chat-b"), "m2", "Вторая готова.");
    await settled();
    turn.stop();
    await answerAll({ engine, sink });
    assert.deepEqual(sink.written, chunks("Вторая"));
  });

  it("tells when the device is silent", async () => {
    const engine = slowEngine();
    const sink = slowSink();
    const { turn } = setUp({ engine, sink });
    say(turn, "m1", "Первая готова.");
    say(turn, "m2", "Вторая готова.");
    await settled();
    engine.next();
    await settled();
    let silent = false;
    turn.stop().then(() => {
      silent = true;
    });
    sink.next(); // The write that the stop has cut off.
    await settled();
    assert.equal(silent, false);
    sink.next();
    await settled();
    assert.equal(silent, true);
    await turn.stop();
  });

  it("reports a device that could not stop to a caller who waits for it", async () => {
    const sink = quickSink();
    sink.drain = () => new Promise(() => {});
    sink.stop = async () => {
      throw new Error("The device does not answer.");
    };
    const { turn } = setUp({ sink });
    say(turn, "m1", "Сборка готова.");
    await settled();
    const silence = turn.stop();
    await settled(); // An unhandled rejection would fail this test.
    await assert.rejects(silence, /does not answer/);
  });
});
