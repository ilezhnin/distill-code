// Cloned voices and dictation in the whole backend. The engine makes no sound
// and the microphone is a list of events. Every sentence here is invented.
//
// Run: node --test expressive.test.mjs

import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { after, describe, it } from "node:test";

import { runBackend } from "./backend.mjs";
import * as expressive from "./expressive.mjs";
import * as library from "./library.mjs";
import { TestHost, until } from "./testing/host.mjs";
import { wav } from "./testing/wav.mjs";

// 0.3.0 is the last version that offers them.
const manifest = JSON.parse(
  readFileSync(new URL("../build/plugin-0.3.0.json", import.meta.url), "utf8"),
);
const root = mkdtempSync(join(tmpdir(), "voice-expressive-"));
after(() => rmSync(root, { recursive: true }));
const refusal = (code) => (error) => {
  assert.equal(error.data?.code, code, error.message);
  assert.doesNotMatch(error.message, /[\\/]/);
  return true;
};
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

function createInput(test) {
  return {
    async listen({ handsFree }) {
      const events = new PassThrough({ objectMode: true });
      test.recording = {
        handsFree,
        events,
        finish: () => events.end(),
        cancel() {
          test.cancelled += 1;
          events.end();
        },
      };
      return test.recording;
    },
    close: async () => void test.closed.push("input"),
  };
}

/** A backend with the real cloning adapter, whose model is a stub. */
async function start({ settings, hold = false, parts, hostApi } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const host = new TestHost((line) => input.write(line));
  output.setEncoding("utf8").on("data", (text) => host.receive(text));
  const dataDir = mkdtempSync(join(root, "data-"));
  const test = {
    host,
    dataDir,
    engines: [],
    /** What each engine was asked: a plan of the adapter, or a request. */
    spoken: [],
    written: 0,
    stops: 0,
    closed: [],
    logs: [],
    cancelled: 0,
  };
  runBackend({
    input,
    output,
    manifest,
    library,
    expressive,
    // As index.mjs does it for a package with dictation: the speaker library
    // of 0.2.0 and 0.3.0 comes through the same door.
    casting: expressive,
    createEngine({ engine, ...options }) {
      test.engines.push(engine);
      if (engine === "nano") {
        return {
          check() {},
          async *synthesize(request) {
            test.spoken.push(request);
            yield request;
          },
          close: async () => void test.closed.push("nano"),
        };
      }
      const clone = new expressive.CloneEngine({
        engine,
        ...options,
        stub(plan) {
          test.spoken.push(plan);
          return { pcm: Buffer.alloc(2), rate: 48000 };
        },
      });
      const close = clone.close.bind(clone);
      clone.close = () => {
        test.closed.push(engine);
        return close();
      };
      return clone;
    },
    createInput: () => createInput(test),
    createSink: () => ({
      async write() {
        test.written += 1;
      },
      drain: () => (hold ? new Promise(() => {}) : Promise.resolve()),
      async stop() {
        test.stops += 1;
        return 0;
      },
      close: async () => {},
    }),
    log: (code) => test.logs.push(code),
    exit() {},
    ...parts,
  });
  await host.request("initialize", { hostApi, dataDir });
  await host.request("activate", {
    settings: { engine: "voxcpm2", ...settings },
  });
  test.run = (command, args, chat = "c1") =>
    host.request("command.invoke", { command, chat, args });
  /** Adds a speaker with a recording for each emotion, and binds it. */
  test.addSpeaker = async (name, emotions, to = "chat") => {
    const { speaker } = await test.run("speaker-add", { name });
    const clips = {};
    for (const [index, emotion] of emotions.entries()) {
      const path = join(root, "import.wav");
      // Each recording is another one.
      writeFileSync(path, wav(200 + index + 50 * test.count++));
      const transcript = `${name}: ${emotion}.`;
      const args = { speaker, emotion, transcript, path };
      const { clip } = await test.run("clip-import", args);
      clips[emotion] = clip.sha256;
    }
    if (to) await test.run("speaker-bind", { speaker, to });
    return { speaker, clips };
  };
  test.count = 1;
  const at = { chat: "c1", turn: "t1", message: "m1", segment: 0 };
  test.open = (annotations, more = {}) =>
    host.event("segment.open", { ...at, replay: false, annotations, ...more });
  test.write = (text, more = {}) =>
    host.event("text.delta", { ...at, offset: 0, text, ...more });
  test.close = (more = {}) => host.event("segment.closed", { ...at, ...more });
  test.say = async (text, annotations, more = {}) => {
    await test.open(annotations, more);
    await test.write(text, more);
    await test.close(more);
  };
  return test;
}

const emotion = (value) => [{ key: "emotion", value }];

describe("the emotion of a segment", () => {
  it("is known before its first sentence is made", async () => {
    const test = await start();
    await test.addSpeaker("Мира", ["neutral", "sad", "warm"]);
    await test.open(emotion("sad"));
    assert.deepEqual(test.spoken, []);
    await test.write("Первое. Вто");
    await until(() => test.spoken.length === 1, "the first sentence");
    assert.deepEqual(test.spoken, [
      { text: "Первое.", transcript: "Мира: sad.", style: null },
    ]);
  });

  it("changes with a segment inside one reply", async () => {
    const test = await start();
    await test.addSpeaker("Мира", ["neutral", "sad", "warm"]);
    await test.say("Раз.", emotion("sad"));
    await test.say("Два.", emotion("warm"), { segment: 1 });
    await test.say("Три.", undefined, { segment: 2 });
    await until(() => test.spoken.length === 3, "three sentences");
    assert.deepEqual(
      test.spoken.map(({ transcript }) => transcript),
      ["Мира: sad.", "Мира: warm.", "Мира: neutral."],
    );
  });

  it("is kept until the end of a turn when only the answer is spoken", async () => {
    const test = await start({ settings: { speakMode: "answer" } });
    await test.addSpeaker("Мира", ["neutral", "sad"]);
    await test.say("Ход работы.", emotion("neutral"));
    await test.say("Итог.", emotion("sad"), { segment: 1 });
    await settled();
    assert.deepEqual(test.spoken, []);
    const ended = { chat: "c1", turn: "t1", outcome: "completed" };
    await test.host.event("turn.ended", ended);
    await until(() => test.spoken.length === 1, "the answer");
    assert.equal(test.spoken[0].transcript, "Мира: sad.");
  });

  it("falls back to the neutral recording with a style", async () => {
    const test = await start();
    await test.addSpeaker("Мира", ["excited", "neutral"]);
    await test.say("Раз.", emotion("sad"));
    await until(() => test.spoken.length === 1, "the sentence");
    const [{ transcript, style }] = test.spoken;
    assert.equal(transcript, null);
    assert.match(style, /sad/);
    assert.ok(test.logs.includes("emotion absent-emotion"));
  });

  it("falls back to exaggeration in the engine without styles", async () => {
    const test = await start({ settings: { engine: "chatterbox" } });
    await test.addSpeaker("Мира", ["neutral"]);
    await test.say("Раз.", emotion("excited"));
    await until(() => test.spoken.length === 1, "the sentence");
    assert.deepEqual(test.spoken, [{ text: "Раз.", exaggeration: 0.8 }]);
  });

  it("silences a speaker without it and without neutral, and says so", async () => {
    const test = await start();
    const { speaker } = await test.addSpeaker("Мира", ["excited"]);
    // Another speaker has what is missing, and is not asked.
    await test.addSpeaker("Олег", ["neutral", "sad"], "default");
    await test.say("Тайна.", emotion("sad"));
    await settled();
    assert.deepEqual(test.spoken, []);
    assert.equal(test.written, 0);
    assert.deepEqual(test.host.states("c1"), [
      "The speaker has no recording for this emotion",
    ]);
    assert.ok(test.logs.includes("speech absent-neutral"));
    // Even an exact emotion needs an intact neutral from this speaker.
    await test.say("Ура.", emotion("excited"), { segment: 1 });
    await settled();
    assert.deepEqual(test.spoken, []);
    const preview = await test.run("emotion-resolve", { emotion: "excited" });
    assert.equal(preview.error, "absent-neutral");
    assert.ok(speaker);
  });

  it("silences a speaker whose recordings are damaged", async () => {
    const test = await start();
    const { clips } = await test.addSpeaker("Мира", ["neutral"]);
    const path = join(test.dataDir, "library", "clips", `${clips.neutral}.wav`);
    writeFileSync(path, "damaged");
    await test.say("Раз.", emotion("neutral"));
    await until(() => test.host.states("c1").length > 0, "the status");
    assert.deepEqual(test.host.states("c1"), [
      "The recordings of the speaker are damaged",
    ]);
    assert.deepEqual(test.spoken, []);
  });

  it("counts as neutral when nobody knows it", async () => {
    const test = await start();
    await test.addSpeaker("Мира", ["neutral", "sad"]);
    await test.say("Раз.", emotion("melancholic"));
    await until(() => test.spoken.length === 1, "the sentence");
    assert.equal(test.spoken[0].transcript, "Мира: neutral.");
    assert.ok(test.logs.includes("emotion unknown-label"));
  });

  it("does not matter to a built-in voice, which needs no speaker", async () => {
    const test = await start({ settings: { engine: "nano" } });
    await test.say("Раз.", emotion("sad"));
    await until(() => test.spoken.length === 1, "the sentence");
    const voice = { name: "olga", speed: 1 };
    assert.deepEqual(test.spoken, [{ text: "Раз.", voice }]);
  });

  it("is refused when it is malformed, and the segment is not spoken", async () => {
    const test = await start({ settings: { engine: "nano" } });
    for (const [segment, annotations] of [
      "sad",
      [null],
      ["sad"],
      [{ key: "emotion" }],
      [{ key: "emotion", value: 1 }],
      [...emotion("sad"), ...emotion("warm")],
    ].entries())
      await test.say("Раз.", annotations, { segment });
    await settled();
    assert.deepEqual(test.spoken, []);
    const refused = test.logs.filter(
      (code) => code === "chat.event invalid_params",
    );
    assert.equal(refused.length, 6);
    // What another plugin says about a segment is not for Voice.
    await test.say("Два.", [{ key: "mood", value: { any: 1 } }], {
      segment: 9,
    });
    await until(() => test.spoken.length === 1, "the sentence");
  });
});

describe("the speaker of a chat", () => {
  it("is its own, or else the default one", async () => {
    const test = await start();
    await test.addSpeaker("Мира", ["neutral"], "default");
    const { speaker } = await test.addSpeaker("Олег", ["neutral"]);
    await test.say("Раз.");
    await until(() => test.spoken.length === 1, "the first sentence");
    await test.run("speaker-bind", {});
    await test.say("Два.", undefined, { segment: 1 });
    await until(() => test.spoken.length === 2, "the second sentence");
    assert.deepEqual(
      test.spoken.map(({ transcript }) => transcript),
      ["Олег: neutral.", "Мира: neutral."],
    );
    assert.ok(speaker);
  });

  it("has to be chosen, and Speak says so too", async () => {
    const test = await start();
    await test.addSpeaker("Мира", ["neutral"], null);
    await test.say("Раз.");
    await until(() => test.host.states("c1").length > 0, "the status");
    assert.deepEqual(test.host.states("c1"), [
      "No speaker is chosen for this chat",
    ]);
    test.host.serve["chat.readMessage"] = () => ({ text: "Раз." });
    const click = { on: true, generation: 1 };
    const speak = { command: "speak", chat: "c1", message: "m1", ...click };
    await assert.rejects(
      test.host.request("command.invoke", speak),
      refusal("no_speaker"),
    );
    assert.deepEqual(test.spoken, []);
  });
});

describe("the commands of the library", () => {
  it("include only the library commands added after 0.3.0", () => {
    const offered = manifest.contributes.command.map(({ id }) => id);
    const later = [
      "item-voice-detail", "speaker-rename", "speaker-delete",
      "speaker-options", "speaker-collection", "clip-collection",
    ];
    assert.deepEqual([...offered, ...later].sort(), [
      ...Object.keys(expressive.LIBRARY_COMMANDS),
      "dictation-start",
      "dictation-stop",
    ].sort());
  });

  it("show speakers, and the text of a recording only on request", async () => {
    const test = await start();
    const { speaker, clips } = await test.addSpeaker("Мира", ["sad"]);
    const all = await test.run("speaker-list");
    assert.deepEqual(all.bindings, { "chat:c1": speaker });
    assert.equal(all.speakers[0].name, "Мира");
    assert.equal(all.speakers[0].clips[0].sha256, clips.sad);
    assert.doesNotMatch(JSON.stringify(all), /Мира: sad/);
    const one = await test.run("speaker-list", { speaker });
    assert.equal(one.speaker.clips[0].transcript, "Мира: sad.");
  });

  it("tell what an emotion would be spoken with", async () => {
    const test = await start();
    const { speaker, clips } = await test.addSpeaker("Мира", ["neutral"]);
    const { kind, rows, ...told } = await test.run("emotion-resolve", { emotion: "sad" });
    assert.equal(kind, "key-value");
    assert.ok(rows.length > 0);
    assert.deepEqual(told, {
      requested: "sad",
      used: "neutral",
      error: null,
      cause: "absent-emotion",
      unknownLabel: false,
      corruptSkipped: 0,
      speaker,
      clip: clips.neutral,
    });
    await test.run("clip-purge", { clip: clips.neutral });
    const { clip, error } = await test.run("emotion-resolve", {
      emotion: "sad",
      speaker,
    });
    assert.deepEqual([clip, error], [null, "absent-neutral"]);
  });

  it("purge a recording from the disk and from the engine", async () => {
    const test = await start();
    const { clips } = await test.addSpeaker("Мира", ["neutral"]);
    const folder = join(test.dataDir, "library", "clips");
    assert.deepEqual(readdirSync(folder), [`${clips.neutral}.wav`]);
    await test.run("clip-purge", { clip: clips.neutral });
    assert.deepEqual(readdirSync(folder), []);
    assert.deepEqual(test.closed, ["voxcpm2"]);
    const state = readFileSync(join(test.dataDir, "state.json"), "utf8");
    assert.doesNotMatch(state, /Мира: neutral/);
    await assert.rejects(
      test.run("clip-purge", { clip: clips.neutral }),
      refusal("unknown_clip"),
    );
  });

  it("refuse what they cannot use, and tell no path", async () => {
    const test = await start();
    const { speaker } = await test.run("speaker-add", { name: "Мира" });
    const path = join(root, "refused.wav");
    writeFileSync(path, "no sound");
    const clip = { speaker, emotion: "sad", transcript: "Раз.", path };
    const state = readFileSync(join(test.dataDir, "state.json"), "utf8");
    for (const [command, args, code] of [
      ["speaker-add", undefined, "invalid_params"],
      ["speaker-add", { name: " " }, "invalid_speaker"],
      ["speaker-add", { name: "Мира", extra: "x" }, "invalid_params"],
      ["speaker-add", [], "invalid_params"],
      ["speaker-list", { speaker: "none" }, "unknown_speaker"],
      ["speaker-bind", { speaker: "none" }, "unknown_speaker"],
      ["speaker-bind", { speaker, to: "all" }, "invalid_params"],
      ["speaker-bind", { speaker, to: "persona:" }, "invalid_params"],
      ["clip-import", clip, "invalid_audio"],
      ["clip-import", { ...clip, speaker: "none" }, "unknown_speaker"],
      ["clip-import", { ...clip, path: "a.wav" }, "invalid_params"],
      [
        "clip-import",
        { ...clip, path: "\\\\host\\share\\a.wav" },
        "invalid_params",
      ],
      ["clip-import", { ...clip, path: "//host/a.wav" }, "invalid_params"],
      [
        "clip-import",
        { ...clip, path: join(root, "no.wav") },
        "recording_unreadable",
      ],
      ["clip-import", { ...clip, path: 1 }, "invalid_params"],
      ...[
        "loud",
        "12.5",
        "-13",
        "1e1",
        "0x4",
        "3 dB",
        " ",
        "NaN",
        "Infinity",
      ].map((gainDb) => ["clip-import", { ...clip, gainDb }, "invalid_params"]),
      ...[12.01, -100, true, null, [3], { dB: 3 }].map((gainDb) => [
        "clip-import",
        { ...clip, gainDb },
        "invalid_params",
      ]),
      // Only the loudness may be a number.
      ["clip-import", { ...clip, transcript: 3 }, "invalid_params"],
      ["speaker-add", { name: 3 }, "invalid_params"],
      ["clip-purge", { clip: "../state" }, "unknown_clip"],
      ["emotion-resolve", { emotion: "sad" }, "no_speaker"],
    ])
      await assert.rejects(test.run(command, args), refusal(code), command);
    assert.equal(readFileSync(join(test.dataDir, "state.json"), "utf8"), state);
    assert.ok(!existsSync(join(test.dataDir, "library")));
  });

  it("take the loudness of a recording as a text or a number, and none from an empty field", async () => {
    const test = await start();
    const { speaker } = await test.run("speaker-add", { name: "Мира" });
    const path = join(root, "loud.wav");
    const add = async (gainDb, tone) => {
      writeFileSync(path, wav(tone));
      const args = { speaker, emotion: "neutral", transcript: "Раз.", path };
      const { clip } = await test.run("clip-import", { ...args, ...gainDb });
      assert.ok(!Object.hasOwn(clip, "transcript"));
      return clip.gainDb;
    };
    assert.deepEqual(
      [
        await add({ gainDb: "-4.5" }, 610),
        await add({ gainDb: " +6 " }, 611),
        await add({ gainDb: "12" }, 612),
        await add({ gainDb: "-12." }, 613),
        await add({ gainDb: ".5" }, 614),
        await add({ gainDb: "0" }, 615),
        await add({ gainDb: 3 }, 616),
        await add({ gainDb: -12 }, 617),
        // The form sends a field nobody filled in as an empty text.
        await add({ gainDb: "" }, 618),
        await add({}, 619),
      ],
      [-4.5, 6, 12, -12, 0.5, 0, 3, -12, undefined, undefined],
    );
    const { speakers } = await test.run("speaker-list");
    assert.deepEqual(
      speakers[0].clips.map((clip) => clip.gainDb),
      [-4.5, 6, 12, -12, 0.5, 0, 3, -12, undefined, undefined],
    );
    const state = JSON.parse(
      readFileSync(join(test.dataDir, "state.json"), "utf8"),
    );
    const [first, ...others] = state.speakers[0].clips;
    assert.equal(first.gainDb, -4.5);
    assert.ok(!Object.hasOwn(others.at(-1), "gainDb"));
    assert.ok(!Object.hasOwn(others.at(-2), "gainDb"));
  });

  it("need a chat only when they mean this chat", async () => {
    const test = await start();
    const run = (command, args) =>
      test.host.request("command.invoke", { command, args });
    const { speaker } = await run("speaker-add", { name: "Мира" });
    const { speakers } = await run("speaker-list");
    assert.equal(speakers.length, 1);
    for (const [command, args] of [
      ["speaker-bind", { speaker }],
      ["speaker-bind", { speaker, to: "chat" }],
      ["speaker-bind", {}],
      ["emotion-resolve", { emotion: "sad" }],
    ])
      await assert.rejects(run(command, args), refusal("chat_needed"));
    assert.deepEqual((await run("speaker-list")).bindings, {});
    await run("speaker-bind", { speaker, to: "default" });
    await run("speaker-bind", { speaker, to: "persona:p1" });
    assert.deepEqual((await run("speaker-list")).bindings, {
      default: speaker,
      "persona:p1": speaker,
    });
    const { error } = await run("emotion-resolve", { emotion: "sad", speaker });
    assert.equal(error, "absent-neutral");
  });

  it("take an optional field that was left empty for one left out", async () => {
    const test = await start();
    const { speaker } = await test.run("speaker-add", { name: "Мира" });
    await test.run("speaker-bind", { speaker, to: "chat" });
    const { speakers } = await test.run("speaker-list", { speaker: "" });
    assert.equal(speakers.length, 1);
    const unbound = await test.run("speaker-bind", { speaker: "", to: "chat" });
    assert.deepEqual(unbound, { to: "chat:c1", speaker: null });
    // A field that has to be filled in is still refused by its own rule.
    await assert.rejects(
      test.run("speaker-add", { name: "" }),
      refusal("invalid_speaker"),
    );
  });

  it("do not exist in an older version", async () => {
    const parts = { expressive: undefined, casting: undefined };
    const test = await start({ parts }).catch((error) => error);
    // Its engine setting is unknown there, and so are the commands.
    await assert.rejects(
      test.run("speaker-list"),
      (error) => error.message === "Voice has no such command",
    );
  });
});

describe("another engine in the settings", () => {
  it("ends the old one and what it was saying", async () => {
    const test = await start({ hold: true });
    await test.addSpeaker("Мира", ["neutral"]);
    await test.say("Раз. Два.");
    await until(() => test.written === 1, "the first sentence");
    const change = (key, value) =>
      test.host.request("settings.changed", { key, value });
    await change("device", "cpu");
    assert.deepEqual(test.engines, ["voxcpm2", "voxcpm2"]);
    await change("engine", "nano");
    assert.equal(test.stops, 1);
    assert.deepEqual(test.closed, ["voxcpm2", "voxcpm2"]);
    await change("device", "cuda");
    assert.deepEqual(test.engines, ["voxcpm2", "voxcpm2", "nano"]);
    await test.say("Три.", undefined, { turn: "t2", message: "m2" });
    await until(() => test.spoken.at(-1).voice, "the built-in voice");
    assert.equal(test.spoken.at(-1).text, "Три.");
  });
});

describe("dictation", () => {
  const listening = { engine: "nano", dictation: true };
  const dictate = (options = {}) =>
    start({ settings: listening, hostApi: "1.2", ...options });
  /** The host keeps the draft like the real one is meant to. */
  function serveDraft(test) {
    let revision = 0;
    const answer = () => {
      revision += 1;
      return { revision };
    };
    test.host.serve["chat.setDraft"] = answer;
    test.host.serve["chat.submitAsOperator"] = answer;
  }
  const told = (test) =>
    test.host.calls
      .filter(([method]) => method.startsWith("chat.s"))
      .map(([method, { chat, text }]) => [method, chat, text]);

  it("says that this host cannot take it, before it listens", async () => {
    for (const hostApi of [undefined, "1.0", "2.0", "1"]) {
      const test = await dictate({ hostApi });
      await assert.rejects(
        test.run("dictation-start", {}),
        refusal("host_too_old"),
        hostApi,
      );
      assert.equal(test.recording, undefined);
    }
  });

  it("works with every host that has the two calls", async () => {
    for (const hostApi of ["1.1", "1.2", "1.10"]) {
      const test = await dictate({ hostApi });
      await test.run("dictation-start", {});
      assert.ok(test.recording, hostApi);
    }
  });

  it("names chat, capture, revision and text in each call, and no more", async () => {
    const test = await dictate();
    serveDraft(test);
    await test.run("dictation-start", { mode: "hands-free", send: true });
    test.recording.events.write({ type: "partial", text: "Раз" });
    await until(() => told(test).length === 1, "the draft");
    test.recording.events.write({ type: "final", text: "Раз." });
    await until(() => told(test).length === 2, "the message");
    const calls = test.host.calls.filter(([method]) => /^chat\.s/.test(method));
    const { capture } = calls[0][1];
    assert.match(capture, /^[0-9a-f-]{36}$/);
    assert.deepEqual(calls, [
      ["chat.setDraft", { chat: "c1", capture, revision: null, text: "Раз" }],
      [
        "chat.submitAsOperator",
        { chat: "c1", capture, revision: 1, text: "Раз." },
      ],
    ]);
  });

  it("is off until the operator switches it on", async () => {
    const test = await dictate({ settings: { engine: "nano" } });
    await assert.rejects(test.run("dictation-start"), refusal("dictation_off"));
    assert.equal(test.recording, undefined);
    await test.host.notify("settings.changed", {
      key: "dictation",
      value: true,
    });
    await test.run("dictation-start");
    assert.equal(test.recording.handsFree, false);
  });

  it("writes a draft, and sends nothing by itself", async () => {
    const test = await dictate();
    serveDraft(test);
    await test.run("dictation-start");
    test.recording.events.write({ type: "speech" });
    test.recording.events.write({ type: "final", text: "Добрый день." });
    assert.deepEqual(await test.run("dictation-stop"), {
      delivered: true,
      sent: 0,
      text: "Добрый день.",
    });
    assert.deepEqual(told(test), [["chat.setDraft", "c1", "Добрый день."]]);
    const pills = test.host.calls
      .filter(([, { contribution }]) => contribution === "dictation")
      .map(([, { visible, text }]) => (visible ? text : null));
    assert.equal(pills[0], "Listening");
    await until(
      () => test.host.states("c1").at(-1) === null,
      "the status to end",
    );
  });

  it("sends an utterance as the operator when the start says so", async () => {
    const test = await dictate();
    serveDraft(test);
    await test.run("dictation-start", { mode: "hands-free", send: true });
    assert.equal(test.recording.handsFree, true);
    test.recording.events.write({ type: "final", text: "Отправь." });
    await until(() => told(test).length === 1, "the message");
    assert.deepEqual(told(test), [["chat.submitAsOperator", "c1", "Отправь."]]);
  });

  it("silences a reply as soon as the operator speaks", async () => {
    const test = await dictate({ hold: true });
    await test.run("dictation-start", { mode: "hands-free" });
    await test.say("Раз. Два. Три.");
    await until(() => test.written === 1, "the first sentence");
    assert.equal(test.stops, 0);
    test.recording.events.write({ type: "speech" });
    await until(() => test.stops === 1, "the silence");
    await test.write("Четыре.", { segment: 1 });
    await settled();
    assert.equal(test.written, 1);
  });

  it("silences a reply when a push-to-talk starts", async () => {
    const test = await dictate({ hold: true });
    await test.say("Раз. Два.");
    await until(() => test.written === 1, "the first sentence");
    await test.run("dictation-start");
    assert.equal(test.stops, 1);
  });

  it("silences no message that begins later in the same turn", async () => {
    const test = await dictate({ hold: true });
    await test.say("Раз. Два.");
    await until(() => test.written === 1, "the first sentence");
    await test.run("dictation-start");
    await test.say("Поздно.", undefined, { segment: 1 });
    await settled();
    assert.equal(test.written, 1);
    // The operator has written into the running turn, and this is the answer.
    await test.say("Новый ответ.", undefined, { message: "m2", segment: 2 });
    await until(() => test.written === 2, "the answer");
    assert.equal(test.spoken.at(-1).text, "Новый ответ.");
  });

  it("does not write over a draft that was changed meanwhile", async () => {
    const test = await dictate();
    test.host.serve["chat.setDraft"] = () => {
      throw {
        code: -32000,
        message: "The draft was changed",
        data: { code: "stale_draft" },
      };
    };
    await test.run("dictation-start", { mode: "hands-free" });
    test.recording.events.write({ type: "final", text: "Раз." });
    test.recording.events.write({ type: "final", text: "Два." });
    await until(() => test.cancelled === 1, "the end of the recording");
    assert.equal(told(test).length, 1);
    await until(
      () => test.host.states("c1").includes("The draft was changed"),
      "the status",
    );
    assert.deepEqual(await test.run("dictation-stop"), {
      delivered: false,
      sent: 0,
      text: "Раз. Два.",
    });
    // It is given back once, and nothing was tried again meanwhile.
    await assert.rejects(test.run("dictation-stop"), refusal("not_listening"));
    assert.equal(told(test).length, 1);
    assert.doesNotMatch(test.logs.join(), /Раз/);
  });

  for (const [name, leave] of [
    [
      "the chat is switched off",
      ({ host }) => host.notify("chat.revoked", { chat: "c1" }),
    ],
    [
      "dictation is switched off",
      ({ host }) =>
        host.notify("settings.changed", { key: "dictation", value: false }),
    ],
    [
      "another recognizer is chosen",
      ({ host }) =>
        host.notify("settings.changed", {
          key: "recognizer",
          value: "whisper",
        }),
    ],
    [
      "the operator dictates in another chat",
      ({ run }) => run("dictation-start", {}, "c2"),
    ],
    [
      "the operator has a message of another chat spoken",
      async ({ host }) => {
        host.serve["chat.readMessage"] = () => ({ text: "Раз." });
        const click = { on: true, generation: 1 };
        const speak = { command: "speak", chat: "c2", message: "m1", ...click };
        await host.request("command.invoke", speak);
      },
    ],
    ["Voice ends", ({ host }) => host.request("deactivate")],
  ])
    it(`drops what is late when ${name}`, async () => {
      const test = await dictate();
      serveDraft(test);
      await test.run("dictation-start", { mode: "hands-free", send: true });
      const { events } = test.recording;
      events.on("error", () => {}); // It is written to after its end.
      await leave(test);
      events.write({ type: "final", text: "Поздно." });
      await settled();
      assert.deepEqual(told(test), []);
      assert.ok(test.cancelled >= 1);
    });

  it("refuses arguments it does not know", async () => {
    const test = await dictate();
    for (const args of [
      { mode: "always" },
      { send: "yes" },
      { chat: "c2" },
      [],
    ])
      await assert.rejects(test.run("dictation-start", args), (error) =>
        /^invalid_(params|mode)$/.test(error.data.code),
      );
    await assert.rejects(test.run("dictation-stop"), refusal("not_listening"));
  });
});
