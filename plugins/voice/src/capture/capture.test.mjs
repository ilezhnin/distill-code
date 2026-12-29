// Dictation with a microphone, a queue and a host that the test steers. Every
// sentence here is invented.
//
// Run: node --test capture.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Dictation } from "./capture.mjs";

const settled = () => new Promise((resolve) => setImmediate(resolve));

/** A recording whose events the test sends. */
function createRecording(log) {
  const events = [];
  let news = Promise.withResolvers();
  const push = (event) => {
    events.push(event);
    news.resolve();
    news = Promise.withResolvers();
  };
  return {
    push,
    finish: () => log.push("finish"),
    cancel: () => log.push("cancel"),
    events: (async function* () {
      for (;;) {
        while (events.length === 0) await news.promise;
        const event = events.shift();
        if (event instanceof Error) throw event;
        if (event.type === "end") return;
        yield event;
      }
    })(),
  };
}

function open({ listen, answer, events } = {}) {
  const test = {
    log: [],
    recordings: [],
    calls: [],
    changes: [],
    enabled: true,
    revision: 0,
  };
  const call = (method) => (dictated) => {
    test.calls.push([method, dictated]);
    if (answer) return answer(method, dictated);
    test.revision += 1;
    return Promise.resolve({ revision: test.revision });
  };
  test.dictation = new Dictation({
    input: {
      async listen({ handsFree }) {
        test.log.push(handsFree ? "listen hands-free" : "listen");
        await listen?.();
        const recording = createRecording(test.log);
        if (events) recording.events = events;
        test.recordings.push(recording);
        return recording;
      },
    },
    queue: {
      async stop() {
        test.log.push("silence");
      },
    },
    host: { setDraft: call("draft"), submit: call("submit") },
    isEnabled: () => test.enabled,
    onChange: ({ chat, state, error }) =>
      test.changes.push(error ? [chat, state, error.code] : [chat, state]),
  });
  /** Sends events of the newest recording. */
  test.hear = async (...events) => {
    for (const event of events) test.recordings.at(-1).push(event);
    await settled();
  };
  test.told = () => test.calls.map(([method, { text }]) => [method, text]);
  return test;
}

const speech = { type: "speech" };
const partial = (text) => ({ type: "partial", text });
const final = (text) => ({ type: "final", text });
const end = { type: "end" };

describe("push-to-talk", () => {
  it("silences Voice before it records, and writes a draft", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1" });
    assert.deepEqual(test.log, ["silence", "listen"]);
    await test.hear(speech, partial("Добрый"));
    await test.hear(partial("Добрый день"));
    const stopped = test.dictation.stop({ chat: "c1" });
    assert.equal(test.log.at(-1), "finish");
    await test.hear(final("Добрый день."), end);
    assert.deepEqual(await stopped, {
      delivered: true,
      sent: 0,
      text: "Добрый день.",
    });
    assert.deepEqual(test.told(), [
      ["draft", "Добрый"],
      ["draft", "Добрый день"],
      ["draft", "Добрый день."],
    ]);
    assert.equal(test.dictation.chat, null);
    assert.deepEqual(test.changes, [
      ["c1", "listening"],
      ["c1", "hearing"],
      ["c1", "writing"],
      ["c1", "listening"],
      ["c1", "idle"],
    ]);
  });

  it("names its capture and the draft it knows with every call", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1" });
    await test.hear(partial("Раз"));
    await test.hear(final("Раз."));
    const [[, first], [, second]] = test.calls;
    assert.equal(first.chat, "c1");
    assert.equal(first.revision, null);
    assert.equal(second.revision, 1);
    assert.equal(first.capture, second.capture);
    await test.dictation.start({ chat: "c1" });
    await test.hear(final("Два."));
    assert.notEqual(test.calls.at(-1)[1].capture, first.capture);
    assert.equal(test.calls.at(-1)[1].revision, null);
  });

  it("tells nothing when nothing was said", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1", send: true });
    const stopped = test.dictation.stop({ chat: "c1" });
    await test.hear(final(""), end);
    assert.deepEqual(await stopped, { delivered: true, sent: 0, text: "" });
    assert.deepEqual(test.calls, []);
  });
});

describe("hands-free", () => {
  it("silences Voice at once when speech is heard, before any text", async () => {
    // The host never answers, and still the second barge-in is not late.
    const test = open({ answer: () => new Promise(() => {}) });
    await test.dictation.start({ chat: "c1", mode: "hands-free" });
    assert.deepEqual(test.log, ["listen hands-free"]);
    await test.hear(speech);
    assert.deepEqual(test.log, ["listen hands-free", "silence"]);
    await test.hear(final("Раз."), speech);
    assert.equal(test.log.filter((entry) => entry === "silence").length, 2);
  });

  it("joins the utterances of a draft, and corrects the last one", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1", mode: "hands-free" });
    await test.hear(final("Раз."));
    await test.hear(partial("Два и"));
    await test.hear(final("Два."));
    assert.deepEqual(
      test.told().map(([, text]) => text),
      ["Раз.", "Раз. Два и", "Раз. Два."],
    );
  });
});

describe("sending", () => {
  it("happens only when the start asked for it", async () => {
    for (const send of [undefined, false, "yes", 1]) {
      const test = open();
      await test.dictation.start({ chat: "c1", mode: "hands-free", send });
      await test.hear(final("Раз."));
      assert.deepEqual(test.told(), [["draft", "Раз."]], String(send));
    }
    const test = open();
    await test.dictation.start({ chat: "c1", mode: "hands-free", send: true });
    await test.hear(partial("Ра"));
    await test.hear(final("Раз."));
    await test.hear(final("Два."));
    assert.deepEqual(test.told(), [
      ["draft", "Ра"],
      ["submit", "Раз."],
      ["submit", "Два."],
    ]);
    const stopped = test.dictation.stop({ chat: "c1" });
    await test.hear(end);
    assert.deepEqual(await stopped, { delivered: true, sent: 2, text: "" });
  });

  it("is refused once dictation is switched off", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1", send: true });
    test.enabled = false;
    await test.hear(final("Раз."));
    assert.deepEqual(test.calls, []);
    assert.deepEqual(test.changes.at(-1), ["c1", "failed", "dictation_off"]);
    await assert.rejects(test.dictation.start({ chat: "c1" }), {
      code: "dictation_off",
    });
    assert.equal(test.recordings.length, 1);
  });

  it("shows only the newest draft while the host is busy", async () => {
    const answers = [];
    const test = open({
      answer: () => new Promise((resolve) => answers.push(resolve)),
    });
    await test.dictation.start({ chat: "c1", send: true });
    await test.hear(partial("Р"), partial("Ра"), partial("Раз"));
    assert.equal(test.calls.length, 1);
    answers.shift()({ revision: 1 });
    await settled();
    await test.hear(final("Раз."));
    answers.shift()({ revision: 2 });
    await settled();
    assert.deepEqual(test.told(), [
      ["draft", "Р"],
      ["draft", "Раз"],
      ["submit", "Раз."],
    ]);
    assert.equal(test.calls.at(-1)[1].revision, 2);
  });
});

describe("an utterance that is being sent", () => {
  it("is not in the draft of the next one", async () => {
    const answers = [];
    const test = open({
      answer: () => new Promise((resolve) => answers.push(resolve)),
    });
    await test.dictation.start({ chat: "c1", mode: "hands-free", send: true });
    await test.hear(final("Раз."), partial("Два"));
    answers.shift()({ revision: 1 });
    await settled();
    assert.deepEqual(test.told(), [
      ["submit", "Раз."],
      ["draft", "Два"],
    ]);
  });
});

describe("what is late", () => {
  const isEnded = async (test, leave) => {
    await test.dictation.start({ chat: "c1", send: true });
    await test.hear(partial("Тай"));
    const { recordings } = test;
    leave(test);
    assert.equal(test.dictation.chat, null);
    recordings[0].push(partial("Тайна"));
    recordings[0].push(final("Тайна."));
    await settled();
    assert.deepEqual(test.told(), [["draft", "Тай"]]);
    assert.ok(test.log.includes("cancel"));
  };

  it("is dropped when the operator goes to another chat", () =>
    isEnded(open(), ({ dictation }) => dictation.switchChat("c2")));
  it("is dropped when the chat is switched off", () =>
    isEnded(open(), ({ dictation }) => dictation.leaveChat("c1")));
  it("is dropped when dictation is cancelled", () =>
    isEnded(open(), ({ dictation }) => dictation.cancel()));

  it("does not touch a capture of the same chat, or of another one", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1" });
    test.dictation.switchChat("c1");
    test.dictation.leaveChat("c2");
    assert.equal(test.dictation.chat, "c1");
    await assert.rejects(test.dictation.stop({ chat: "c2" }), {
      code: "not_listening",
    });
  });

  it("never reaches the chat that dictation went on in", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1" });
    const [old] = test.recordings;
    await test.dictation.start({ chat: "c2" });
    old.push(final("Для первого."));
    await test.hear(final("Для второго."));
    assert.deepEqual(
      test.calls.map(([, { chat, text }]) => [chat, text]),
      [["c2", "Для второго."]],
    );
  });

  it("is dropped when the microphone changes", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1", send: true });
    await test.hear({ type: "microphone" }, final("С другого."));
    assert.deepEqual(test.calls, []);
    const failed = ["c1", "failed", "microphone_changed"];
    assert.deepEqual(test.changes.at(-1), failed);
    assert.ok(test.log.includes("cancel"));
  });

  it("ends a recording that began after it was cancelled", async () => {
    const opening = Promise.withResolvers();
    const test = open({ listen: () => opening.promise });
    const started = test.dictation.start({ chat: "c1" });
    test.dictation.leaveChat("c1");
    opening.resolve();
    await assert.rejects(started, { code: "cancelled" });
    assert.equal(test.log.at(-1), "cancel");
    assert.equal(test.dictation.chat, null);
  });

  it("is an answer of the host to an earlier capture", async () => {
    const answers = [];
    const test = open({
      answer: () => new Promise((resolve) => answers.push(resolve)),
    });
    await test.dictation.start({ chat: "c1" });
    await test.hear(final("Раз."));
    await test.dictation.start({ chat: "c1" });
    answers[0]({ revision: 7 });
    await test.hear(final("Два."));
    assert.equal(test.calls.at(-1)[1].revision, null);
  });
});

describe("a draft that was changed meanwhile", () => {
  const stale = Object.assign(new Error("stale"), { code: "stale_draft" });

  it("is neither written over nor sent, and the text is kept once", async () => {
    let count = 0;
    const test = open({
      async answer() {
        count += 1;
        if (count > 1) throw stale;
        return { revision: 1 };
      },
    });
    await test.dictation.start({ chat: "c1", mode: "hands-free", send: true });
    await test.hear(partial("Раз"));
    await test.hear(final("Раз."));
    await test.hear(final("Два."));
    assert.equal(test.calls.length, 2);
    assert.deepEqual(test.changes.at(-1), ["c1", "failed", "stale_draft"]);
    await assert.rejects(test.dictation.stop({ chat: "c2" }), {
      code: "not_listening",
    });
    assert.deepEqual(await test.dictation.stop({ chat: "c1" }), {
      delivered: false,
      sent: 0,
      text: "Раз.",
    });
    await assert.rejects(test.dictation.stop({ chat: "c1" }), {
      code: "not_listening",
    });
  });

  it("fails a stop that waits for it", async () => {
    const test = open({ answer: () => Promise.reject(stale) });
    await test.dictation.start({ chat: "c1" });
    const stopped = test.dictation.stop({ chat: "c1" });
    const refused = assert.rejects(stopped, { code: "stale_draft" });
    await test.hear(final("Раз."), end);
    await refused;
  });

  it("cannot be told from a host that names no revision", async () => {
    const test = open({ answer: async () => null });
    await test.dictation.start({ chat: "c1" });
    await test.hear(final("Раз."));
    assert.deepEqual(test.changes.at(-1), ["c1", "failed", "host_answer"]);
  });
});

describe("a failure", () => {
  it("of the microphone at the start is told and leaves nothing on", async () => {
    const missing = Object.assign(new Error("none"), {
      code: "microphone_missing",
    });
    const test = open({ listen: () => Promise.reject(missing) });
    await assert.rejects(test.dictation.start({ chat: "c1" }), missing);
    assert.deepEqual(test.changes, [["c1", "failed", "microphone_missing"]]);
    assert.equal(test.dictation.chat, null);
  });

  it("of the recognizer keeps what was said before", async () => {
    const test = open();
    await test.dictation.start({ chat: "c1", mode: "hands-free" });
    await test.hear(final("Раз."));
    const failure = Object.assign(new Error("x"), { code: "worker_ended" });
    await test.hear(failure);
    assert.deepEqual(test.changes.at(-1), ["c1", "failed", "worker_ended"]);
    const { delivered, text } = await test.dictation.stop({ chat: "c1" });
    assert.deepEqual([delivered, text], [false, "Раз."]);
  });

  it("is a mode that does not exist", async () => {
    const test = open();
    await assert.rejects(test.dictation.start({ chat: "c1", mode: "always" }), {
      code: "invalid_mode",
    });
    assert.deepEqual(test.log, []);
  });
});

function immediateFinals(refuseSecond) {
  let revision = 0;
  const events = [final("One"), final("Two")];
  return open({
    events: {
      [Symbol.asyncIterator]() {
        return { next: async () => ({ done: !events.length, value: events.shift() }) };
      },
    },
    answer: async () => ++revision === 2 && refuseSecond ? {} : { revision },
  });
}

it("audit_v24_regression: Stop drains both immediate finals and their acknowledgements", async () => {
  const test = immediateFinals(false);
  await test.dictation.start({ chat: "c1", mode: "hands-free", send: true });
  assert.deepEqual(await test.dictation.stop({ chat: "c1" }), { delivered: true, sent: 2, text: "" });
  assert.deepEqual(test.told(), [["submit", "One"], ["submit", "Two"]]);
});

it("audit_v24_control: a refused second acknowledgement cannot report success or resend", async () => {
  const test = immediateFinals(true);
  await test.dictation.start({ chat: "c1", mode: "hands-free", send: true });
  await assert.rejects(test.dictation.stop({ chat: "c1" }), { code: "host_answer" });
  test.dictation.cancel();
  await settled();
  assert.deepEqual(test.told(), [["submit", "One"], ["submit", "Two"]]);
});
