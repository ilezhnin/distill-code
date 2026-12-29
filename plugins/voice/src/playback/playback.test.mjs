import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PlaybackError, SpeechQueue } from "./playback.mjs";

/** Lets everything run that needs no answer from the test. */
const settled = () => new Promise((resolve) => setImmediate(resolve));

/** An engine that the test answers by hand, also long after an abort. */
function handEngine() {
  const calls = [];
  return {
    calls,
    synthesize({ text, voice }, { signal }) {
      const answers = [];
      let news = Promise.withResolvers();
      const answer = (value) => {
        answers.push(value);
        news.resolve();
      };
      const call = {
        text,
        voice,
        signal,
        give: (chunk) => answer({ chunk }),
        fail: (error) => answer({ error }),
        end: () => answer({ end: true }),
        /** The whole audio at once. Its only chunk is named like the text. */
        finish() {
          call.give(text);
          call.end();
        },
      };
      calls.push(call);
      return (async function* () {
        for (;;) {
          while (answers.length === 0) {
            news = Promise.withResolvers();
            await news.promise;
          }
          const { chunk, error, end } = answers.shift();
          if (error) throw error;
          if (end) return;
          yield chunk;
        }
      })();
    },
  };
}

/** A sink that the test answers by hand, also long after a stop. */
function handSink() {
  const calls = [];
  const call = (name, details) => {
    const { promise, resolve, reject } = Promise.withResolvers();
    calls.push({ name, ...details, resolve, reject });
    return promise;
  };
  return {
    calls,
    write: (chunk) => call("write", { chunk }),
    drain: () => call("drain"),
    stop: ({ fade }) => call("stop", { fade }),
    names: () => calls.map(({ name, chunk }) => chunk ?? name),
    last: () => calls.at(-1),
  };
}

/** Answers at once, like an engine and a device without any delay. */
const quickEngine = {
  async *synthesize({ text }) {
    yield text;
  },
};
it("drains partial audio and reports only one failure on truncation", async () => {
  const states = [];
  const sink = quickSink();
  let drains = 0;
  sink.drain = async () => { drains++; };
  const queue = new SpeechQueue({
    sink,
    engine: { async *synthesize() {
      yield "part";
      throw Object.assign(new Error("limit"), { code: "incomplete_speech" });
    } },
    onChange: ({ state }) => states.push(state),
  });
  await queue.switchChat("a");
  const refused = queue.openReply({ chat: "b", message: "x" });
  assert.equal(refused.isOver(), true);
  queue.openReply({ chat: "a", message: "m" }).say({ index: 0, text: "Hello" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(drains, 1);
  assert.deepEqual(states.filter((s) => ["spoken", "failed"].includes(s)), ["failed"]);
  await queue.close();
});

function quickSink() {
  const written = [];
  return {
    written,
    write: async (chunk) => void written.push(chunk),
    drain: async () => {},
    stop: async () => 0,
  };
}

/** A queue in which "chat-a" has the floor, and what it reported. */
function setUp({
  engine = handEngine(),
  sink = handSink(),
  onChange,
  ahead,
} = {}) {
  const changes = [];
  const speech = new SpeechQueue({
    engine,
    sink,
    ahead,
    onChange(change) {
      changes.push(change);
      onChange?.(change, speech);
    },
  });
  speech.switchChat("chat-a");
  const of = (index, message) =>
    changes.filter(
      (change) => change.index === index && change.message === message,
    );
  return {
    engine,
    sink,
    speech,
    changes,
    open: (message = "m1", chat = "chat-a") =>
      speech.openReply({ chat, message }),
    /** Every state an utterance went through. */
    path: (index, message = "m1") =>
      of(index, message)
        .map(({ state }) => state)
        .join(" "),
    last: (index, message = "m1") => of(index, message).at(-1),
    states: () => speech.snapshot().utterances.map(({ state }) => state),
  };
}

function sayAll(reply, ...texts) {
  return texts.map((text, index) => reply.say({ index, text }));
}

const refusal = (code) => (error) =>
  error instanceof PlaybackError && error.code === code;

describe("order", () => {
  it("synthesizes ahead while the first utterance plays, and plays one at a time", async () => {
    const { engine, sink, open, path, states } = setUp();
    const texts = () => engine.calls.map(({ text }) => text);
    assert.deepEqual(
      sayAll(open(), "one", "two", "three", "four"),
      Array(4).fill("queued"),
    );
    assert.deepEqual(texts(), ["one"], "one engine call at a time");

    engine.calls[0].finish();
    await settled();
    assert.deepEqual(sink.names(), ["one"]);
    engine.calls[1].finish();
    await settled();
    engine.calls[2].finish();
    await settled();
    assert.deepEqual(texts(), ["one", "two", "three"], "two ahead, no more");
    assert.deepEqual(sink.names(), ["one"], "the next ones wait");
    assert.deepEqual(states(), [
      "playing",
      "synthesizing",
      "synthesizing",
      "queued",
    ]);

    sink.last().resolve();
    await settled();
    assert.deepEqual(sink.names(), ["one", "drain"], "not heard to its end");
    sink.last().resolve();
    await settled();
    assert.deepEqual(sink.names(), ["one", "drain", "two"]);
    assert.deepEqual(texts(), ["one", "two", "three", "four"]);
    assert.equal(path(0), "queued synthesizing playing spoken");
  });

  it("plays from the first chunk and waits for the later ones", async () => {
    const { engine, sink, open, path } = setUp();
    sayAll(open(), "one");
    const [call] = engine.calls;
    call.give("1a");
    await settled();
    sink.last().resolve();
    await settled();
    assert.deepEqual(sink.names(), ["1a"], "no drain while audio is to come");
    call.give("1b");
    call.give("1c");
    await settled();
    assert.deepEqual(sink.names(), ["1a", "1b"], "the sink sets the pace");
    sink.last().resolve();
    await settled();
    sink.last().resolve();
    await settled();
    call.end();
    await settled();
    assert.deepEqual(sink.names(), ["1a", "1b", "1c", "drain"]);
    sink.last().resolve();
    await settled();
    assert.equal(path(0), "queued synthesizing playing spoken");
  });

  it("speaks several replies in the order in which they were said", async () => {
    const sink = quickSink();
    const speech = new SpeechQueue({ engine: quickEngine, sink }); // no listener
    speech.switchChat("chat-a");
    const first = speech.openReply({ chat: "chat-a", message: "m1" });
    const second = speech.openReply({ chat: "chat-a", message: "m2" });
    first.say({ index: 0, text: "a0" });
    second.say({ index: 0, text: "b0" });
    first.say({ index: 1, text: "a1" });
    second.say({ index: 1, text: "b1" });
    await settled();
    assert.deepEqual(sink.written, ["a0", "b0", "a1", "b1"]);
  });
});

describe("repeated, missing and changed segments", () => {
  it("speaks a repeated segment once, whatever became of the first", async () => {
    const { engine, sink, open, path } = setUp({ ahead: 0 });
    const reply = open();
    const repeat = () =>
      assert.deepEqual(sayAll(reply, "one", "two"), ["duplicate", "duplicate"]);
    sayAll(reply, "one", "two");
    repeat(); // synthesizing and queued
    engine.calls[0].finish();
    await settled();
    repeat(); // playing and queued
    sink.last().resolve();
    await settled();
    sink.last().resolve();
    await settled();
    engine.calls[1].fail(new Error("broken"));
    await settled();
    repeat(); // spoken and failed
    await settled();
    assert.equal(path(0), "queued synthesizing playing spoken");
    assert.equal(path(1), "queued synthesizing failed");
    assert.deepEqual(sink.names(), ["one", "drain"]);
    assert.equal(engine.calls.length, 2);
  });

  it("refuses a gap and a second text for a segment, and changes nothing", async () => {
    const { sink, open } = setUp({ engine: quickEngine, sink: quickSink() });
    const reply = open();
    assert.throws(
      () => reply.say({ index: 1, text: "two" }),
      refusal("index-gap"),
    );
    sayAll(reply, "one");
    assert.throws(
      () => reply.say({ index: 0, text: "private words" }),
      (error) =>
        refusal("index-conflict")(error) && !/private/.test(error.message),
    );
    assert.throws(
      () => reply.say({ index: 2, text: "three" }),
      refusal("index-gap"),
    );
    assert.equal(reply.say({ index: 1, text: "two" }), "queued");
    await settled();
    assert.deepEqual(sink.written, ["one", "two"]);
  });

  it("reads a message again only when it is opened again", async () => {
    const { sink, open } = setUp({ engine: quickEngine, sink: quickSink() });
    sayAll(open("m1"), "one");
    await settled();
    sayAll(open("m1"), "one");
    await settled();
    assert.deepEqual(sink.written, ["one", "one"]);
  });
});

// The rows of the interruption table that end something. "Keep speaking" makes
// no call until another chat takes the floor.
const ENDINGS = [
  {
    name: "Stop speaking on one message",
    act: ({ reply }) => reply.cancel({ fade: true }),
    fade: true,
  },
  {
    name: "a stopping turn, a new operator message, push-to-talk, a closed feed",
    act: ({ speech }) => speech.stop(),
  },
  {
    name: "leaving the chat at once, or another chat takes the floor",
    act: ({ speech }) => speech.switchChat("chat-b"),
  },
  {
    name: "leaving the chat at the end of the sentence",
    act: ({ speech }) => speech.switchChat(null, { finishSentence: true }),
    finishes: true,
  },
  {
    name: "voice switched off or the plugin disabled",
    act: ({ speech }) => speech.close(),
  },
];

describe("interruption (K-V4, K-V5a)", () => {
  for (const { name, act, fade = false, finishes = false } of ENDINGS) {
    it(name, async () => {
      const world = setUp({ ahead: 1 });
      const { engine, sink, speech, path, last, states } = world;
      const reply = world.open();
      sayAll(reply, "one", "two", "three");
      engine.calls[0].finish();
      await settled();
      assert.deepEqual(states(), ["playing", "synthesizing", "queued"]);
      const [writing] = sink.calls;

      let silent = false;
      const silence = act({ speech, reply }).then(() => {
        silent = true;
      });
      // In the same step, before anything else can run.
      assert.equal(engine.calls[1].signal.aborted, true);
      if (finishes) assert.deepEqual(sink.names(), ["one"]);
      else {
        assert.equal(sink.last().name, "stop");
        assert.equal(sink.last().fade, fade);
      }
      assert.equal(reply.say({ index: 3, text: "four" }), "cancelled");

      // The engine answers late, and so does the write that was cut off.
      engine.calls[1].finish();
      writing.resolve();
      await settled();
      assert.equal(silent, finishes, "silence is what the sink confirms");
      assert.deepEqual(sink.names(), ["one", finishes ? "drain" : "stop"]);
      sink.last().resolve(120);
      await silence;
      await settled();

      assert.equal(sink.calls.length, 2, "nothing is written afterwards");
      assert.equal(engine.calls.length, 2, "nothing is synthesized afterwards");
      const end = finishes ? "spoken" : "interrupted";
      assert.equal(path(0), `queued synthesizing playing ${end}`);
      assert.equal(last(0).position, finishes ? undefined : 120);
      assert.equal(path(1), "queued synthesizing cancelled");
      assert.equal(path(2), "queued cancelled");
      assert.deepEqual(speech.snapshot().utterances, []);
    });

    it(`${name}, before any sound`, async () => {
      const { engine, sink, speech, open, path } = setUp();
      const reply = open();
      sayAll(reply, "one", "two");
      await act({ speech, reply });
      engine.calls[0].finish();
      await settled();
      assert.equal(path(0), "queued synthesizing cancelled");
      assert.equal(path(1), "queued cancelled");
      assert.equal(engine.calls.length, 1);
      assert.deepEqual(sink.names(), [], "there was nothing to stop");
    });
  }

  it("lets the last sentence finish that is still being synthesized", async () => {
    const { engine, sink, speech, open, path } = setUp();
    sayAll(open(), "one", "two");
    engine.calls[0].give("1a");
    await settled();
    speech.switchChat("chat-b", { finishSentence: true });
    sayAll(open("m2", "chat-b"), "next chat");
    assert.equal(engine.calls[0].signal.aborted, false);
    sink.last().resolve();
    engine.calls[0].give("1b");
    engine.calls[0].end();
    await settled();
    engine.calls[1].finish();
    await settled();
    sink.last().resolve();
    await settled();
    assert.deepEqual(
      sink.names(),
      ["1a", "1b", "drain"],
      "one voice at a time",
    );
    sink.last().resolve();
    await settled();
    assert.deepEqual(sink.names(), ["1a", "1b", "drain", "next chat"]);
    assert.equal(path(0), "queued synthesizing playing spoken");
    assert.equal(path(1), "queued cancelled");
  });

  it("cuts off a finishing sentence with a hard stop", async () => {
    const { engine, sink, speech, open, path } = setUp();
    sayAll(open(), "one");
    engine.calls[0].finish();
    await settled();
    sink.last().resolve();
    await settled();
    const drain = sink.last();
    speech.switchChat(null, { finishSentence: true });
    speech.stop();
    assert.equal(sink.last().name, "stop");
    drain.resolve();
    sink.last().resolve(5);
    await settled();
    assert.equal(path(0), "queued synthesizing playing interrupted");
  });

  it("keeps speaking when the chat that has the floor is named again", async () => {
    const { sink, speech, open } = setUp({
      engine: quickEngine,
      sink: quickSink(),
    });
    const reply = open();
    sayAll(reply, "one", "two");
    speech.switchChat("chat-a");
    assert.equal(reply.say({ index: 2, text: "three" }), "queued");
    await settled();
    assert.deepEqual(sink.written, ["one", "two", "three"]);
  });

  it("cancels one reply and leaves the others in line", async () => {
    const { engine, sink, open, path } = setUp();
    const first = open("m1");
    const second = open("m2");
    sayAll(first, "a0", "a1");
    sayAll(second, "b0", "b1");
    engine.calls[0].finish();
    await settled();
    second.cancel();
    assert.deepEqual(sink.names(), ["a0"], "the playing reply goes on");
    engine.calls[1].finish();
    await settled();
    first.cancel();
    sayAll(open("m3"), "c0");
    engine.calls[2].finish();
    await settled();
    assert.deepEqual(
      sink.names(),
      ["a0", "stop"],
      "the device is not free yet",
    );
    sink.last().resolve(10);
    await settled();
    assert.deepEqual(sink.names(), ["a0", "stop", "c0"]);
    assert.equal(path(0, "m2"), "queued cancelled");
  });
});

describe("what is late (K-V5a, K-V5b)", () => {
  it("silences the rest of a reply that is stopped between two sentences", async () => {
    const { sink, speech, open } = setUp({
      engine: quickEngine,
      sink: quickSink(),
    });
    const reply = open("m1");
    const notBegun = open("m2");
    sayAll(reply, "one");
    await settled();
    await speech.stop();
    assert.equal(reply.say({ index: 1, text: "two" }), "cancelled");
    assert.equal(notBegun.say({ index: 0, text: "early" }), "cancelled");
    sayAll(open("m3"), "next");
    await settled();
    assert.deepEqual(sink.written, ["one", "next"]);
  });

  it("never speaks a reply that began without the floor", async () => {
    const { sink, speech, open, changes } = setUp({
      engine: quickEngine,
      sink: quickSink(),
    });
    const heardBefore = open("m1");
    sayAll(heardBefore, "one");
    await settled();
    speech.switchChat("chat-b");
    const away = open("m2");
    assert.deepEqual(sayAll(away, "two"), ["no-floor"]);
    speech.switchChat("chat-a");
    assert.deepEqual(sayAll(away, "two"), ["no-floor"]);
    assert.equal(heardBefore.say({ index: 1, text: "rest" }), "cancelled");
    await settled();
    assert.deepEqual(sink.written, ["one"]);
    assert.ok(changes.every(({ message }) => message === "m1"));
  });

  it("drops the rest of a sentence that ends while it is synthesized", async () => {
    const ENDS = {
      interrupted: ({ speech }) => speech.stop(),
      failed: ({ sink }) => sink.last().reject(new Error("unplugged")),
    };
    for (const [state, end] of Object.entries(ENDS)) {
      const world = setUp();
      const { engine, sink, open, last } = world;
      sayAll(open("m1"), "one");
      const [call] = engine.calls;
      call.give("1a");
      await settled();
      end(world);
      await settled();
      assert.equal(call.signal.aborted, true);
      call.give("1b");
      await settled();
      sink.last().resolve(0);
      await settled();
      assert.deepEqual(sink.names(), ["1a", "stop"]);
      assert.equal(last(0).state, state);
    }
  });

  it("does not take the answer to an abort for a failure", async () => {
    const { engine, sink, speech, open, path } = setUp();
    sayAll(open("m1"), "old");
    speech.stop();
    sayAll(open("m2"), "new", "newer");
    engine.calls[0].fail(new Error("aborted"));
    await settled();
    assert.equal(path(0, "m1"), "queued synthesizing cancelled");
    assert.equal(engine.calls.length, 2, "the new synthesis is still running");
    engine.calls[1].finish();
    await settled();
    assert.deepEqual(sink.names(), ["new"]);
  });

  it("leaves an engine that ignores the abort at its next chunk", async () => {
    let chunks = 0;
    let left = false;
    const { speech, open } = setUp({
      sink: quickSink(),
      engine: {
        async *synthesize() {
          try {
            for (;;) {
              await settled();
              chunks += 1;
              yield chunks;
            }
          } finally {
            left = true;
          }
        },
      },
    });
    sayAll(open(), "endless");
    while (chunks < 3) await settled();
    await speech.stop();
    const before = chunks;
    for (let turns = 0; turns < 5; turns += 1) await settled();
    assert.equal(left, true);
    assert.ok(chunks <= before + 1);
  });

  it("ignores what the sink still answers for a sentence that was cut off", async () => {
    for (const answer of ["resolve", "reject"]) {
      const { engine, sink, speech, open, path } = setUp();
      sayAll(open("m1"), "old");
      engine.calls[0].finish();
      await settled();
      const oldWrite = sink.last();
      speech.stop();
      sayAll(open("m2"), "new", "newer");
      engine.calls[1].finish();
      await settled();
      sink.last().resolve(0);
      await settled();
      assert.deepEqual(sink.names(), ["old", "stop", "new"]);
      oldWrite[answer](new Error("late"));
      await settled();
      assert.deepEqual(sink.names(), ["old", "stop", "new"]);
      assert.equal(path(0, "m2"), "queued synthesizing playing");
    }
  });
});

describe("a lost device (K-V4, K-V5b)", () => {
  /** "one" was playing, "two" was ready and "three" in the making. */
  async function loseDevice() {
    const world = setUp();
    const { engine, sink, open } = world;
    const reply = open();
    sayAll(reply, "one", "two", "three", "four");
    engine.calls[0].finish();
    await settled();
    engine.calls[1].finish();
    await settled();
    sink.last().reject(new Error("unplugged"));
    await settled();
    return { ...world, reply };
  }

  it("fails the playing utterance and plays the rest in order with new audio", async () => {
    const { engine, sink, reply, path, last, states } = await loseDevice();
    assert.equal(path(0), "queued synthesizing playing failed");
    assert.equal(last(0).cause, "sink");
    assert.equal(last(0).error.message, "unplugged");
    assert.deepEqual(states(), ["synthesizing", "queued", "queued"]);
    assert.equal(engine.calls[2].signal.aborted, true);
    engine.calls[2].give("stale three");
    engine.calls[2].end();
    engine.calls[3].give("new two");
    engine.calls[3].end();
    await settled();
    assert.deepEqual(sink.names(), ["one", "stop"], "not before the stop");
    sink.last().reject(new Error("still unplugged"));
    await settled();
    assert.deepEqual(sink.names(), ["one", "stop", "new two"]);
    assert.equal(reply.say({ index: 0, text: "one" }), "duplicate");
    engine.calls[4].finish();
    for (let answers = 0; answers < 6; answers += 1) {
      sink.last().resolve();
      engine.calls.at(-1).finish();
      await settled();
    }
    assert.deepEqual(sink.names().slice(2), [
      "new two",
      "drain",
      "three",
      "drain",
      "four",
      "drain",
    ]);
    assert.deepEqual(states(), []);
  });

  it("drops what waits when speech is stopped or moves on before the device is back", async () => {
    for (const act of [
      (speech) => speech.stop(),
      (speech) => speech.switchChat("chat-b"),
      (speech) => speech.close(),
    ]) {
      const { engine, sink, speech, last } = await loseDevice();
      const silence = act(speech);
      engine.calls[3].finish();
      sink.last().resolve(0);
      await silence;
      await settled();
      assert.deepEqual(sink.names(), ["one", "stop"]);
      assert.deepEqual(
        [0, 1, 2, 3].map((index) => last(index).state),
        ["failed", "cancelled", "cancelled", "cancelled"],
      );
    }
  });

  it("tries every utterance once when there is no device at all", async () => {
    const attempts = [];
    const { open, last } = setUp({
      engine: quickEngine,
      sink: {
        write(chunk) {
          attempts.push(chunk);
          throw new Error("no device");
        },
        drain: async () => {},
        stop: async () => 0,
      },
    });
    sayAll(open(), "one", "two", "three");
    await settled();
    assert.deepEqual(attempts, ["one", "two", "three"]);
    assert.deepEqual(
      [0, 1, 2].map((index) => last(index).state),
      ["failed", "failed", "failed"],
    );
  });
});

describe("a failing engine", () => {
  const FAILURES = {
    "throws at once": () => {
      throw new Error("no model");
    },
    "fails before any audio": async function* () {
      yield* [];
      throw new Error("no model");
    },
    "returns no audio": async function* () {},
    "returns samples instead of a stream": () => new Float32Array([0.1, 0.2]),
  };
  for (const [name, broken] of Object.entries(FAILURES)) {
    it(`${name}: reported, and the next utterance is spoken`, async () => {
      const { sink, open, path, last } = setUp({
        sink: quickSink(),
        engine: {
          synthesize: (request) =>
            request.text === "bad" ? broken() : quickEngine.synthesize(request),
        },
      });
      sayAll(open(), "bad", "good");
      await settled();
      assert.equal(path(0), "queued synthesizing failed");
      assert.equal(last(0).cause, "engine");
      assert.ok(last(0).error instanceof Error);
      assert.deepEqual(sink.written, ["good"]);
    });
  }

  it("plays what was made before it failed, and then reports it", async () => {
    const { engine, sink, open, path, last } = setUp();
    sayAll(open(), "one");
    engine.calls[0].give("1a");
    await settled();
    engine.calls[0].give("1b");
    engine.calls[0].fail(new Error("out of memory"));
    await settled();
    assert.equal(path(0), "queued synthesizing playing");
    for (const name of ["1a", "1b", "drain"]) {
      assert.equal(sink.names().at(-1), name);
      sink.last().resolve();
      await settled();
    }
    assert.equal(path(0), "queued synthesizing playing failed");
    assert.equal(last(0).error.message, "out of memory");
  });
});

describe("teardown", () => {
  it("refuses new work, keeps quiet and can be repeated", async () => {
    const { engine, sink, speech, open } = setUp();
    const reply = open();
    sayAll(reply, "one", "two");
    engine.calls[0].finish();
    await settled();
    const first = speech.close();
    const second = speech.close();
    assert.equal(sink.calls.filter(({ name }) => name === "stop").length, 1);
    sink.last().resolve(0);
    await Promise.all([first, second]);
    await speech.close();

    assert.equal(reply.say({ index: 2, text: "three" }), "cancelled");
    await reply.cancel();
    await speech.stop();
    assert.throws(() => open(), refusal("closed"));
    assert.throws(() => speech.switchChat("chat-a"), refusal("closed"));
    assert.throws(() => speech.switchChat(null), refusal("closed"));
    engine.calls[1].finish();
    await settled();
    assert.deepEqual(sink.names(), ["one", "stop"]);
    assert.equal(engine.calls.length, 2);
    assert.deepEqual(speech.snapshot(), {
      chat: null,
      stopping: false,
      utterances: [],
    });
  });

  it("does not touch the sink when nothing plays, and a new queue starts silent (K-V6)", async () => {
    const { engine, sink, speech, open } = setUp();
    sayAll(open(), "one");
    await speech.close();
    setUp({ engine, sink });
    engine.calls[0].finish();
    await settled();
    assert.deepEqual(sink.names(), []);
    assert.equal(engine.calls.length, 1);
  });

  it("says when the sink could not stop, and speaks again afterwards", async () => {
    for (const stop of [
      () => Promise.reject(new Error("stuck")),
      () => {
        throw new Error("stuck");
      },
    ]) {
      const hand = handSink();
      const { engine, sink, speech, open, last } = setUp({
        sink: { ...hand, stop },
      });
      sayAll(open("m1"), "one");
      engine.calls[0].finish();
      await settled();
      speech.stop(); // nobody waits for this promise
      assert.equal(speech.snapshot().stopping, true);
      await assert.rejects(speech.stop(), /stuck/);
      assert.equal(last(0).state, "interrupted");
      assert.equal(last(0).error.message, "stuck");
      await speech.stop(); // nothing plays any more
      sayAll(open("m2"), "two");
      engine.calls[1].finish();
      await settled();
      assert.deepEqual(sink.names(), ["one", "two"]);
    }
  });
});

describe("the caller's side", () => {
  it("lets the listener call the queue", async () => {
    const { sink, open } = setUp({
      engine: quickEngine,
      onChange({ state, message }, speech) {
        if (state === "playing" && message === "m1") speech.stop();
        if (state === "interrupted") {
          sayAll(speech.openReply({ chat: "chat-a", message: "m2" }), "after");
        }
      },
    });
    sayAll(open(), "one", "two");
    await settled();
    assert.deepEqual(sink.names(), ["one", "stop"], "no write after the stop");
    sink.last().resolve(0);
    await settled();
    assert.deepEqual(sink.names(), ["one", "stop", "after"]);
  });

  it("does not hide a listener that throws, and speaks on", async () => {
    const thrown = [];
    process.setUncaughtExceptionCaptureCallback((error) => thrown.push(error));
    try {
      const { sink, open } = setUp({
        engine: quickEngine,
        sink: quickSink(),
        onChange({ state }) {
          if (state === "playing") throw new Error("listener");
        },
      });
      sayAll(open(), "one", "two");
      await settled();
      await settled();
      assert.deepEqual(sink.written, ["one", "two"]);
    } finally {
      process.setUncaughtExceptionCaptureCallback(null);
    }
    assert.deepEqual(
      thrown.map(({ message }) => message),
      ["listener", "listener"],
    );
  });

  it("shows what is not over, with the text but without it in the changes", async () => {
    const { engine, speech, open, changes } = setUp();
    sayAll(open(), "one", "two");
    engine.calls[0].finish();
    await settled();
    speech.stop();
    sayAll(open("m2"), "three");
    const at = { chat: "chat-a", index: 0 };
    assert.deepEqual(speech.snapshot(), {
      chat: "chat-a",
      stopping: true,
      utterances: [
        { ...at, message: "m1", text: "one", state: "playing" },
        { ...at, message: "m2", text: "three", state: "synthesizing" },
      ],
    });
    assert.ok(changes.every((change) => !("text" in change)));
    assert.ok(changes.every(Object.isFrozen));
  });

  it("does not let a later change of the voice reach a queued utterance", async () => {
    const { engine, sink, open } = setUp({ ahead: 0 });
    const reply = open();
    const voice = { speaker: "s1", emotion: "calm" };
    reply.say({ index: 0, text: "one", voice });
    reply.say({ index: 1, text: "two", voice });
    voice.emotion = "late";
    engine.calls[0].finish();
    for (let answers = 0; answers < 2; answers += 1) {
      await settled();
      sink.last().resolve();
    }
    await settled();
    assert.deepEqual(
      engine.calls.map((call) => call.voice),
      [
        { speaker: "s1", emotion: "calm" },
        { speaker: "s1", emotion: "calm" },
      ],
    );
  });

  it("refuses invalid input before it changes anything", async () => {
    const { engine, sink, speech, open } = setUp();
    const reply = open();
    const BAD = [
      () => new SpeechQueue(),
      () => new SpeechQueue({ engine: {}, sink }),
      () => new SpeechQueue({ engine, sink: { ...sink, drain: undefined } }),
      () => new SpeechQueue({ engine, sink, onChange: "log" }),
      () => new SpeechQueue({ engine, sink, ahead: -1 }),
      () => new SpeechQueue({ engine, sink, ahead: 1.5 }),
      () => speech.switchChat(),
      () => speech.switchChat(""),
      () => speech.switchChat("chat-b", { finishSentence: "stop" }),
      () => speech.openReply(),
      () => speech.openReply({ chat: "chat-a" }),
      () => speech.stop({ fade: 150 }),
      () => reply.cancel({ fade: "yes" }),
      () => reply.say(),
      () => reply.say({ index: -1, text: "one" }),
      () => reply.say({ index: "0", text: "one" }),
      () => reply.say({ index: 0 }),
      () => reply.say({ index: 0, text: " \n" }),
      () => reply.say({ index: 0, text: "one", voice: { play() {} } }),
    ];
    for (const call of BAD) {
      assert.throws(call, refusal("invalid-input"), String(call));
    }
    assert.equal(speech.snapshot().chat, "chat-a");
    assert.equal(reply.say({ index: 0, text: "one" }), "queued");
  });
});

/** Which state may follow which. */
const NEXT = {
  undefined: ["queued"],
  queued: ["synthesizing", "cancelled"],
  synthesizing: ["playing", "failed", "cancelled", "queued"],
  playing: ["spoken", "interrupted", "failed"],
};
const FINAL = ["spoken", "interrupted", "failed", "cancelled"];

/** The same numbers from 0 to 1 for the same seed (mulberry32). */
function randomFrom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/**
 * Random calls, and random answers of the engine and the sink, many of them
 * late or repeated. A model that knows only the calls judges every write.
 */
async function storm(seed) {
  const random = randomFrom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const states = new Map(); // of every utterance, named by its text
  const said = []; // the utterances that were accepted, in their order
  const over = new Set(); // the ones that a call has ended
  const written = new Set();
  const replies = [];
  const engine = handEngine();
  const hand = handSink();
  let device = null; // the utterance on it, its engine call and last chunk
  let stopping = false;
  let floor = null;
  // Collected, because the queue takes an error from the sink for a lost device.
  const broken = [];
  const rule = (holds, name) => holds || broken.push(name);

  const sink = {
    write({ call, part }) {
      const { text } = call;
      rule(!stopping, "a write before the sink is silent");
      rule(!over.has(text), "a write for something that a call ended");
      rule(!FINAL.includes(states.get(text)), "a write after the end");
      if (device?.call === call) {
        rule(part === device.part + 1, "a chunk is missing or repeated");
      } else {
        rule(device === null, "two utterances or two attempts at once");
        rule(part === 1, "the beginning is missing");
        rule(!written.has(text), "an utterance is repeated");
        const previous = [...written].at(-1);
        rule(said.indexOf(text) > said.indexOf(previous), "wrong order");
        written.add(text);
      }
      device = { call, part };
      return hand.write();
    },
    async drain() {
      const drained = device;
      await hand.drain();
      if (device === drained) device = null;
    },
    async stop(options) {
      stopping = true;
      try {
        return await hand.stop(options);
      } finally {
        stopping = false;
        device = null;
      }
    },
  };
  const speech = new SpeechQueue({
    engine,
    sink,
    ahead: pick([0, 1, 2]),
    onChange({ message, index, state }) {
      const text = `${message}/${index}`;
      const before = states.get(text);
      rule(NEXT[before]?.includes(state), `${before}, then ${state}`);
      states.set(text, state);
    },
  });

  const giveChunk = (call) => {
    call.parts = (call.parts ?? 0) + 1;
    call.give({ call, part: call.parts });
  };
  const endCall = (call, end) => {
    call.over = true;
    call[end](new Error("engine"));
  };
  const endReplies = (kept) => {
    for (const reply of replies) reply.alive = false;
    for (const text of said) if (text !== kept) over.add(text);
  };
  const steps = {
    open() {
      const chat = pick(["chat-a", "chat-b"]);
      const message = `m${replies.length}`;
      const handle = speech.openReply({ chat, message });
      const heard = chat === floor;
      replies.push({ handle, message, count: 0, heard, alive: true });
    },
    say() {
      const reply = pick(replies.slice(-3));
      if (!reply) return;
      const repeated = reply.count > 0 && random() < 0.2;
      const index = repeated ? 0 : reply.count;
      const text = `${reply.message}/${index}`;
      let expected = repeated ? "duplicate" : "queued";
      if (!reply.alive) expected = "cancelled";
      if (!reply.heard) expected = "no-floor";
      assert.equal(reply.handle.say({ index, text }), expected);
      if (expected !== "queued") return;
      reply.count += 1;
      said.push(text);
    },
    switchChat() {
      const chat = pick(["chat-a", "chat-b", null]);
      const finishSentence = random() < 0.5;
      if (chat !== floor) endReplies(finishSentence && device?.call.text);
      floor = chat;
      speech.switchChat(chat, { finishSentence });
    },
    stop() {
      endReplies();
      speech.stop();
    },
    cancel() {
      const reply = pick(replies);
      if (!reply) return;
      reply.alive = false;
      for (let index = 0; index < reply.count; index += 1) {
        over.add(`${reply.message}/${index}`);
      }
      reply.handle.cancel();
    },
    answerEngine() {
      const call = pick(engine.calls.filter((other) => !other.over));
      if (!call) return;
      if (random() < 0.5) giveChunk(call);
      else endCall(call, random() < 0.8 ? "end" : "fail");
    },
    answerSink() {
      const recent = random() < 0.8 ? hand.calls.slice(-2) : hand.calls;
      if (random() < 0.1) pick(recent)?.reject(new Error("sink"));
      else pick(recent)?.resolve(0);
    },
  };
  const often = ["open", "say", "say", "say", "answerEngine", "answerSink"];
  const answers = ["answerEngine", "answerSink", "answerSink"];
  const seldom = ["switchChat", "stop", "cancel"];
  for (let count = 0; count < 120; count += 1) {
    steps[pick(random() < 0.1 ? seldom : [...often, ...answers])]();
    if (random() < 0.7) await settled();
  }

  await settled(); // the last changes reach the listener

  // Now everybody answers, so whatever was not ended has to come to its end.
  const isDone = () => speech.snapshot().utterances.length === 0;
  for (let round = 0; round < 1000 && !isDone(); round += 1) {
    for (const call of engine.calls.filter((other) => !other.over)) {
      if (!call.parts) giveChunk(call);
      endCall(call, "end");
    }
    for (const call of hand.calls) call.resolve(0);
    await settled();
  }
  rule(isDone(), "speech is stuck");
  assert.deepEqual(broken, []);
  assert.deepEqual([...states.keys()].sort(), said.toSorted());
  for (const [text, state] of states) {
    const byCall = state === "cancelled" || state === "interrupted";
    assert.ok(FINAL.includes(state), `${text} ends as ${state}`);
    assert.ok(!byCall || over.has(text), `${text} was dropped by itself`);
  }
  return [...states.values()];
}

describe("any order of events", () => {
  it("never writes what was ended, repeats, overlaps, overtakes or gets stuck", async () => {
    const ends = new Set();
    for (let seed = 1; seed <= 400; seed += 1) {
      try {
        for (const state of await storm(seed)) ends.add(state);
      } catch (cause) {
        throw new Error(`Storm ${seed} broke a rule.`, { cause });
      }
    }
    assert.deepEqual([...ends].sort(), FINAL.toSorted(), "every end occurs");
  });
});
