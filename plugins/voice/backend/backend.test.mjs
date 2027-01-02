// The backend in this process, with an engine and a device the test steers.
// Every reply here is invented.
//
// Run: node --test backend.test.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  cpSync,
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

import { EMOTIONS } from "../src/emotion/emotion.mjs";
import { runBackend } from "./backend.mjs";
import * as casting from "./casting.mjs";
import { VoiceError } from "./errors.mjs";
import * as library from "./library.mjs";
import { readSettings } from "./settings.mjs";
import { TestHost, until } from "./testing/host.mjs";
import { ECHO, starter } from "./testing/stand-in.mjs";
import { wav } from "./testing/wav.mjs";
import { NanoEngine } from "./tts-nano-adapter.mjs";
import {
  ACCEPTED,
  NEEDED_MIB,
  PINS,
  QwenEngine,
  receiptOf,
} from "./tts-qwen-adapter.mjs";
import { SileroEngine } from "./tts-silero-adapter.mjs";
import * as upgrade from "./upgrade.mjs";

const manifest = JSON.parse(
  readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
);
/** What 0.3.0 has to say, which offered voices that cannot be installed. */
const manifest030 = JSON.parse(
  readFileSync(new URL("../build/plugin-0.3.0.json", import.meta.url), "utf8"),
);
/** What 0.3.1 has to say, which knew no natural voices. */
const manifest031 = JSON.parse(
  readFileSync(new URL("../build/plugin-0.3.1.json", import.meta.url), "utf8"),
);
/** What 0.4.0 has to say, whose natural voices are all in the package. */
const manifest040 = JSON.parse(
  readFileSync(new URL("../build/plugin-0.4.0.json", import.meta.url), "utf8"),
);
const refusal = (code) => (error) => error.data.code === code;
/** Long enough for everything that needs no answer from the test. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

/** A device that plays until the test lets it go on, or that needs no time. */
function open({ hold = false, engine: engineParts = {}, stop, ...parts } = {}) {
  const input = new PassThrough();
  const output = new PassThrough();
  const host = new TestHost((line) => input.write(line));
  output.setEncoding("utf8").on("data", (text) => host.receive(text));
  const test = {
    host,
    input,
    written: [],
    voices: [],
    stops: [],
    closed: [],
    exits: [],
    logs: [],
    drains: [],
    baseDirs: [],
    /** The number of the plugin's last call of this method. */
    idOf: (method) => host.ids.get(method),
  };
  const engine = {
    check() {},
    async *synthesize({ text, voice }) {
      test.voices.push(voice);
      yield text;
    },
    close: async () => void test.closed.push("engine"),
    ...engineParts,
  };
  const sink = {
    write: async (chunk) => void test.written.push(chunk),
    drain: () =>
      hold
        ? new Promise((resolve) => test.drains.push(resolve))
        : Promise.resolve(),
    stop: async ({ fade }) => {
      test.stops.push(fade);
      if (stop) return stop();
      return 0;
    },
    close: async () => void test.closed.push("sink"),
  };
  runBackend({
    input,
    output,
    manifest,
    createEngine: ({ baseDir }) => {
      test.baseDirs.push(baseDir);
      return engine;
    },
    createSink: () => sink,
    log: (code) => test.logs.push(code),
    exit: (code) => test.exits.push(code),
    ...parts,
  });
  return test;
}

async function start(options = {}) {
  const test = open(options);
  await test.host.request("initialize");
  await test.host.request("activate", {
    dataDir: tmpdir(),
    settings: options.settings,
  });
  const at = { chat: "c1", turn: "t1", message: "m1", segment: 0 };
  /** Sends a segment of a reply. The events of a turn only differ in `more`. */
  test.say = async (text, more = {}) => {
    const ids = { ...at, ...more };
    await test.host.event("segment.open", { replay: false, ...ids });
    await test.host.event("text.delta", { ...ids, offset: 0, text });
    await test.host.event("segment.closed", ids);
  };
  test.end = (outcome = "completed", more = {}) =>
    test.host.event("turn.ended", {
      chat: "c1",
      turn: "t1",
      outcome,
      ...more,
    });
  test.at = at;
  return test;
}

describe("the lifecycle", () => {
  it("says who it is, and serves nothing before activate", async () => {
    const { host, logs } = open();
    assert.deepEqual(await host.request("initialize"), {
      id: "voice",
      version: "0.7.1",
      hostApi: "^1.7",
    });
    assert.equal(await host.request("ping"), null);
    await assert.rejects(host.request("command.invoke"), refusal("not_active"));
    await host.event("segment.open", {});
    assert.deepEqual(logs, ["chat.event not_active"]);
    await assert.rejects(host.request("no.such"), refusal("unknown_method"));
    await assert.rejects(host.request("toString"), refusal("unknown_method"));
  });

  it("refuses a folder or a setting it cannot use", async () => {
    const { host } = open();
    for (const params of [
      {},
      { dataDir: "relative" },
      { dataDir: join(tmpdir(), "no-such-folder-of-voice") },
      { dataDir: tmpdir(), settings: null },
      { dataDir: tmpdir(), settings: { engine: null } },
      { dataDir: tmpdir(), settings: [] },
      { dataDir: tmpdir(), settings: { voice: "nobody" } },
      { dataDir: tmpdir(), settings: { speed: 9 } },
      { dataDir: tmpdir(), settings: { speakMode: "loud" } },
      { dataDir: tmpdir(), settings: { volume: 1 } },
    ])
      await assert.rejects(
        host.request("activate", params),
        refusal("invalid_params"),
        JSON.stringify(params),
      );
    assert.deepEqual(await host.request("activate", { dataDir: tmpdir() }), {
      engine: { ready: true },
    });
    await assert.rejects(
      host.request("activate", { dataDir: tmpdir() }),
      refusal("active"),
    );
  });

  it("starts from the folder that initialize named", async () => {
    // The host's supervisor does this and calls activate without params.
    const { host, baseDirs } = open();
    await host.request("initialize", { hostApi: "1.0", dataDir: tmpdir() });
    assert.deepEqual(await host.request("activate"), {
      engine: { ready: true },
    });
    assert.deepEqual(baseDirs, [tmpdir()]);
  });

  it("looks for the engine in the cache when the host names one", async () => {
    const { host, baseDirs } = open();
    const cacheDir = process.cwd();
    await host.request("activate", { dataDir: tmpdir(), cacheDir });
    assert.deepEqual(baseDirs, [cacheDir]);
  });

  it("starts from the cache and the settings that initialize named", async () => {
    const { host, baseDirs, voices } = open();
    const cacheDir = process.cwd();
    const settings = { engine: "nano", voice: "sergei", speed: 1.5 };
    await host.request("initialize", {
      hostApi: "1.0",
      dataDir: tmpdir(),
      cacheDir,
      settings,
    });
    await host.request("activate");
    assert.deepEqual(baseDirs, [cacheDir]);
    host.serve["chat.readMessage"] = () => ({ text: "Привет." });
    await host.request("command.invoke", {
      command: "speak",
      chat: "c1",
      message: "m1",
      on: true,
      generation: 1,
    });
    await until(() => voices.length === 1, "the sentence");
    assert.deepEqual(voices, [{ name: "sergei", speed: 1.5 }]);
  });

  it("prefers what activate names to what initialize named", async () => {
    const { host, baseDirs } = open();
    const cacheDir = process.cwd();
    await host.request("initialize", {
      dataDir: "relative",
      cacheDir: "relative",
      settings: { voice: "nobody" },
    });
    // What initialize named is checked when it is used.
    await assert.rejects(host.request("activate"), refusal("invalid_params"));
    await assert.rejects(
      host.request("activate", { dataDir: tmpdir(), cacheDir }),
      refusal("invalid_params"),
    );
    await host.request("activate", {
      dataDir: tmpdir(),
      cacheDir,
      settings: {},
    });
    assert.deepEqual(baseDirs, [cacheDir]);
  });

  it("is silent and has released all when deactivate is answered", async () => {
    const test = await start({ hold: true });
    await test.say("Раз. Два. Три.");
    await until(() => test.written.length === 1, "the first sentence");
    assert.equal(await test.host.request("deactivate"), null);
    assert.deepEqual(test.stops, [false]);
    assert.deepEqual(test.closed.sort(), ["engine", "sink"]);
    await until(() => test.exits.length === 1, "the exit");
    assert.deepEqual(test.exits, [0]);
    assert.equal(test.written.length, 1);
  });

  it("ends in the same way when the host is gone", async () => {
    const test = await start({ hold: true });
    await test.say("Раз. Два.");
    await until(() => test.written.length === 1, "the first sentence");
    test.input.end();
    await until(() => test.exits.length === 1, "the exit");
    assert.deepEqual(test.stops, [false]);
    assert.deepEqual(test.closed.sort(), ["engine", "sink"]);
  });
});

describe("a notice", () => {
  it("is never answered, and one that does not fit changes nothing", async () => {
    // The test host fails on an answer nobody waits for.
    const test = await start();
    const { host, at } = test;
    await host.notify("settings.changed", { key: "speed", value: 99 });
    await host.notify("settings.changed", { key: "volume", value: 1 });
    await host.notify("settings.changed", {});
    await host.event("no.such.event", { chat: "c1" });
    await host.event("text.delta", { ...at, offset: -1, text: "Раз." });
    await host.event("segment.open", { ...at, segment: "0", replay: false });
    assert.deepEqual(test.logs, [
      "settings.changed invalid_params",
      "settings.changed invalid_params",
      "settings.changed invalid_params",
      "chat.event unknown_event",
      "chat.event invalid_params",
      "chat.event invalid_params",
    ]);
    await test.say("Раз.");
    await until(() => test.voices.length === 1, "the sentence");
    assert.deepEqual(test.voices, [{ name: "ru_ekaterina" }]);
  });
});

describe("the live mode", () => {
  it("speaks a sentence before the reply has ended", async () => {
    const test = await start();
    const { host, at } = test;
    await host.event("segment.open", { ...at, replay: false });
    const text = "Первое предложение готово. Второе ещё";
    await host.event("text.delta", { ...at, offset: 0, text });
    await until(() => test.written.length === 1, "the first sentence");
    assert.deepEqual(test.written, ["Первое предложение готово."]);
    const offset = Buffer.byteLength(text);
    await host.event("text.delta", { ...at, offset, text: " пишется." });
    await host.event("segment.closed", at);
    await test.end();
    await until(() => test.written.length === 2, "the second sentence");
    assert.equal(test.written[1], "Второе ещё пишется.");
    await until(() => host.states("c1").at(-1) === null, "the end");
    assert.equal(host.states("c1")[0], "Speaking");
  });

  it("does not speak code, control text or a key", async () => {
    const test = await start();
    const key = `ghp_${"a1".repeat(18)}`;
    await test.say(
      `Готово.\n\n\`\`\`js\ncode();\n\`\`\`\n<think>Тайна.</think>Ключ ${key} тут.`,
    );
    await test.end();
    await settled();
    const heard = test.written.join(" ");
    assert.match(heard, /Готово/);
    assert.doesNotMatch(heard, /code|Тайна|ghp_|a1a1/);
  });

  it("never speaks a replayed turn", async () => {
    const test = await start();
    for (const speakMode of ["live", "answer"]) {
      await test.host.notify("settings.changed", {
        key: "speakMode",
        value: speakMode,
      });
      await test.say("Старый ответ.", { replay: true });
      await test.end("completed", { replay: true });
      // Text without the opening of its segment is one that was joined late.
      await test.host.event("text.delta", {
        ...test.at,
        offset: 0,
        text: "Старый ответ.",
      });
      await test.end();
    }
    await settled();
    assert.deepEqual(test.written, []);
    // An event that does not say whether it is a replay is not taken for live.
    await test.host.event("segment.open", test.at);
    assert.deepEqual(test.logs, ["chat.event invalid_params"]);
  });

  it("takes text once when it is sent twice, and none after a gap", async () => {
    const test = await start();
    const { host, at } = test;
    await host.event("segment.open", { ...at, replay: false });
    const first = { ...at, offset: 0, text: "Раз. " };
    await host.event("text.delta", first);
    await host.event("text.delta", first);
    await host.event("text.delta", { ...at, offset: 50, text: "Пять. " });
    await host.event("text.delta", { ...at, offset: 7, text: "Два. " });
    await host.event("segment.closed", at);
    await test.end();
    await settled();
    assert.deepEqual(test.written, ["Раз."]);
    assert.ok(
      host.states("c1").some((text) => text?.includes("did not arrive")),
    );
  });

  it("falls silent at turn.stopping, also for what still comes", async () => {
    const test = await start({ hold: true });
    await test.say("Раз. Два.");
    await until(() => test.written.length === 1, "the first sentence");
    await test.host.event("turn.stopping", { chat: "c1", turn: "t1" });
    assert.deepEqual(test.stops, [false]);
    await test.say("Три.", { message: "m2" });
    await test.end("cancelled");
    await settled();
    assert.deepEqual(test.written, ["Раз."]);
  });

  for (const [name, tell] of [
    ["chat.revoked", (host) => host.notify("chat.revoked", { chat: "c1" })],
    [
      "feed.closed",
      (host) => host.event("feed.closed", { chat: "c1", reason: "overflow" }),
    ],
    [
      "a cancelled turn",
      (host) =>
        host.event("turn.ended", {
          chat: "c1",
          turn: "t1",
          outcome: "cancelled",
        }),
    ],
  ])
    it(`falls silent at ${name}`, async () => {
      const test = await start({ hold: true });
      await test.say("Раз. Два.");
      await until(() => test.drains.length === 1, "the first sentence");
      await tell(test.host);
      assert.deepEqual(test.stops, [false]);
      test.drains.shift()();
      await settled();
      assert.deepEqual(test.written, ["Раз."]);
    });

  it("lets one chat speak at a time", async () => {
    const test = await start({ hold: true });
    await test.say("Раз.");
    await until(() => test.written.length === 1, "the first chat");
    await test.say("Чужой.", { chat: "c2", turn: "t2" });
    assert.deepEqual(test.host.states("c2"), ["Another chat is being spoken"]);
    // Revoking the silent chat does not disturb the one that speaks.
    await test.host.notify("chat.revoked", { chat: "c2" });
    assert.deepEqual(test.stops, []);
    await test.end();
    test.drains.shift()();
    await settled();
    await test.say("Теперь можно.", { chat: "c2", turn: "t3" });
    await until(() => test.written.length === 2, "the second chat");
    assert.deepEqual(test.written, ["Раз.", "Теперь можно."]);
  });

  it("uses new settings for the next segment", async () => {
    const test = await start({ settings: { engine: "nano", voice: "sergei" } });
    await test.say("Раз.");
    await test.host.notify("settings.changed", { key: "speed", value: 1.5 });
    await test.say("Два.", { segment: 1 });
    await until(() => test.voices.length === 2, "both sentences");
    assert.deepEqual(test.voices, [
      { name: "sergei", speed: 1 },
      { name: "sergei", speed: 1.5 },
    ]);
  });
});

describe("the answer mode", () => {
  const answer = { settings: { speakMode: "answer" } };

  it("speaks the last segment, once the turn has ended well", async () => {
    const test = await start(answer);
    await test.say("Сейчас посмотрю.");
    await test.say("Вот ответ.", { segment: 1 });
    await settled();
    assert.deepEqual(test.written, []);
    await test.end();
    await until(() => test.written.length === 1, "the answer");
    assert.deepEqual(test.written, ["Вот ответ."]);
  });

  for (const outcome of ["cancelled", "failed", "interrupted"])
    it(`speaks nothing of a turn that ended ${outcome}`, async () => {
      const test = await start(answer);
      await test.say("Вот ответ.");
      await test.end(outcome);
      await settled();
      assert.deepEqual(test.written, []);
    });

  it("speaks nothing of a turn that was stopped or has a gap", async () => {
    for (const method of ["turn.stopping", "feed.gap"]) {
      const test = await start(answer);
      const { host, at } = test;
      await host.event("segment.open", { ...at, replay: false });
      await host.event("text.delta", { ...at, offset: 0, text: "Вот." });
      await host.event(method, { chat: "c1", turn: "t1" });
      await test.end();
      await settled();
      assert.deepEqual(test.written, [], method);
    }
  });
});

describe("the commands", () => {
  const speak = {
    command: "speak",
    chat: "c1",
    message: "m9",
    on: true,
    generation: 9,
  };

  it("speaks one message, which it reads once", async () => {
    const test = await start();
    test.host.serve["chat.readMessage"] = () => ({
      text: "Старый ответ. Весь.",
    });
    assert.equal(await test.host.request("command.invoke", speak), null);
    await until(() => test.written.length === 2, "the message");
    assert.deepEqual(test.written, ["Старый ответ.", "Весь."]);
    assert.deepEqual(
      test.host.calls.find(([method]) => method === "chat.readMessage"),
      ["chat.readMessage", { chat: "c1", message: "m9", generation: 9 }],
    );
  });

  it("takes over from whatever is speaking", async () => {
    const test = await start({ hold: true });
    test.host.serve["chat.readMessage"] = () => ({ text: "Новое." });
    await test.say("Раз. Два.");
    await until(() => test.written.length === 1, "the first sentence");
    await test.host.request("command.invoke", { ...speak, chat: "c2" });
    await until(() => test.written.length === 2, "the message");
    assert.deepEqual(test.written, ["Раз.", "Новое."]);
    assert.equal(test.stops.length, 1);
  });

  for (const [name, stop] of [
    [
      "its Stop",
      (host) => host.request("command.invoke", { ...speak, on: false }),
    ],
    ["chat.revoked", (host) => host.notify("chat.revoked", { chat: "c1" })],
    ["deactivate", (host) => host.request("deactivate")],
  ])
    it(`does not speak a message that arrives after ${name}`, async () => {
      const test = await start();
      const read = Promise.withResolvers();
      test.host.serve["chat.readMessage"] = () => read.promise;
      const spoken = test.host.request("command.invoke", speak);
      spoken.catch(() => {});
      await settled();
      await stop(test.host);
      read.resolve({ text: "Поздно." });
      await assert.rejects(spoken, refusal("cancelled"));
      await settled();
      assert.deepEqual(test.written, []);
    });

  it("does not speak when the host withdraws the command", async () => {
    const test = await start();
    const read = Promise.withResolvers();
    test.host.serve["chat.readMessage"] = () => read.promise;
    const spoken = test.host.request("command.invoke", speak);
    await settled();
    test.host.send({ method: "$/cancel", params: { id: spoken.id } });
    await assert.rejects(spoken, refusal("cancelled"));
    read.resolve({ text: "Поздно." });
    await settled();
    assert.deepEqual(test.written, []);
  });

  it("subscribes to a chat that is switched on, and leaves it", async () => {
    const test = await start({ hold: true });
    const { host } = test;
    const toggle = (on) =>
      host.request("command.invoke", {
        command: "speak-replies",
        chat: "c1",
        on,
      });
    host.serve["chat.subscribe"] = () => null;
    assert.equal(await toggle(true), null);
    assert.deepEqual(host.calls, [["chat.subscribe", { chat: "c1" }]]);
    await test.say("Раз. Два.");
    await until(() => test.written.length === 1, "the first sentence");
    await toggle(false);
    assert.deepEqual(test.stops, [false]);
    host.serve["chat.subscribe"] = () =>
      Promise.reject({
        code: -32000,
        message: "off",
        data: { code: "chat_not_enabled" },
      });
    await assert.rejects(toggle(true), refusal("chat_not_enabled"));
    // A chat that is off gets no status, only the state of its reading.
    const { length } = host.states("c1");
    host.serve["chat.readMessage"] = () => ({ text: "Раз." });
    const click = { on: true, generation: 1 };
    const speak = { command: "speak", chat: "c1", message: "m9", ...click };
    await host.request("command.invoke", speak);
    await until(() => test.written.length === 2, "the message");
    await settled();
    assert.equal(host.states("c1").length, length);
  });

  it("says why it does not speak", async () => {
    const test = await start();
    const { host } = test;
    const invoke = (params) => host.request("command.invoke", params);
    await assert.rejects(
      invoke({ command: "sing" }),
      refusal("invalid_params"),
    );
    for (const wrong of [
      { message: undefined },
      { on: undefined },
      { on: 1 },
      { generation: undefined },
      { generation: "9" },
      { generation: -1 },
    ])
      await assert.rejects(
        invoke({ ...speak, ...wrong }),
        refusal("invalid_params"),
        JSON.stringify(wrong),
      );
    // The separate action of older versions is gone.
    await assert.rejects(
      invoke({ command: "stop", chat: "c1", message: "m9" }),
      refusal("invalid_params"),
    );
    host.serve["chat.readMessage"] = () => ({ text: "```\ncode\n```" });
    await assert.rejects(invoke(speak), refusal("nothing_to_say"));
    host.serve["chat.readMessage"] = () => ({});
    await assert.rejects(invoke(speak), refusal("host_answer"));
    host.serve["chat.readMessage"] = () =>
      Promise.reject({
        code: -32000,
        message: "used",
        data: { code: "message_not_granted" },
      });
    await assert.rejects(invoke(speak), refusal("message_not_granted"));
  });
});

describe("a reading", () => {
  const READ = "Раз. Два. Три.";
  const press = (test, message, generation, on = true, chat = "c1") =>
    test.host.request("command.invoke", {
      ...{ command: "speak", chat, message, on, generation },
    });
  async function reader(options) {
    const test = await start({ hold: true, ...options });
    test.host.serve["chat.readMessage"] = () => ({ text: READ });
    return test;
  }
  /** Two messages of a turn that goes on: 101 is heard, and 102 waits. */
  async function pair(options) {
    const test = await reader(options);
    await test.say("Раз. Два.");
    await test.say("Три. Четыре.", { message: "m2", segment: 1 });
    await until(() => test.drains.length === 1, "the first message");
    assert.deepEqual(test.host.runs(), ["+", "+"]);
    assert.equal(test.host.lastGeneration, 102);
    return test;
  }
  /** The device plays one sentence after the other until none is left. */
  async function playOn(test) {
    for (; test.drains.length > 0; await settled())
      for (const go of test.drains.splice(0)) go();
  }

  it("shows its Stop before it sounds, and takes it back at the end", async () => {
    const test = await start();
    test.host.serve["chat.readMessage"] = () => ({ text: READ });
    const shown = Promise.withResolvers();
    test.host.serve["ui.setState"] = ({ active }) =>
      active ? shown.promise : null;
    assert.equal(await press(test, "m1", 17), null);
    await settled();
    assert.deepEqual(test.host.runs(), ["+17"]);
    assert.deepEqual(test.written, []);
    shown.resolve(null);
    await until(() => test.host.runs().length === 2, "the end");
    assert.deepEqual(test.host.runs(), ["+17", "-17"]);
    assert.deepEqual(test.written, ["Раз.", "Два.", "Три."]);
    // The chat is off, so it has no status.
    assert.deepEqual(test.host.states("c1"), []);
  });

  it("is silent when the host refuses to show its Stop", async () => {
    const test = await reader();
    test.host.serve["ui.setState"] = () =>
      Promise.reject({
        code: -32000,
        message: "over",
        data: { code: "chat_not_enabled" },
      });
    await press(test, "m1", 17);
    await settled();
    assert.deepEqual(test.written, []);
    // One that starts by itself is silent as well.
    await test.say("Сам. Начал.", { message: "m2" });
    await test.end();
    await settled();
    assert.deepEqual(test.written, []);
  });

  it("ends with its own Stop, which fades out", async () => {
    const test = await reader();
    await press(test, "m1", 17);
    await until(() => test.drains.length === 1, "the first sentence");
    assert.equal(await press(test, "m1", 17, false), null);
    assert.deepEqual(test.stops, [true]);
    await until(() => test.host.runs().length === 2, "the end");
    test.drains.shift()?.();
    await settled();
    assert.deepEqual(test.written, ["Раз."]);
    assert.deepEqual(test.host.runs(), ["+17", "-17"]);
  });

  it("goes on when the Stop is for another run", async () => {
    const test = await reader();
    await press(test, "mA", 17);
    await until(() => test.drains.length === 1, "message A");
    await press(test, "mB", 18);
    await until(() => test.written.length === 2, "message B");
    // A is over. Its late Stop, a guessed number and a known number with other
    // names change nothing.
    const { length } = test.stops;
    for (const [message, generation, chat] of [
      ["mA", 17, "c1"],
      ["mB", 17, "c1"],
      ["mB", 19, "c1"],
      ["mA", 18, "c1"],
      ["mB", 18, "c2"],
    ])
      assert.equal(await press(test, message, generation, false, chat), null);
    assert.equal(test.stops.length, length);
    await settled();
    await until(() => test.drains.length >= 1, "the device");
    for (const go of test.drains.splice(0)) go();
    await until(() => test.written.length === 3, "the rest of B");
    assert.deepEqual(test.host.runs(), ["+17", "-17", "+18"]);
  });

  it("audit_v02_regression: manual takeover silences both unfinished automatic sources", async () => {
    for (const speakMode of ["live", "answer"]) {
      const test = await start({ hold: true, settings: { speakMode } });
      const { at, host } = test;
      host.serve["chat.readMessage"] = () => ({ text: "Начало." });
      await host.event("segment.open", { ...at, replay: false });
      await host.event("text.delta", { ...at, text: "Начало", offset: 0 });
      await press(test, "m1", 17);
      await until(() => test.drains.length === 1, "manual sound");
      await press(test, "m1", 17, false);
      await host.event("text.delta", { ...at, text: " и конец.", offset: 12 });
      await host.event("segment.closed", at);
      await test.end();
      await settled();
      assert.deepEqual(test.written, ["Начало."]);
      assert.deepEqual(host.runs(), ["+17", "-17"]);
    }
  });

  it("audit_v02_control: can be started again after a Stop, under its new number only", async () => {
    const test = await reader();
    await press(test, "m1", 17);
    await until(() => test.drains.length === 1, "the first run");
    await press(test, "m1", 17, false);
    test.drains.splice(0).forEach((go) => {
      go();
    });
    await press(test, "m1", 18);
    await until(() => test.written.length === 2, "the second run");
    const { length } = test.stops;
    await press(test, "m1", 17, false);
    assert.equal(test.stops.length, length);
    assert.deepEqual(test.host.runs(), ["+17", "-17", "+18"]);
    await press(test, "m1", 18, false);
    assert.equal(test.stops.length, length + 1);
  });

  it("is taken back when it is replaced before its Stop could be shown", async () => {
    const test = await reader();
    const { host } = test;
    const slow = Promise.withResolvers();
    host.serve["ui.setState"] = ({ generation, active }) =>
      generation === 17 && !active ? slow.promise : null;
    await press(test, "m1", 17);
    await until(() => test.drains.length === 1, "the first run");
    // The states of a message go out one by one, so 18 waits behind 17.
    assert.equal(await press(test, "m1", 18), null);
    await press(test, "m2", 19);
    assert.deepEqual(host.runs(), ["+17", "-17", "+19"]);
    slow.resolve(null);
    await until(() => host.runs().length === 4, "the end of 18");
    assert.deepEqual(host.runs(), ["+17", "-17", "+19", "-18"]);
    await playOn(test);
    assert.deepEqual(test.written, ["Раз.", "Раз.", "Два.", "Три."]);
    assert.deepEqual(host.runs(), ["+17", "-17", "+19", "-18", "-19"]);
  });

  it("that starts by itself waits for its number", async () => {
    const test = await reader();
    const answered = Promise.withResolvers();
    test.host.serve["ui.setState"] = ({ contribution, active }) =>
      contribution === "speak" && active ? answered.promise : null;
    await test.say("Раз. Два.");
    await settled();
    assert.deepEqual(test.written, []);
    // Nobody can know the number yet, so this Stop is for something else.
    assert.equal(await press(test, "m1", 18, false), null);
    answered.resolve({ generation: 18 });
    await until(() => test.written.length === 1, "the first sentence");
    await press(test, "m1", 18, false);
    assert.deepEqual(test.stops, [true]);
    assert.deepEqual(test.host.runs(), ["+", "-18"]);
  });

  it("is silent when its Stop comes in one piece with its number", async () => {
    const test = open({ hold: true });
    const { host, input } = test;
    await host.request("activate", { dataDir: tmpdir() });
    // The host's answer and the Stop are one chunk on the pipe.
    host.serve["ui.setState"] = () => new Promise(() => {});
    const at = { chat: "c1", turn: "t1", message: "m1", segment: 0 };
    await host.event("segment.open", { ...at, replay: false });
    await host.event("text.delta", { ...at, offset: 0, text: "Раз. Два. " });
    await until(() => host.runs().length === 1, "the call");
    const lines = [
      { id: test.idOf("ui.setState"), result: { generation: 18 } },
      {
        id: 900,
        method: "command.invoke",
        params: {
          ...{ command: "speak", chat: "c1", message: "m1" },
          ...{ on: false, generation: 18 },
        },
      },
    ].map((line) => `${JSON.stringify({ jsonrpc: "2.0", ...line })}\n`);
    host.expect(900);
    host.serve["ui.setState"] = () => null;
    input.write(lines.join(""));
    await until(() => host.runs().length === 2, "the end");
    await settled();
    assert.deepEqual(host.runs(), ["+", "-18"]);
    assert.deepEqual(test.written, []);
    await host.event("text.delta", { ...at, offset: 17, text: "Три. " });
    await settled();
    assert.deepEqual(test.written, []);
  });

  it("stops for the rest of its message, and the next one speaks", async () => {
    const test = await reader();
    const { host, at } = test;
    const text = "Раз. Два. ";
    await host.event("segment.open", { ...at, replay: false });
    await host.event("text.delta", { ...at, offset: 0, text });
    await until(() => test.drains.length === 1, "the first sentence");
    await press(test, "m1", host.lastGeneration, false);
    const offset = Buffer.byteLength(text);
    await host.event("text.delta", { ...at, offset, text: "Три. " });
    await host.event("segment.closed", at);
    await test.say("Четыре.", { segment: 1 });
    await playOn(test);
    assert.deepEqual(test.written, ["Раз."]);
    assert.deepEqual(host.runs(), ["+", "-101"]);
    // The operator has written into the running turn, and this is the answer.
    await test.say("Новый ответ.", { message: "m2", segment: 2 });
    await test.end();
    await test.say("Новый ход.", { turn: "t2", message: "m3" });
    await playOn(test);
    assert.deepEqual(test.written, ["Раз.", "Новый ответ.", "Новый ход."]);
    assert.deepEqual(host.runs(), ["+", "-101", "+", "+", "-102"]);
  });

  it("leaves another one of its turn speaking when it is stopped", async () => {
    const test = await pair();
    const { host } = test;
    const playTo = async (sentence) => {
      await until(() => test.written.at(-1) === sentence, sentence);
      assert.deepEqual(host.runs(), ["+", "+", "-101"], sentence);
      for (const go of test.drains.splice(0)) go();
    };
    assert.equal(await press(test, "m1", 101, false), null);
    assert.deepEqual(host.runs(), ["+", "+", "-101"]);
    assert.deepEqual(test.stops, [true]);
    await test.say("Поздно.", { segment: 2 });
    await playTo("Три.");
    await playTo("Четыре.");
    await settled();
    // 102 has nothing to say for now. What is late for 101 does not end it.
    await test.say("Опять поздно.", { segment: 3 });
    await settled();
    assert.deepEqual(host.runs(), ["+", "+", "-101"]);
    await test.say("Пять.", { message: "m2", segment: 4 });
    await test.end();
    await playTo("Пять.");
    await until(() => host.runs().length === 4, "the end of 102");
    await settled();
    assert.deepEqual(host.runs(), ["+", "+", "-101", "-102"]);
    assert.deepEqual(test.written, ["Раз.", "Три.", "Четыре.", "Пять."]);
    assert.deepEqual(test.stops, [true]);
    const speaks = ["Speaking", null];
    assert.deepEqual(host.states("c1"), [...speaks, ...speaks]);
  });

  it("goes on without a break when one that waits behind it is stopped", async () => {
    const test = await pair();
    assert.equal(await press(test, "m2", 102, false), null);
    await test.say("Поздно.", { message: "m2", segment: 2 });
    await test.end();
    await playOn(test);
    assert.deepEqual(test.written, ["Раз.", "Два."]);
    assert.deepEqual(test.stops, []);
    assert.deepEqual(test.host.runs(), ["+", "+", "-102", "-101"]);
  });

  it("goes on beside another one when a Stop names neither of them", async () => {
    const test = await pair();
    for (const [message, generation, chat] of [
      ["m1", 102, "c1"],
      ["m2", 101, "c1"],
      ["m1", 100, "c1"],
      ["m2", 103, "c1"],
      ["m3", 101, "c1"],
      ["m1", 101, "c2"],
      ["m2", 102, "c2"],
    ])
      assert.equal(await press(test, message, generation, false, chat), null);
    assert.deepEqual(test.stops, []);
    assert.deepEqual(test.host.runs(), ["+", "+"]);
    await test.end();
    await playOn(test);
    assert.deepEqual(test.written, ["Раз.", "Два.", "Три.", "Четыре."]);
    assert.deepEqual(test.host.runs(), ["+", "+", "-101", "-102"]);
  });

  it("reports no lost text after its Stop, and that of another one", async () => {
    const test = await reader();
    const { host, at } = test;
    const other = { ...at, message: "m2", segment: 1 };
    await host.event("segment.open", { ...at, replay: false });
    await host.event("text.delta", { ...at, offset: 0, text: "Раз. Два. " });
    await until(() => test.drains.length === 1, "the first sentence");
    await press(test, "m1", 101, false);
    await host.event("text.delta", { ...at, offset: 500, text: "Поздно. " });
    await settled();
    assert.deepEqual(host.states("c1"), ["Speaking", null]);
    await host.event("segment.open", { ...other, replay: false });
    await host.event("feed.gap", { chat: "c1", turn: "t1" });
    await settled();
    const lost = "Part of the reply did not arrive and is not spoken";
    assert.deepEqual(host.states("c1"), ["Speaking", null, lost]);
    assert.deepEqual(test.logs, ["speech feed_gap"]);
  });

  it("is stopped without another one that waits for its number", async () => {
    const test = await reader();
    const { host } = test;
    const second = Promise.withResolvers();
    host.serve["ui.setState"] = ({ contribution, message, active }) => {
      if (contribution !== "speak" || !active) return null;
      return message === "m1" ? { generation: 101 } : second.promise;
    };
    await test.say("Раз. Два.");
    await test.say("Три.", { message: "m2", segment: 1 });
    await until(() => test.drains.length === 1, "the first message");
    await press(test, "m1", 101, false);
    await settled();
    assert.deepEqual(test.written, ["Раз."]);
    second.resolve({ generation: 102 });
    await test.end();
    await until(() => test.written.length === 2, "the second message");
    await playOn(test);
    assert.deepEqual(test.written, ["Раз.", "Три."]);
    assert.deepEqual(host.runs(), ["+", "+", "-101", "-102"]);
  });

  for (const [name, cancel, ended] of [
    [
      "when the turn is stopped",
      async ({ host, end }) => {
        await host.event("turn.stopping", { chat: "c1", turn: "t1" });
        await end("cancelled");
      },
      ["-101", "-102"],
    ],
    [
      "when the turn is cancelled",
      ({ end }) => end("cancelled"),
      ["-101", "-102"],
    ],
    [
      "at chat.revoked",
      ({ host }) => host.notify("chat.revoked", { chat: "c1" }),
      ["-101", "-102"],
    ],
    [
      "at feed.closed",
      ({ host }) => host.event("feed.closed", { chat: "c1" }),
      ["-101", "-102"],
    ],
    // The host drops the runs with the process and hears no more of them.
    ["at deactivate", ({ host }) => host.request("deactivate"), []],
  ])
    it(`ends together with the others of its turn ${name}`, async () => {
      const test = await pair();
      await cancel(test);
      await playOn(test);
      assert.deepEqual(test.written, ["Раз."]);
      assert.deepEqual(test.stops, [false]);
      assert.deepEqual(test.host.runs(), ["+", "+", ...ended]);
      if (ended.length === 0) return;
      // Nothing is left of the turn that would keep another chat silent.
      await test.say("Дальше.", { chat: "c2", turn: "t2", message: "m3" });
      await until(() => test.written.length === 2, "the other chat");
      assert.deepEqual(test.host.states("c2"), ["Speaking"]);
    });

  it("gives way with the others of its turn to one the operator picks", async () => {
    const test = await pair();
    test.host.serve["chat.readMessage"] = () => ({ text: "Старое." });
    await press(test, "m9", 200);
    await test.say("Поздно.", { segment: 2 });
    await test.say("Поздно.", { message: "m2", segment: 3 });
    await test.end();
    await playOn(test);
    assert.deepEqual(test.written, ["Раз.", "Старое."]);
    assert.deepEqual(test.host.runs(), [
      ...["+", "+", "-101", "-102"],
      ...["+200", "-200"],
    ]);
  });

  it("frees the floor when it is stopped, unless another one of its turn runs", async () => {
    const other = { chat: "c2", turn: "t2", message: "m3" };
    const alone = await reader();
    await alone.say("Раз. Два.");
    await until(() => alone.drains.length === 1, "the first message");
    await press(alone, "m1", 101, false);
    await alone.say("Другой чат.", other);
    await until(() => alone.written.length === 2, "the other chat");
    const test = await pair();
    await press(test, "m1", 101, false);
    await test.say("Другой чат.", other);
    await playOn(test);
    assert.deepEqual(test.written, ["Раз.", "Три.", "Четыре."]);
    assert.deepEqual(test.host.states("c2"), ["Another chat is being spoken"]);
  });

  it("goes on when its message does, after another one of its turn", async () => {
    const test = await pair();
    await test.say("Пять.", { segment: 2 });
    await playOn(test);
    // The first message was not complete, and the turn has not ended.
    assert.deepEqual(test.host.runs(), ["+", "+", "-102"]);
    await test.say("Шесть.", { segment: 3 });
    await test.end();
    await playOn(test);
    assert.deepEqual(test.written, [
      ...["Раз.", "Два.", "Три.", "Четыре."],
      ...["Пять.", "Шесть."],
    ]);
    assert.deepEqual(test.host.runs(), ["+", "+", "-102", "-101"]);
  });

  it("is followed by a new one when its message goes on after its end", async (t) => {
    const test = await reader();
    const { host } = test;
    // Simulate a pause longer than a scan slice without yielding the device.
    let now = 0;
    t.mock.method(performance, "now", () => now);
    await test.say("Раз.");
    now += 10;
    await test.say("Два.", { message: "m2", segment: 1 });
    assert.deepEqual(host.runs(), ["+", "+"]);
    await until(() => test.drains.length === 1, "the first message");
    test.drains.shift()();
    await until(() => test.drains.length === 1, "the second message");
    test.drains.shift()();
    await until(() => host.states("c1").at(-1) === null, "the device to fall silent");
    assert.deepEqual(host.runs(), ["+", "+", "-101"]);
    // Nothing sounds without a Stop, so the rest has one of its own.
    await test.say("Три. Четыре.", { segment: 2 });
    await until(() => test.written.length === 3, "the rest of the message");
    assert.deepEqual(host.runs(), ["+", "+", "-101", "-102", "+"]);
    await press(test, "m1", 101, false);
    assert.deepEqual(test.stops, []);
    await press(test, "m1", 103, false);
    await test.say("Поздно.", { segment: 3 });
    await test.end();
    await playOn(test);
    assert.deepEqual(test.written, ["Раз.", "Два.", "Три."]);
    assert.deepEqual(host.runs(), ["+", "+", "-101", "-102", "+", "-103"]);
  });

  it("does not begin while its number is no number", async () => {
    for (const answer of [null, {}, { generation: "18" }]) {
      const test = await reader();
      test.host.serve["ui.setState"] = () => answer;
      await test.say("Раз. Два.");
      await test.end();
      await settled();
      assert.deepEqual(test.written, [], JSON.stringify(answer));
    }
  });

  it("ends with the reason when the engine fails", async () => {
    const test = await reader({
      engine: {
        // biome-ignore lint/correctness/useYield: it fails before the first sound.
        async *synthesize() {
          const text = `Broken: C:\\canary\\${"x".repeat(200)}`;
          throw new VoiceError("engine_failed", text);
        },
      },
    });
    await press(test, "m1", 17);
    await until(() => test.host.runs().length === 2, "the end");
    const [, last] = test.host.calls.findLast(
      ([method]) => method === "ui.setState",
    );
    assert.deepEqual(last, {
      contribution: "speak",
      chat: "c1",
      message: "m1",
      generation: 17,
      active: false,
      text: "Broken",
      tone: "error",
    });
    assert.equal(test.stops.length <= 1, true);
  });

  it("fails alone, and another one of its turn is heard", async () => {
    const broken = Promise.withResolvers();
    const test = await reader({
      engine: {
        async *synthesize({ text }) {
          if (text === "Раз.") await broken.promise;
          yield text;
        },
      },
    });
    await test.say("Раз. Два.");
    await test.say("Три.", { message: "m2", segment: 1 });
    await test.end();
    assert.deepEqual(test.host.runs(), ["+", "+"]);
    broken.reject(new VoiceError("engine_failed", "Broken"));
    await until(() => test.written.length === 1, "the second message");
    await playOn(test);
    assert.deepEqual(test.written, ["Три."]);
    assert.deepEqual(test.host.runs(), ["+", "+", "-101", "-102"]);
    assert.deepEqual(test.logs, ["speech engine_failed"]);
  });

  it("asks the engine for the voice that is chosen", async () => {
    const asked = [];
    const test = await reader({
      settings: { sileroVoice: "xenia" },
      engine: { check: (voice) => asked.push(voice) },
    });
    await press(test, "m1", 17);
    await until(() => test.drains.length === 1, "the first sentence");
    assert.deepEqual(asked, [{ name: "xenia" }, { name: "xenia" }]);
    assert.deepEqual(test.voices[0], { name: "xenia" });
  });
});

describe("the settings of 0.3.0", () => {
  it("are taken by 0.3.0 as they are", () => {
    const stored = {
      engine: "nano",
      voice: "olga",
      speed: 1.2,
      speakMode: "answer",
      device: "cpu",
      dictation: true,
      recognizer: "whisper",
    };
    assert.deepEqual(readSettings(manifest030, stored), {
      ...stored,
      sileroVoice: "ru_ekaterina",
    });
    for (const engine of ["voxcpm2", "chatterbox"])
      assert.equal(readSettings(manifest030, { engine }).engine, engine);
  });

  it("have to be migrated where 0.3.1 has no such choice any more", () => {
    for (const retired of [
      { engine: "voxcpm2" },
      { engine: "chatterbox" },
      { device: "cuda" },
      { dictation: false },
      { recognizer: "gigaam" },
    ])
      assert.throws(
        () => readSettings(manifest, retired),
        { code: "invalid_params" },
        JSON.stringify(retired),
      );
    assert.deepEqual(readSettings(manifest, {}), {
      engine: "silero",
      qwenVoice: "masha-lively",
      sileroVoice: "ru_ekaterina",
      voice: "olga",
      speed: 1,
      speakMode: "live",
    });
  });
});

describe("the settings of 0.3.1", () => {
  it("are taken as they are, and the natural voice is added", () => {
    const stored = {
      engine: "nano",
      sileroVoice: "xenia",
      voice: "sergei",
      speed: 1.2,
      speakMode: "answer",
    };
    assert.deepEqual(readSettings(manifest031, stored), stored);
    assert.deepEqual(readSettings(manifest, stored), {
      ...stored,
      qwenVoice: "masha-lively",
    });
  });

  it("cannot hold what 0.4.0 writes, so the schema has a new number", () => {
    for (const written of [{ engine: "qwen" }, { qwenVoice: "sveta" }])
      assert.throws(() => readSettings(manifest031, written), {
        code: "invalid_params",
      });
    assert.deepEqual([manifest031.dataSchema, manifest040.dataSchema], [3, 4]);
  });
});

describe("the settings of 0.4.0", () => {
  it("are taken as they are, every natural voice of the package included", () => {
    const [{ fields }] = manifest040.contributes["settings.schema"];
    const { options } = fields.find(({ key }) => key === "qwenVoice");
    assert.equal(options.length, 4);
    for (const { value: qwenVoice } of options) {
      const stored = {
        engine: "qwen",
        qwenVoice,
        sileroVoice: "xenia",
        voice: "sergei",
        speed: 1.2,
        speakMode: "answer",
      };
      assert.deepEqual(readSettings(manifest040, stored), stored);
      assert.deepEqual(readSettings(manifest, stored), stored);
    }
    assert.deepEqual(readSettings(manifest, {}), readSettings(manifest040, {}));
  });

  it("cannot hold what 0.5.0 writes, so the schema has a new number", () => {
    assert.equal(
      readSettings(manifest, { qwenVoice: "custom" }).qwenVoice,
      "custom",
    );
    assert.throws(() => readSettings(manifest040, { qwenVoice: "custom" }), {
      code: "invalid_params",
    });
    assert.deepEqual([manifest040.dataSchema, manifest.dataSchema], [4, 5]);
  });
});

describe("a failing engine", () => {
  const missing = new VoiceError("model_missing", "The model is not there");
  const engine = {
    check() {
      throw missing;
    },
    // biome-ignore lint/correctness/useYield: it fails before the first sound.
    async *synthesize() {
      throw missing;
    },
  };

  it("is told at activate, by the status and by Speak", async () => {
    const test = open({ engine });
    assert.deepEqual(
      await test.host.request("activate", { dataDir: tmpdir() }),
      {
        engine: {
          ready: false,
          code: "model_missing",
          message: "The model is not there",
        },
      },
    );
    const click = { on: true, generation: 1 };
    const speak = { command: "speak", chat: "c1", message: "m", ...click };
    await assert.rejects(
      test.host.request("command.invoke", speak),
      refusal("model_missing"),
    );
    const at = { chat: "c1", turn: "t", message: "m", segment: 0 };
    await test.host.event("segment.open", { ...at, replay: false });
    // The first failure ends the reading, so the second sentence is not tried.
    await test.host.event("text.delta", {
      ...at,
      offset: 0,
      text: "Раз. Два. ",
    });
    await test.host.event("segment.closed", at);
    await until(() => test.logs.length === 1, "the failure");
    await settled();
    assert.equal(test.logs.length, 1);
    assert.deepEqual(test.host.runs(), ["+", "-101"]);
    assert.deepEqual(test.host.states("c1"), ["The model is not there"]);
    assert.deepEqual(test.written, []);
  });

  it("does not put the text of another error on the screen", async () => {
    const test = await start({
      engine: {
        // biome-ignore lint/correctness/useYield: it fails before the first sound.
        async *synthesize() {
          throw new Error("canary");
        },
      },
    });
    await test.say("Раз.");
    await until(() => test.host.states("c1").length > 0, "the status");
    assert.deepEqual(test.host.states("c1"), ["Speech failed"]);
    assert.doesNotMatch(test.logs.join(), /canary/);
  });

  for (const [code, message, shown] of [
    [
      "runtime_missing",
      "The speech runtime is not installed: C:\\Users\\canary\\runtime\\Scripts\\python.exe",
      "The speech runtime is not installed",
    ],
    [
      "model_missing",
      "The speech model is not installed (D:/canary/vocab.json)",
      "The speech model is not installed",
    ],
    ["runtime_missing", "\\\\canary\\share\\python.exe", "Speech failed"],
    ["engine_failed", "Failed in /home/canary/runtime", "Failed in"],
    ["engine_failed", "A read/write error", "A read/write error"],
  ])
    it(`shows no path for ${JSON.stringify(message)}`, async () => {
      const test = await start({
        engine: {
          // biome-ignore lint/correctness/useYield: it fails before the first sound.
          async *synthesize() {
            throw new VoiceError(code, message);
          },
        },
      });
      await test.say("Раз.");
      await until(() => test.host.states("c1").length > 0, "the status");
      assert.deepEqual(test.host.states("c1"), [shown]);
      assert.deepEqual(test.logs, [`speech ${code}`]);
    });

  it("names no path when the real engine is not installed", async () => {
    const baseDir = mkdtempSync(join(tmpdir(), "voice-canary-"));
    after(() => rmSync(baseDir, { recursive: true }));
    const test = open({ createEngine: () => new NanoEngine({ baseDir }) });
    const { host } = test;
    const { engine } = await host.request("activate", { dataDir: baseDir });
    assert.equal(engine.code, "runtime_missing");
    const at = { chat: "c1", turn: "t", message: "m", segment: 0 };
    await host.event("segment.open", { ...at, replay: false });
    await host.event("text.delta", { ...at, offset: 0, text: "Раз. " });
    await host.event("segment.closed", at);
    await until(() => host.states("c1").length > 0, "the status");
    assert.deepEqual(host.states("c1"), [
      "The speech runtime is not installed. Open Voice settings to prepare Compact.",
    ]);
    const click = { on: true, generation: 1 };
    const command = { command: "speak", chat: "c1", message: "m", ...click };
    await assert.rejects(host.request("command.invoke", command), (error) => {
      assert.equal(error.message, "The speech runtime is not installed. Open Voice settings to prepare Compact.");
      return true;
    });
    assert.doesNotMatch(JSON.stringify(host.calls), /canary|python/);
  });
});

describe("the data of schema 2", () => {
  const temp = mkdtempSync(join(tmpdir(), "voice-schema-"));
  after(() => rmSync(temp, { recursive: true }));
  const schema2 = {
    library,
    manifest: { ...manifest, version: "0.1.1", dataSchema: 2 },
  };
  /** A data folder with this text as its state. */
  const folder = (state) => {
    const dataDir = mkdtempSync(join(temp, "data-"));
    if (state !== undefined) writeFileSync(join(dataDir, "state.json"), state);
    return dataDir;
  };
  const stateOf = (dataDir) =>
    readFileSync(join(dataDir, "state.json"), "utf8");
  const old = JSON.stringify({
    schemaVersion: 1,
    settings: { engine: "nano", voice: "sergei", speed: 1.5 },
  });

  it("comes from schema 1 and keeps its settings", async () => {
    const { host, voices } = open(schema2);
    const dataDir = folder(old);
    await host.request("initialize", { dataDir });
    assert.deepEqual(await host.request("migrate", { from: 1, to: 2 }), {
      dataSchema: 2,
    });
    assert.deepEqual(JSON.parse(stateOf(dataDir)).settings, {
      engine: "nano",
      voice: "sergei",
      speed: 1.5,
    });
    await host.request("activate");
    host.serve["chat.readMessage"] = () => ({ text: "Привет." });
    await host.request("command.invoke", {
      command: "speak",
      chat: "c1",
      message: "m1",
      on: true,
      generation: 1,
    });
    await until(() => voices.length === 1, "the sentence");
    assert.deepEqual(voices, [{ name: "sergei", speed: 1.5 }]);
  });

  it("gives way to the settings the host names", async () => {
    const { host, voices } = open(schema2);
    const dataDir = folder(old);
    await host.request("migrate", { from: 1, to: 2, dataDir });
    const settings = { engine: "nano", voice: "tatiana" };
    await host.request("activate", { dataDir, settings });
    host.serve["chat.readMessage"] = () => ({ text: "Привет." });
    await host.request("command.invoke", {
      command: "speak",
      chat: "c1",
      message: "m1",
      on: true,
      generation: 1,
    });
    await until(() => voices.length === 1, "the sentence");
    assert.deepEqual(voices, [{ name: "tatiana", speed: 1 }]);
  });

  it("is not made by a version, or from a schema, it is not for", async () => {
    const dataDir = folder(old);
    const refused = async (options, params) => {
      const { host } = open(options);
      await assert.rejects(
        host.request("migrate", { dataDir, ...params }),
        refusal("unsupported_migration"),
        JSON.stringify(params),
      );
    };
    await refused({}, { from: 1, to: 2 });
    for (const params of [
      {},
      { from: 2, to: 1 },
      { from: 2, to: 2 },
      { from: 1, to: 3 },
      { from: "1", to: "2" },
    ])
      await refused(schema2, params);
    assert.equal(stateOf(dataDir), old);
  });

  it("leaves what it cannot read, and says so without a path", async () => {
    for (const [state, code] of [
      ["{", "state_damaged"],
      ['{"schemaVersion":3}', "state_version"],
    ]) {
      const { host } = open(schema2);
      const dataDir = folder(state);
      await assert.rejects(
        host.request("migrate", { from: 1, to: 2, dataDir }),
        (error) => {
          assert.equal(error.data.code, code);
          assert.doesNotMatch(error.message, /[\\/]/);
          return true;
        },
      );
      assert.deepEqual(readdirSync(dataDir), ["state.json"]);
      assert.equal(stateOf(dataDir), state);
    }
  });

  it("is needed to start, and is not migrated while Voice runs", async () => {
    const { host } = open(schema2);
    const dataDir = folder(old);
    await assert.rejects(
      host.request("activate", { dataDir }),
      refusal("state_version"),
    );
    assert.equal(stateOf(dataDir), old);
    await host.request("activate", { dataDir: folder() });
    await assert.rejects(
      host.request("migrate", { from: 1, to: 2, dataDir }),
      refusal("active"),
    );
    assert.equal(stateOf(dataDir), old);
  });
});

describe("the update to schema 5", () => {
  const temp = mkdtempSync(join(tmpdir(), "voice-update-"));
  after(() => rmSync(temp, { recursive: true }));
  const FILE = "flock-settings.json";
  const parts = { library, upgrade };

  /** The data of an older version, with what the operator chose in the app. */
  const folder = (choices, state) => {
    const dataDir = mkdtempSync(join(temp, "data-"));
    if (choices) writeFileSync(join(dataDir, FILE), JSON.stringify(choices));
    if (state)
      writeFileSync(join(dataDir, "state.json"), JSON.stringify(state));
    return dataDir;
  };
  const choicesOf = (dataDir) =>
    existsSync(join(dataDir, FILE))
      ? JSON.parse(readFileSync(join(dataDir, FILE), "utf8"))
      : {};

  /**
   * What the app does (`plugin_host/manager.rs`, `install`): it has a process
   * migrate a copy, ends it, reads the choices from the copy, shows them next to
   * the defaults and starts another process with them.
   */
  async function update(old, from, more = {}) {
    const dataDir = mkdtempSync(join(temp, "copy-"));
    cpSync(old, dataDir, { recursive: true });
    const migrating = open(parts);
    await migrating.host.request("initialize", { hostApi: "1.4", dataDir });
    const answer = await migrating.host.request("migrate", { from, to: 5 });
    assert.deepEqual(answer, { dataSchema: 5 });
    await migrating.host.request("deactivate");

    const settings = choicesOf(dataDir);
    const [{ fields }] = manifest.contributes["settings.schema"];
    const shown = Object.fromEntries(
      fields.filter(({ saveCommand }) => !saveCommand).map((field) => [field.key, settings[field.key] ?? field.default]),
    );
    const test = open({ ...parts, ...more });
    await test.host.request("initialize", {
      hostApi: "1.4",
      dataDir,
      cacheDir: more.cacheDir ?? temp,
      settings,
    });
    const { engine } = await test.host.request("activate");
    test.host.serve["chat.readMessage"] = () => ({ text: "Сборка готова." });
    test.speak = () =>
      test.host.request("command.invoke", {
        command: "speak",
        chat: "c1",
        message: "m1",
        on: true,
        generation: 1,
      });
    return { ...test, dataDir, settings, shown, engine };
  }

  const DEFAULTS = {
    engine: "silero",
    qwenVoice: "masha-lively",
    sileroVoice: "ru_ekaterina",
    voice: "olga",
    speed: 1,
    speakMode: "live",
  };
  const schema1 = { schemaVersion: 1, settings: {} };

  for (const [name, from, choices, kept] of [
    ["2, only the expressive voice", 2, { engine: "voxcpm2" }, {}],
    [
      "2, all that is retired beside what is not",
      2,
      {
        engine: "chatterbox",
        device: "cpu",
        dictation: true,
        recognizer: "whisper",
        sileroVoice: "xenia",
        voice: "sergei",
        speed: 1.3,
        speakMode: "answer",
      },
      {
        sileroVoice: "xenia",
        voice: "sergei",
        speed: 1.3,
        speakMode: "answer",
      },
    ],
    ["2, dictation", 2, { engine: "voxcpm2", dictation: true }, {}],
    ["1, dictation", 1, { engine: "voxcpm2", dictation: true }, {}],
    ["1, its own settings", 1, { voice: "tatiana" }, { voice: "tatiana" }],
    ["1, nothing chosen", 1, undefined, {}],
    ["2, nothing chosen", 2, undefined, {}],
    [
      "3, every choice",
      3,
      { sileroVoice: "xenia", voice: "sergei", speed: 1.3, speakMode: "live" },
      { sileroVoice: "xenia", voice: "sergei", speed: 1.3, speakMode: "live" },
    ],
    ["3, nothing chosen", 3, undefined, {}],
    [
      "4, a Russian voice beside a natural one",
      4,
      { sileroVoice: "xenia", qwenVoice: "sveta", speakMode: "answer" },
      { sileroVoice: "xenia", qwenVoice: "sveta", speakMode: "answer" },
    ],
    ["4, nothing chosen", 4, undefined, {}],
  ])
    it(`starts and speaks as a Russian voice from schema ${name}`, async () => {
      const old = folder(choices, from === 1 ? schema1 : undefined);
      const test = await update(old, from);
      assert.deepEqual(test.settings, kept);
      assert.deepEqual(test.shown, { ...DEFAULTS, ...kept });
      assert.deepEqual(test.engine, { ready: true });
      await test.speak();
      await until(() => test.written.length === 1, "the sentence");
      const name = test.shown.sileroVoice;
      assert.deepEqual(test.voices, [{ name }]);
      // The app goes back to the old folder when the operator does.
      assert.deepEqual(choicesOf(old), choices ?? {});
    });

  it("leaves Compact to whoever has chosen it", async () => {
    const choices = { engine: "nano", voice: "alexei", device: "cpu" };
    const test = await update(folder(choices), 2);
    assert.deepEqual(test.settings, { engine: "nano", voice: "alexei" });
    await test.speak();
    await until(() => test.written.length === 1, "the sentence");
    assert.deepEqual(test.voices, [{ name: "alexei", speed: 1 }]);
  });

  it("keeps a natural voice of 0.4.0 speaking", async () => {
    const choices = { engine: "qwen", qwenVoice: "dima-low" };
    const test = await update(folder(choices), 4);
    assert.deepEqual(test.settings, choices);
    assert.deepEqual(test.engine, { ready: true });
    await test.speak();
    await until(() => test.written.length === 1, "the sentence");
    assert.deepEqual(test.voices, [{ name: "dima-low" }]);
  });

  for (const from of [3, 4])
    it(`changes no file of schema ${from}`, async () => {
      const choices = { engine: "silero", sileroVoice: "xenia" };
      const state = { schemaVersion: 2, speakers: [], clips: [] };
      const dataDir = folder(choices, state);
      const read = () =>
        readdirSync(dataDir)
          .sort()
          .map((name) => [name, readFileSync(join(dataDir, name), "utf8")]);
      const before = read();
      const { host } = open(parts);
      const answer = await host.request("migrate", { from, to: 5, dataDir });
      assert.deepEqual(answer, { dataSchema: 5 });
      assert.deepEqual(read(), before);
    });

  it("keeps the speakers and their recordings from every older schema", async () => {
    // What a library of schema 2 holds, made by this code: the format is the same.
    const old = mkdtempSync(join(temp, "library-"));
    const speakers = library.SpeakerLibrary.open(old);
    const id = speakers.addSpeaker("Мира");
    const neutral = { emotion: "neutral", transcript: "Раз.", wav: wav(701) };
    const clip = speakers.addClip(id, neutral);
    speakers.bind("default", id);
    const state = readFileSync(join(old, "state.json"), "utf8");
    for (const from of [2, 3, 4]) {
      const test = await update(old, from, { casting });
      const listed = await test.host.request("command.invoke", {
        command: "speaker-list",
      });
      const { transcript: _, ...shown } = clip;
      assert.deepEqual(listed, {
        speakers: [{ id, name: "Мира", clips: [shown] }],
        bindings: { default: id },
      });
      assert.equal(
        readFileSync(join(test.dataDir, "state.json"), "utf8"),
        state,
      );
      const file = join(test.dataDir, "library", "clips", `${clip.sha256}.wav`);
      assert.ok(readFileSync(file).equals(neutral.wav), `from ${from}`);
    }
  });

  it("is refused from a schema there is none for", async () => {
    for (const params of [
      { from: 0, to: 5 },
      { from: 5, to: 5 },
      { from: 6, to: 5 },
      { from: 1, to: 2 },
      { from: 2, to: 3 },
      { from: 3, to: 4 },
      { from: 4, to: 6 },
      { from: 1, to: 6 },
      { from: "2", to: 5 },
      { from: 4.5, to: 5 },
    ])
      await assert.rejects(
        open(parts).host.request("migrate", { dataDir: folder(), ...params }),
        refusal("unsupported_migration"),
        JSON.stringify(params),
      );
  });

  it("is not made by 0.4.0, which still takes every older schema to its own", async () => {
    const older = { ...parts, manifest: manifest040 };
    const choices = { engine: "voxcpm2", sileroVoice: "xenia" };
    for (const from of [1, 2, 3]) {
      const dataDir = folder(choices, from === 1 ? schema1 : undefined);
      const { host } = open(older);
      const answer = await host.request("migrate", { from, to: 4, dataDir });
      assert.deepEqual(answer, { dataSchema: 4 });
      const kept = from < 3 ? { sileroVoice: "xenia" } : choices;
      assert.deepEqual(choicesOf(dataDir), kept);
    }
    for (const params of [
      { from: 4, to: 5 },
      { from: 3, to: 5 },
      { from: 5, to: 4 },
      { from: 5, to: 5 },
      { from: 4, to: 4 },
    ])
      await assert.rejects(
        open(older).host.request("migrate", { dataDir: folder(), ...params }),
        refusal("unsupported_migration"),
        JSON.stringify(params),
      );
    // Nor does it start with what 0.5.0 lets the operator choose.
    const { host } = open(older);
    await assert.rejects(
      host.request("activate", {
        dataDir: folder(),
        settings: { engine: "qwen", qwenVoice: "custom" },
      }),
      refusal("invalid_params"),
    );
  });

  const real = process.env.FLOCK_VOICE_ENGINE_DIR;
  it("really speaks after the expressive voice", { skip: !real }, async () => {
    const engines = [];
    const data = folder({ engine: "voxcpm2" });
    const receipt = "silero-receipt.json";
    cpSync(join(process.env.FLOCK_VOICE_DATA_DIR, receipt), join(data, receipt));
    const test = await update(data, 2, {
      cacheDir: real,
      createEngine: ({ engine, baseDir, dataDir }) => {
        engines.push(engine);
        return new SileroEngine({ baseDir, dataDir });
      },
    });
    assert.deepEqual([test.engine, engines], [{ ready: true }, ["silero"]]);
    await test.speak();
    await until(() => test.written.length > 0, "the sentence", 60_000);
    const [{ pcm, rate }] = test.written;
    assert.equal(rate, 48000);
    assert.ok(pcm.length > 48000 && pcm.some((byte) => byte !== 0));
    await test.host.request("deactivate");
  });
});

describe("every choice that the form offers", () => {
  it("reaches the engine, and none is refused", async () => {
    const [{ fields }] = manifest.contributes["settings.schema"];
    const valuesOf = (key) =>
      fields
        .find((field) => field.key === key)
        .options.map(({ value }) => value);
    const engines = [];
    const test = open({
      createEngine: ({ engine }) => {
        engines.push(engine);
        return {
          check() {},
          async *synthesize({ voice }) {
            yield { engine, ...voice };
          },
          close: async () => {},
        };
      },
    });
    const { host, logs, written } = test;
    await host.request("activate", { dataDir: tmpdir() });
    host.serve["chat.readMessage"] = () => ({ text: "Раз." });
    let generation = 0;
    const heard = async (key, value) => {
      await host.notify("settings.changed", { key, value });
      written.length = 0;
      generation += 1;
      const run = { message: "m1", on: true, generation };
      const speak = { command: "speak", chat: "c1", ...run };
      await host.request("command.invoke", speak);
      await until(() => written.length === 1, `${key} ${value}`);
      return written[0];
    };
    assert.deepEqual(valuesOf("engine"), ["qwen", "silero", "nano"]);
    for (const name of valuesOf("sileroVoice"))
      assert.deepEqual(await heard("sileroVoice", name), {
        engine: "silero",
        name,
      });
    assert.equal((await heard("engine", "nano")).engine, "nano");
    for (const name of valuesOf("voice"))
      assert.deepEqual(await heard("voice", name), {
        engine: "nano",
        name,
        speed: 1,
      });
    for (const speed of [0.5, 1.3, 2])
      assert.equal((await heard("speed", speed)).speed, speed);
    assert.equal((await heard("engine", "qwen")).name, "masha-lively");
    for (const name of valuesOf("qwenVoice"))
      assert.deepEqual(await heard("qwenVoice", name), {
        engine: "qwen",
        name,
      });
    assert.equal((await heard("engine", "silero")).engine, "silero");
    for (const mode of [...valuesOf("speakMode"), "live"])
      assert.equal((await heard("speakMode", mode)).engine, "silero");
    assert.deepEqual(engines, ["silero", "nano", "qwen", "silero"]);
    assert.deepEqual(logs, []);
    // What 0.3.0 could still send changes nothing.
    await host.notify("settings.changed", { key: "engine", value: "voxcpm2" });
    await host.notify("settings.changed", { key: "dictation", value: true });
    assert.deepEqual(logs, [
      "settings.changed invalid_params",
      "settings.changed invalid_params",
    ]);
    assert.equal(engines.length, 4);
  });
});

describe("a setting that Flock asks about first", () => {
  const damaged = new VoiceError(
    "runtime_damaged",
    `Natural voices are incomplete. See ${join(tmpdir(), "a folder", "x.dll")}`,
  );
  /** Engines by name, and what each was asked. `faults` are thrown by check. */
  function openWith({ faults = {}, probe, settings } = {}) {
    const asked = [];
    const made = [];
    const test = open({
      createEngine: ({ engine }) => {
        made.push(engine);
        return {
          check({ name }) {
            asked.push(`${engine} ${name}`);
            const fault = faults[name] ?? faults[engine];
            if (fault) throw fault;
          },
          probe: engine === "qwen" ? probe : undefined,
          async *synthesize({ voice: { name } }) {
            yield `${engine} ${name}`;
          },
          close: async () => {},
        };
      },
    });
    test.host.serve["chat.readMessage"] = () => ({ text: "Раз." });
    const ask = (key, value) =>
      test.host.request("settings.check", { key, value });
    const ready = test.host.request("activate", {
      dataDir: tmpdir(),
      settings,
    });
    return { ...test, asked, made, ask, ready };
  }
  const readAloud = (host, generation) =>
    host.request("command.invoke", {
      command: "speak",
      chat: "c1",
      message: "m1",
      on: true,
      generation,
    });

  it("is refused with words that name no path, and nothing changes", async () => {
    const test = openWith({ faults: { qwen: damaged } });
    await test.ready;
    await assert.rejects(test.ask("engine", "qwen"), (error) => {
      assert.equal(error.data.code, "runtime_damaged");
      assert.match(error.message, /^Natural voices are incomplete/);
      assert.doesNotMatch(error.message, /[\\/]/);
      return true;
    });
    // The reply is read with the voice type that is stored.
    await readAloud(test.host, 1);
    await until(() => test.written.length === 1, "the message");
    assert.deepEqual(test.written, ["silero ru_ekaterina"]);
  });

  it("is looked at with the voice it would have, and is not yet used", async () => {
    let probes = 0;
    const probe = async ({ signal }) => {
      assert.ok(signal instanceof AbortSignal);
      probes += 1;
      return "8.0 GB is free.";
    };
    const test = openWith({ probe, settings: { qwenVoice: "sveta" } });
    await test.ready;
    test.asked.length = 0;
    assert.equal(await test.ask("engine", "qwen"), null);
    assert.deepEqual([test.asked, probes], [["qwen sveta"], 1]);
    await readAloud(test.host, 1);
    await until(() => test.written.length === 1, "the message");
    assert.deepEqual(test.written, ["silero ru_ekaterina"]);
  });

  it("is refused when the graphics card is full or gives no answer", async () => {
    const low = new VoiceError("gpu_memory_low", "3.3 GB is free.");
    const test = openWith({ probe: () => Promise.reject(low) });
    await test.ready;
    await assert.rejects(test.ask("engine", "qwen"), refusal("gpu_memory_low"));
  });

  it("is refused for a voice whose model is not there", async () => {
    const missing = new VoiceError("model_missing", "The model is not there");
    const test = openWith({ faults: { xenia: missing } });
    await test.ready;
    await assert.rejects(
      test.ask("sileroVoice", "xenia"),
      refusal("model_missing"),
    );
    assert.equal(await test.ask("sileroVoice", "ru_dmitriy"), null);
    assert.deepEqual(test.made, ["silero"]);
  });

  it("asks no engine about what does not concern the one in use", async () => {
    const test = openWith({ faults: { qwen: damaged, nano: damaged } });
    await test.ready;
    test.asked.length = 0;
    for (const [key, value] of [
      ["speakMode", "answer"],
      ["qwenVoice", "sveta"],
      ["voice", "sergei"],
      ["speed", 1.5],
      ["engine", "silero"],
    ])
      assert.equal(await test.ask(key, value), null, key);
    assert.deepEqual(test.asked, []);
    for (const [key, value] of [
      ["engine", "voxcpm2"],
      ["qwenVoice", "nobody"],
      ["speed", 9],
      ["volume", 1],
    ])
      await assert.rejects(
        test.ask(key, value),
        refusal("invalid_params"),
        key,
      );
  });

  it("is answered only while Voice is active", async () => {
    const { host } = open();
    const params = { key: "engine", value: "qwen" };
    await assert.rejects(
      host.request("settings.check", params),
      refusal("not_active"),
    );
  });
});

describe("the status of the voice types", () => {
  it("waits for a full inventory beyond the activation deadline", async () => {
    let activated = false;
    const { host } = open({
      createEngine: ({ engine }) => ({
        check() {
          if (engine !== "silero") throw new VoiceError("runtime_missing", "Missing");
        },
        async *synthesize() {},
        async close() {},
      }),
      createSink: () => ({
        async probe() {
          if (activated) await new Promise((resolve) => setTimeout(resolve, 2100));
        },
        async write() {},
        async drain() {},
        async stop() {},
        async close() {},
      }),
    });
    await host.request("activate", { dataDir: tmpdir() });
    activated = true;
    const lines = await host.request("command.invoke", { command: "voice-status" });
    assert.ok(lines.includes("Russian voices: Ready."));
  });

  it("has a line for each, and starts none of them", async () => {
    const speaks = async function* () {};
    const engines = {
      qwen: {
        check() {},
        probe: async () => "8.0 GB of graphics memory is free.",
        summary: "Since the start: 1 of 412 words without a stress mark.",
        synthesize: speaks,
        close: async () => {},
      },
      silero: { check() {}, synthesize: speaks, close: async () => {} },
      nano: {
        check() {
          const path = join(tmpdir(), "models", "x.onnx");
          throw new VoiceError("model_missing", `The model is not at ${path}`);
        },
        synthesize: speaks,
        close: async () => {},
      },
    };
    const { host } = open({ createEngine: ({ engine }) => engines[engine] });
    await host.request("activate", { dataDir: tmpdir() });
    const lines = await host.request("command.invoke", {
      command: "voice-status",
    });
    assert.deepEqual(lines.slice(0, 3), [
      "Natural voices: Ready. 8.0 GB of graphics memory is free.",
      "Since the start: 1 of 412 words without a stress mark.",
      "Russian voices: Ready.",
    ]);
    assert.equal(lines.length, 4);
    assert.match(lines[3], /^Compact: The model is not at/);
    assert.doesNotMatch(lines[3], /[\\/]/);
  });
});

describe("the status of the voice types as a list", () => {
  const faults = {
    silero: new VoiceError("model_missing", `The model is not there (${join(tmpdir(), "x.pt")})`),
    nano: new VoiceError("gpu_missing", "No card"),
  };
  const ask = async (hostApi) => {
    const { host } = open({
      createEngine: ({ engine }) => ({
        check() { if (faults[engine]) throw faults[engine]; },
        probe: async () => "8.0 GB of graphics memory is free.",
        ...(engine === "qwen" && { summary: "Since the start: 1 of 412 words." }),
        async *synthesize() {},
        async close() {},
      }),
    });
    await host.request("initialize", { hostApi, dataDir: tmpdir() });
    await host.request("activate");
    return host.request("command.invoke", { command: "voice-status" });
  };

  it("is what a host of API 1.7 gets", async () => {
    for (const hostApi of ["1.7", "1.8"])
      assert.deepEqual(await ask(hostApi), {
        kind: "status-list",
        items: [
          {
            label: "Natural voices", status: "ready", statusLabel: "Ready",
            detail: "8.0 GB of graphics memory is free.", meta: "Since the start: 1 of 412 words.",
          },
          { label: "Russian voices", status: "muted", statusLabel: "Not set up", detail: "The model is not there" },
          { label: "Compact", status: "error", statusLabel: "Unavailable", detail: "No card" },
        ],
      });
  });

  it("is lines of text for an older one", async () => {
    for (const hostApi of ["1.5", "1.6"])
      assert.deepEqual(await ask(hostApi), [
        "Natural voices: Ready. 8.0 GB of graphics memory is free.",
        "Since the start: 1 of 412 words.",
        "Russian voices: The model is not there",
        "Compact: No card",
      ]);
  });
});

describe("an engine that has to load first", () => {
  const LOADING = "Preparing the voice. Wait for loading to finish or press Stop.";
  /** Its first sound waits for `load()`. */
  function slow() {
    const { promise, resolve } = Promise.withResolvers();
    const engine = {
      isWarm: false,
      prepared: [],
      prepare: (voice) => void engine.prepared.push(voice),
      load() {
        engine.isWarm = true;
        resolve();
      },
      async *synthesize({ text }, { signal }) {
        const aborted = new Promise((done) =>
          signal.addEventListener("abort", done, { once: true }),
        );
        await Promise.race([promise, aborted]);
        if (!signal.aborted) yield text;
      },
    };
    return engine;
  }

  it("audit_v15_regression: explains a cold load beyond 30 seconds until speech starts", async (t) => {
    const engine = slow();
    const test = await start({ engine, hold: true });
    await test.say("Раз. Два.");
    await until(() => test.host.states("c1").length === 1, "the pill");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.timers.tick(31_000);
    t.mock.timers.reset();
    assert.deepEqual(test.host.states("c1"), [LOADING]);
    engine.load();
    await until(() => test.written.length === 1, "the first sentence");
    await until(() => test.host.states("c1").length === 2, "the next pill");
    assert.notEqual(test.host.states("c1")[1], LOADING);
    // Once it is warm the text does not come back.
    test.drains.shift()();
    await until(() => test.written.length === 2, "the second sentence");
    assert.equal(test.host.states("c1").filter((s) => s === LOADING).length, 1);
  });

  it("audit_v15_control: Stop clears preparation and a late load cannot restart speech", async () => {
    const engine = slow();
    const test = await start({ engine });
    test.host.serve["chat.subscribe"] = () => null;
    const toggle = { command: "speak-replies", chat: "c1" };
    await test.host.request("command.invoke", { ...toggle, on: true });
    test.host.serve["chat.readMessage"] = () => ({ text: "Раз." });
    const speak = { command: "speak", chat: "c1", message: "m1" };
    const run = { ...speak, generation: 1 };
    await test.host.request("command.invoke", { ...run, on: true });
    await until(() => test.host.states("c1").at(-1) === LOADING, "the pill");
    assert.deepEqual(test.host.runs(), ["+1"]);
    await test.host.request("command.invoke", { ...run, on: false });
    await until(() => test.host.states("c1").at(-1) === null, "its end");
    await until(() => test.host.runs().length === 2, "the end of the run");
    engine.load();
    await settled();
    assert.equal(test.host.states("c1").at(-1), null);
    assert.deepEqual(test.host.runs(), ["+1", "-1"]);
    assert.deepEqual(test.written, []);
  });

  it("shows only the button where replies are not read", async () => {
    const test = await start({ engine: slow() });
    test.host.serve["chat.readMessage"] = () => ({ text: "Раз." });
    const speak = { command: "speak", chat: "c1", message: "m1" };
    const run = { ...speak, generation: 1 };
    await test.host.request("command.invoke", { ...run, on: true });
    await until(() => test.host.runs().length === 1, "the button");
    await settled();
    assert.deepEqual(test.host.states("c1"), []);
  });

  it("loads while the reply is thought out, in the chat that is followed", async () => {
    const engine = slow();
    const settings = { engine: "qwen", qwenVoice: "sveta" };
    const test = await start({ engine, settings });
    const began = (params) => test.host.event("turn.started", params);
    await began({ chat: "c1", turn: "t0", replay: true });
    assert.deepEqual(engine.prepared, []);
    await began({ chat: "c1", turn: "t1", replay: false });
    assert.deepEqual(engine.prepared, [{ name: "sveta" }]);
    assert.deepEqual(test.logs, []);
  });

  it("is given every sentence alone, because it loses phrases of a long text", async () => {
    const engine = slow();
    engine.load();
    const test = await start({ engine });
    await test.say("Раз и два. Три. Пять. Шесть.");
    await until(() => test.written.length === 4, "the sentences");
    assert.deepEqual(test.written, ["Раз и два.", "Три.", "Пять.", "Шесть."]);
  });
});

describe("a speaker from the library", () => {
  const root = mkdtempSync(join(tmpdir(), "voice-cast-"));
  after(() => rmSync(root, { recursive: true }));
  const sha256 = (data) => createHash("sha256").update(data).digest("hex");
  const emotion = (value) => [{ key: "emotion", value }];
  const CUSTOM = { engine: "qwen", qwenVoice: "custom" };
  const FREE = "8.0 GB of graphics memory is free.";
  const NOBODY =
    "No speaker is chosen. Pick a Default speaker, or add one with a Neutral recording in the Speakers tab.";
  const NO_NEUTRAL =
    "The Default speaker has no Neutral recording. Add one in the Speakers tab, or pick another Default speaker.";
  const DAMAGED =
    "The Neutral recording of the Default speaker is damaged. Add it again in the Speakers tab.";
  const NONE_USABLE =
    "No chosen speaker has a usable Neutral recording. Add one in the Speakers tab, or pick a Default speaker.";
  let tone = 900;

  /**
   * Voice with engines that keep what they are asked. The natural voices
   * clone the voice `custom` and no other, like the real ones. `faults` are
   * thrown by `check` of an engine, `engineParts` are added to one by its name,
   * and `fill` gets the library before Voice starts.
   */
  async function cast({
    settings = CUSTOM,
    faults = {},
    forget,
    probe = async () => FREE,
    fill,
    engineParts = {},
    ...options
  } = {}) {
    const dataDir = mkdtempSync(join(root, "data-"));
    fill?.(library.SpeakerLibrary.open(dataDir));
    const kept = { dataDir, asked: [], requests: [], forgotten: [], probes: 0 };
    const createEngine = ({ engine }) => {
      const plain = {
        check({ name }) {
          test.asked.push(`${engine} ${name}`);
          if (faults[engine]) throw faults[engine];
        },
        async *synthesize(request) {
          test.requests.push(request);
          yield request.text;
        },
        close: async () => {},
        ...engineParts[engine],
      };
      if (engine !== "qwen") return plain;
      return {
        ...plain,
        capabilities: { clones: true },
        usesSpeaker: ({ name }) => name === "custom",
        probe(asked) {
          test.probes += 1;
          return probe(asked);
        },
        async forget() {
          await settled();
          // By now the device was told to be silent.
          test.forgotten.push(test.stops.length);
          await forget?.();
        },
      };
    };
    const parts = { library, upgrade, casting, createEngine, ...options };
    const test = Object.assign(open(parts), kept);
    const { host } = test;
    await host.request("initialize", { hostApi: "1.5", dataDir });
    test.answer = await host.request("activate", { settings });
    test.run = (command, args, chat = "c1") =>
      host.request("command.invoke", { command, chat, args });
    test.ask = (key, value) => host.request("settings.check", { key, value });
    test.change = (key, value) =>
      host.request("settings.changed", { key, value });
    test.pathOf = (clip) => join(dataDir, "library", "clips", `${clip}.wav`);
    /**
     * Adds a speaker with a recording for each emotion and chooses it for `to`.
     * `gains` names the loudness of some of them.
     */
    test.addSpeaker = async (name, emotions, to = "chat", gains = {}) => {
      const { speaker } = await test.run("speaker-add", { name });
      const clips = {};
      for (const label of emotions) {
        tone += 7; // Each recording is another one.
        const path = join(root, "import.wav");
        writeFileSync(path, wav(tone));
        const transcript = `${name}: ${label}.`;
        const loudness = label in gains ? { gainDb: gains[label] } : {};
        const args = { speaker, emotion: label, transcript, path, ...loudness };
        const { clip } = await test.run("clip-import", args);
        clips[label] = clip.sha256;
      }
      if (to) await test.run("speaker-bind", { speaker, to });
      return { speaker, clips };
    };
    const at = { chat: "c1", turn: "t1", message: "m1", segment: 0 };
    test.say = async (text, annotations, more = {}) => {
      const ids = { ...at, ...more };
      await host.event("segment.open", { ...ids, replay: false, annotations });
      await host.event("text.delta", { ...ids, offset: 0, text });
      await host.event("segment.closed", ids);
    };
    /** What the engine was told beside the text and the voice. */
    test.told = () =>
      test.requests.map(({ speakerClip, refTranscript, emotion: asked }) => [
        speakerClip?.sha256,
        speakerClip?.emotion,
        refTranscript,
        asked,
      ]);
    return test;
  }

  const refused = (code, message) => (error) => {
    assert.equal(error.data?.code, code, error.message);
    if (message !== undefined) assert.equal(error.message, message);
    // The settings form shows it in place, on one line and without a folder.
    assert.ok(error.message.length <= 120, error.message);
    assert.doesNotMatch(error.message, /[\\/]/);
    return true;
  };

  it("comes through a door of its own, without dictation and the engines of 0.2.0", async () => {
    assert.deepEqual(
      manifest.contributes.command.map(({ id }) => id),
      ["voice-status", "voice-setup", ...Object.keys(casting.LIBRARY_COMMANDS), "clip-preview"],
    );
    // What is behind it serves the commands, and nothing of dictation does.
    const test = await cast();
    assert.deepEqual(await test.run("speaker-list"), {
      speakers: [],
      bindings: {},
    });
    for (const command of ["dictation-start", "dictation-stop"])
      await assert.rejects(test.run(command), refusal("invalid_params"));
    // A package without the door has none of them, as 0.4.0.
    const older = open({ manifest: manifest040, library, upgrade });
    await older.host.request("activate", { dataDir: test.dataDir });
    for (const command of [...Object.keys(casting.LIBRARY_COMMANDS), "clip-preview"])
      await assert.rejects(
        older.host.request("command.invoke", { command }),
        refusal("invalid_params"),
        command,
      );
  });

  it("seeds the item forms from the chat binding and the item's own name", async () => {
    const test = await cast();
    await test.addSpeaker("Other", [], "default");
    const { speaker } = await test.addSpeaker("Reader", ["neutral"]);
    const args = { itemId: "other-item", itemName: "River" };
    assert.deepEqual(await test.run("item-voice-detail", args), {
      values: { speaker, name: "River", to: "chat" },
    });
  });

  it("leaves the speaker empty for an unbound chat and keeps every binding", async () => {
    const test = await cast();
    const { speaker } = await test.addSpeaker("Other", [], "default");
    await test.addSpeaker("Reader", [], "chat");
    const before = await test.run("speaker-list");
    assert.equal(before.bindings.default, speaker);
    const args = { itemId: "c1", itemName: "River" };
    assert.deepEqual(await test.run("item-voice-detail", args, "c2"), {
      values: { speaker: "", name: "River", to: "chat" },
    });
    assert.deepEqual(await test.run("speaker-list"), before);
  });

  it("needs no chat or item fields and never looks up a missing chat", async () => {
    const test = await cast();
    const { speaker } = await test.addSpeaker("Other", [], "default");
    await test.run("speaker-bind", { speaker }, "undefined");
    const before = await test.run("speaker-list");
    const command = "item-voice-detail";
    assert.deepEqual(await test.host.request("command.invoke", { command }), {
      values: { speaker: "", name: "", to: "chat" },
    });
    assert.deepEqual(await test.run("speaker-list"), before);
    for (const args of [{ itemId: 1 }, { itemName: false }, { to: "default" }])
      await assert.rejects(test.run(command, args), refusal("invalid_params"));
  });

  it("is spoken with the recording of the emotion, its text and its loudness", async () => {
    const test = await cast();
    assert.deepEqual(test.answer, {
      engine: { ready: false, code: "no_speaker", message: NOBODY },
    });
    const gains = { sad: "-4.5", warm: 12 };
    const emotions = ["neutral", "sad", "warm"];
    const { clips } = await test.addSpeaker("Мира", emotions, "chat", gains);
    await test.say("Раз.", emotion("sad"));
    await until(() => test.requests.length === 1, "the first sentence");
    assert.deepEqual(test.requests, [
      {
        text: "Раз.",
        voice: { name: "custom" },
        speakerClip: {
          path: test.pathOf(clips.sad),
          sha256: clips.sad,
          emotion: "sad",
          gainDb: -4.5,
        },
        refTranscript: "Мира: sad.",
        emotion: "sad",
      },
    ]);
    assert.equal(sha256(readFileSync(test.pathOf(clips.sad))), clips.sad);
    // One that was given no loudness is heard as it was recorded.
    await test.say("Два.", undefined, { segment: 1 });
    await test.say("Три.", emotion("warm"), { segment: 2 });
    await until(() => test.requests.length === 3, "the other sentences");
    assert.deepEqual(
      test.requests.slice(1).map(({ speakerClip }) => speakerClip),
      [
        {
          path: test.pathOf(clips.neutral),
          sha256: clips.neutral,
          emotion: "neutral",
          gainDb: 0,
        },
        {
          path: test.pathOf(clips.warm),
          sha256: clips.warm,
          emotion: "warm",
          gainDb: 12,
        },
      ],
    );
    assert.deepEqual(test.written, ["Раз.", "Два.", "Три."]);
    assert.deepEqual(test.logs, []);
  });

  it("has a recording of its own for each of the six emotions", async () => {
    const test = await cast();
    assert.equal(EMOTIONS.length, 6);
    const { clips } = await test.addSpeaker("Мира", EMOTIONS);
    assert.equal(new Set(Object.values(clips)).size, 6);
    const texts = ["Раз.", "Два.", "Три.", "Четыре.", "Пять.", "Шесть."];
    for (const [segment, label] of EMOTIONS.entries())
      await test.say(texts[segment], emotion(label), { segment });
    await until(() => test.requests.length === 6, "the six sentences");
    assert.deepEqual(
      test.told(),
      EMOTIONS.map((label) => [clips[label], label, `Мира: ${label}.`, label]),
    );
    assert.deepEqual(test.written, texts);
    assert.deepEqual(test.logs, []);
  });

  it("audit_v08_regression: an intact warm clip cannot bypass a missing or corrupt neutral", async () => {
    for (const code of ["absent-neutral", "corrupt-neutral"]) {
      const test = await cast();
      await test.addSpeaker("Олег", EMOTIONS, "default");
      const { clips } = await test.addSpeaker("Мира", ["neutral", "warm"]);
      if (code === "absent-neutral") await test.run("clip-purge", { clip: clips.neutral });
      else writeFileSync(test.pathOf(clips.neutral), "damaged");
      assert.equal(sha256(readFileSync(test.pathOf(clips.warm))), clips.warm);
      const preview = await test.run("emotion-resolve", { emotion: "warm" });
      assert.equal(preview.error, code);
      assert.equal(preview.clip, null);
      await test.say("Раз.", emotion("warm"));
      await until(() => test.logs.includes("speech " + code), code);
      assert.deepEqual([test.requests, test.written], [[], []]);
    }
  });

  it("audit_v08_control: uses the same speaker's warm clip or intact neutral", async () => {
    const test = await cast();
    const { clips } = await test.addSpeaker("Мира", ["neutral", "warm"]);
    // Another speaker has every emotion, and is not asked.
    await test.addSpeaker("Олег", EMOTIONS, "default");
    assert.equal((await test.run("emotion-resolve", { emotion: "warm" })).clip, clips.warm);
    writeFileSync(test.pathOf(clips.warm), "damaged");
    const neutral = [clips.neutral, "neutral", "Мира: neutral."];
    for (const [segment, [label, log, asked]] of [
      ["sad", "emotion absent-emotion", "sad"],
      ["warm", "emotion corrupt-emotion", "warm"],
      // A label that nobody knows counts as neutral, and is told as that.
      ["melancholic", "emotion unknown-label", "neutral"],
    ].entries()) {
      await test.say("Раз.", emotion(label), { segment });
      await until(() => test.requests.length === segment + 1, label);
      assert.deepEqual(test.told().at(-1), [...neutral, asked]);
      assert.deepEqual(test.logs.at(-1), log);
    }
    assert.equal(test.logs.length, 3);
  });

  it("stays silent instead of a voice of the package or another speaker", async () => {
    for (const [status, code, prepare] of [
      [
        "No speaker is chosen for this chat",
        "no_speaker",
        // Somebody speaks in another chat, and nobody in every other one.
        async (test) => {
          const { speaker } = await test.addSpeaker("Мира", EMOTIONS, null);
          await test.run("speaker-bind", { speaker }, "c2");
          await test.run("speaker-bind", { speaker, to: "persona:p1" });
        },
      ],
      [
        "The speaker has no recording for this emotion",
        "absent-neutral",
        // The speaker of the other chats has what this one lacks.
        async (test) => {
          await test.addSpeaker("Олег", EMOTIONS, "default");
          await test.addSpeaker("Мира", ["excited"]);
        },
      ],
      [
        "The recordings of the speaker are damaged",
        "corrupt-neutral",
        async (test) => {
          await test.addSpeaker("Олег", EMOTIONS, "default");
          const { clips } = await test.addSpeaker("Мира", ["neutral"]);
          writeFileSync(test.pathOf(clips.neutral), "damaged");
        },
      ],
    ]) {
      const test = await cast();
      await prepare(test);
      await test.say("Тайна.", emotion("sad"));
      await until(() => test.host.states("c1").length > 0, status);
      await settled();
      assert.deepEqual(test.host.states("c1"), [status]);
      assert.deepEqual([test.requests, test.written], [[], []]);
      assert.ok(test.logs.includes(`speech ${code}`), status);
      // Read aloud is refused for the same reason, when it needs neutral.
      test.host.serve["chat.readMessage"] = () => ({ text: "Раз." });
      const click = { message: "m9", on: true, generation: 1 };
      const speak = { command: "speak", chat: "c1", ...click };
      if (code !== "absent-neutral") {
        await assert.rejects(
          test.host.request("command.invoke", speak),
          refused(code, status),
        );
        assert.deepEqual([test.requests, test.written], [[], []]);
      }
    }
  });

  it("is not looked for by a voice of the package", async () => {
    for (const [settings, voice] of [
      [{ engine: "qwen", qwenVoice: "sveta" }, { name: "sveta" }],
      [{ engine: "qwen" }, { name: "masha-lively" }],
      [{ qwenVoice: "custom" }, { name: "ru_ekaterina" }],
      [
        { engine: "nano", qwenVoice: "custom" },
        { name: "olga", speed: 1 },
      ],
    ]) {
      // Neither an empty library nor one with a speaker changes what it says.
      for (const emotions of [null, EMOTIONS]) {
        const test = await cast({ settings });
        assert.deepEqual(test.answer, { engine: { ready: true } });
        if (emotions) await test.addSpeaker("Мира", emotions, "default");
        await test.say("Раз.", emotion("sad"));
        await until(() => test.requests.length === 1, "the sentence");
        assert.deepEqual(test.requests, [{ text: "Раз.", voice }]);
        assert.deepEqual(test.logs, []);
      }
    }
  });

  describe("when Flock asks whether it may be chosen", () => {
    const PRESET = { engine: "qwen", qwenVoice: "masha-lively" };
    /** Each leaves the library in a state in which nobody could speak. */
    const UNREADY = [
      ["an empty library", "no_speaker", NOBODY, async () => {}],
      [
        "a speaker that is chosen nowhere",
        "no_speaker",
        NOBODY,
        (test) => test.addSpeaker("Мира", EMOTIONS, null),
      ],
      [
        "a choice that was taken back",
        "no_speaker",
        NOBODY,
        async (test) => {
          await test.addSpeaker("Мира", EMOTIONS, "default");
          await test.run("speaker-bind", { to: "default" });
        },
      ],
      [
        "a default speaker without a neutral recording",
        "absent-neutral",
        NO_NEUTRAL,
        (test) => test.addSpeaker("Мира", ["sad", "warm"], "default"),
      ],
      [
        "a default speaker without any recording",
        "absent-neutral",
        NO_NEUTRAL,
        (test) => test.addSpeaker("Мира", [], "default"),
      ],
      [
        "a default speaker whose neutral recording is damaged",
        "corrupt-neutral",
        DAMAGED,
        async (test) => {
          const { clips } = await test.addSpeaker(
            "Мира",
            ["neutral"],
            "default",
          );
          writeFileSync(test.pathOf(clips.neutral), "damaged");
        },
      ],
      [
        "a default speaker whose neutral recording is gone",
        "corrupt-neutral",
        DAMAGED,
        async (test) => {
          const { clips } = await test.addSpeaker(
            "Мира",
            ["neutral"],
            "default",
          );
          rmSync(test.pathOf(clips.neutral));
        },
      ],
      [
        "a default speaker without one, beside a chat whose speaker has one",
        "absent-neutral",
        NO_NEUTRAL,
        async (test) => {
          await test.addSpeaker("Олег", EMOTIONS);
          await test.addSpeaker("Мира", ["sad"], "default");
        },
      ],
      [
        "speakers of chats and personas only, none with a neutral recording",
        "absent-neutral",
        NONE_USABLE,
        async (test) => {
          await test.addSpeaker("Олег", ["sad"]);
          await test.addSpeaker("Мира", [], "persona:p1");
          // One with a neutral recording is there, and chosen nowhere.
          await test.addSpeaker("Анна", EMOTIONS, null);
        },
      ],
      [
        "speakers of chats only, each neutral recording damaged",
        "corrupt-neutral",
        NONE_USABLE,
        async (test) => {
          for (const chat of ["c1", "c2"]) {
            const { speaker, clips } = await test.addSpeaker(
              chat,
              ["neutral", "sad"],
              null,
            );
            await test.run("speaker-bind", { speaker }, chat);
            writeFileSync(test.pathOf(clips.neutral), "damaged");
          }
        },
      ],
      [
        "speakers of chats only, one without a neutral recording and one damaged",
        "absent-neutral",
        NONE_USABLE,
        async (test) => {
          const { clips } = await test.addSpeaker("Олег", ["neutral"]);
          writeFileSync(test.pathOf(clips.neutral), "damaged");
          const { speaker } = await test.addSpeaker("Мира", ["warm"], null);
          await test.run("speaker-bind", { speaker }, "c2");
        },
      ],
    ];

    for (const [name, code, message, prepare] of UNREADY)
      it(`is refused in place with ${name}, and nothing changes`, async () => {
        const test = await cast({ settings: PRESET });
        await prepare(test);
        test.asked.length = 0;
        await assert.rejects(
          test.ask("qwenVoice", "custom"),
          refused(code, message),
        );
        // The installation was looked at first, and the graphics card not at all.
        assert.deepEqual([test.asked, test.probes], [["qwen custom"], 0]);
        // The same when the voice type is what changes.
        const other = await cast({ settings: { qwenVoice: "custom" } });
        await prepare(other);
        await assert.rejects(
          other.ask("engine", "qwen"),
          refused(code, message),
        );
        // Voice speaks on with what is stored.
        await test.say("Раз.", emotion("sad"), { chat: "c7" });
        await until(() => test.requests.length === 1, "the sentence");
        const voice = { name: "masha-lively" };
        assert.deepEqual(test.requests, [{ text: "Раз.", voice }]);
        assert.deepEqual([test.forgotten, test.stops], [[], []]);
      });

    /** Each leaves somebody who could speak. */
    const READY = [
      [
        "a default speaker with a neutral recording",
        (test) => test.addSpeaker("Мира", ["neutral"], "default"),
      ],
      [
        "a default speaker with one, beside a chat whose speaker has none",
        async (test) => {
          await test.addSpeaker("Олег", ["sad"]);
          await test.addSpeaker("Мира", ["neutral", "sad"], "default");
        },
      ],
      [
        "a default speaker whose second neutral recording is intact",
        async (test) => {
          const { speaker, clips } = await test.addSpeaker(
            "Мира",
            ["neutral"],
            "default",
          );
          writeFileSync(test.pathOf(clips.neutral), "damaged");
          const path = join(root, "second.wav");
          writeFileSync(path, wav(555));
          const second = { speaker, emotion: "neutral", transcript: "Два." };
          await test.run("clip-import", { ...second, path });
        },
      ],
      [
        "no default speaker, and one chat whose speaker has a neutral recording",
        async (test) => {
          await test.addSpeaker("Олег", ["sad"], "persona:p1");
          const { speaker } = await test.addSpeaker("Мира", ["neutral"], null);
          await test.run("speaker-bind", { speaker }, "c2");
        },
      ],
    ];

    for (const [name, prepare] of READY)
      it(`is accepted with ${name}`, async () => {
        const test = await cast({ settings: PRESET });
        await prepare(test);
        test.asked.length = 0;
        assert.equal(await test.ask("qwenVoice", "custom"), null);
        // The installation, the library, and then the graphics card.
        assert.deepEqual([test.asked, test.probes], [["qwen custom"], 1]);
        const other = await cast({ settings: { qwenVoice: "custom" } });
        await prepare(other);
        assert.equal(await other.ask("engine", "qwen"), null);
        assert.deepEqual(
          [other.asked.at(-1), other.probes],
          ["qwen custom", 1],
        );
        assert.deepEqual([test.forgotten, test.stops], [[], []]);
      });

    it("changes nothing by a yes, and speaks with the speaker once it is told", async () => {
      const test = await cast({ settings: PRESET });
      const { clips } = await test.addSpeaker("Мира", ["neutral"], "default");
      assert.equal(await test.ask("qwenVoice", "custom"), null);
      await test.say("Раз.");
      await until(() => test.requests.length === 1, "the first sentence");
      assert.deepEqual(test.requests[0].voice, { name: "masha-lively" });
      assert.equal(test.requests[0].speakerClip, undefined);
      assert.equal(await test.change("qwenVoice", "custom"), null);
      await test.say("Два.", emotion("sad"), { segment: 1 });
      await until(() => test.requests.length === 2, "the second sentence");
      assert.deepEqual(test.told().at(-1), [
        clips.neutral,
        "neutral",
        "Мира: neutral.",
        "sad",
      ]);
      // And back to a voice of the package, which asks nobody.
      test.asked.length = 0;
      assert.equal(await test.ask("qwenVoice", "sveta"), null);
      assert.deepEqual(test.asked, ["qwen sveta"]);
      // The speaker that is in use is not asked about again.
      assert.equal(await test.ask("qwenVoice", "custom"), null);
      assert.deepEqual(test.asked, ["qwen sveta"]);
    });

    it("is refused for the installation before the library, and for the card after it", async () => {
      const missing = new VoiceError(
        "runtime_missing",
        `Natural voices are not installed (${join(tmpdir(), "voice", "x")})`,
      );
      const none = await cast({ settings: PRESET, faults: { qwen: missing } });
      await assert.rejects(
        none.ask("qwenVoice", "custom"),
        refused("runtime_missing", "Natural voices are not installed"),
      );
      assert.equal(none.probes, 0);
      const low = new VoiceError("gpu_memory_low", "3.3 GB is free.");
      const full = await cast({
        settings: PRESET,
        probe: () => Promise.reject(low),
      });
      // The library decides before the card is asked, and the card after it.
      await assert.rejects(
        full.ask("qwenVoice", "custom"),
        refused("no_speaker", NOBODY),
      );
      assert.equal(full.probes, 0);
      await full.addSpeaker("Мира", ["neutral"], "default");
      await assert.rejects(
        full.ask("qwenVoice", "custom"),
        refused("gpu_memory_low", "3.3 GB is free."),
      );
      assert.equal(full.probes, 1);
    });

    it("is not asked about while another voice type speaks", async () => {
      const damaged = new VoiceError("runtime_damaged", "Incomplete.");
      const test = await cast({ settings: {}, faults: { qwen: damaged } });
      test.asked.length = 0;
      assert.equal(await test.ask("qwenVoice", "custom"), null);
      assert.equal(await test.change("qwenVoice", "custom"), null);
      for (const [key, value] of [
        ["speakMode", "answer"],
        ["sileroVoice", "xenia"],
        ["engine", "nano"],
      ])
        assert.equal(await test.ask(key, value), null, key);
      assert.deepEqual(test.asked, ["silero xenia", "nano olga"]);
      assert.equal(test.probes, 0);
      for (const value of ["Custom", "library", "", 5])
        await assert.rejects(
          test.ask("qwenVoice", value),
          refused("invalid_params"),
        );
    });
  });

  describe("when Voice starts with it", () => {
    const neutral = { emotion: "neutral", transcript: "Раз.", wav: wav(811) };
    /** A library with a default speaker and these recordings. */
    const withSpeaker = (clips) => (speakers) => {
      const id = speakers.addSpeaker("Мира");
      for (const clip of clips) speakers.addClip(id, clip);
      speakers.bind("default", id);
    };

    it("tells that nobody could speak, and starts all the same", async () => {
      const sad = { ...neutral, emotion: "sad" };
      for (const [fill, code, message] of [
        [undefined, "no_speaker", NOBODY],
        [withSpeaker([sad]), "absent-neutral", NO_NEUTRAL],
      ]) {
        const test = await cast({ fill });
        assert.deepEqual(test.answer, {
          engine: { ready: false, code, message },
        });
        assert.ok(message.length <= 120);
        assert.deepEqual([test.exits, test.probes], [[], 0]);
        // Its commands are there, and what they add is used without a restart.
        const { clips } = await test.addSpeaker("Олег", ["neutral"]);
        await test.say("Раз.");
        await until(() => test.requests.length === 1, "the sentence");
        assert.equal(test.requests[0].speakerClip.sha256, clips.neutral);
      }
    });

    it("tells that it is ready with somebody who could speak", async () => {
      const test = await cast({ fill: withSpeaker([neutral]) });
      assert.deepEqual(test.answer, { engine: { ready: true } });
      assert.deepEqual([test.asked, test.probes], [["qwen custom"], 0]);
      await test.say("Раз.", emotion("playful"));
      await until(() => test.requests.length === 1, "the sentence");
      assert.deepEqual(test.requests[0].speakerClip, {
        path: test.pathOf(sha256(neutral.wav)),
        sha256: sha256(neutral.wav),
        emotion: "neutral",
        gainDb: 0,
      });
    });

    it("tells what the installation lacks before the library is looked at", async () => {
      const where = join(tmpdir(), "voice", "qwen-runtime");
      const text = `Natural voices are not installed. See ${where}`;
      const faults = { qwen: new VoiceError("runtime_missing", text) };
      for (const fill of [undefined, withSpeaker([neutral])]) {
        const test = await cast({ fill, faults });
        // The host shows where the part is missing, as before.
        assert.deepEqual(test.answer, {
          engine: { ready: false, code: "runtime_missing", message: text },
        });
      }
    });
  });

  describe("in the status of the voice types", () => {
    const status = (test) => test.run("voice-status", undefined, undefined);

    it("is a line that says who is missing, or that it is ready", async () => {
      const test = await cast();
      assert.deepEqual(await status(test), [
        `Natural voices: ${NOBODY}`,
        "Russian voices: Ready.",
        "Compact: Ready.",
      ]);
      // The card is not asked about a voice that could not speak anyway.
      assert.equal(test.probes, 0);
      const { clips } = await test.addSpeaker("Мира", ["sad"], "default");
      assert.equal((await status(test))[0], `Natural voices: ${NO_NEUTRAL}`);
      const more = { speaker: (await test.run("speaker-list")).speakers[0].id };
      const path = join(root, "status.wav");
      writeFileSync(path, wav(733));
      const { clip } = await test.run("clip-import", {
        ...more,
        emotion: "neutral",
        transcript: "Раз.",
        path,
      });
      assert.equal((await status(test))[0], `Natural voices: Ready. ${FREE}`);
      assert.equal(test.probes, 1);
      writeFileSync(test.pathOf(clip.sha256), "damaged");
      const lines = await status(test);
      assert.equal(lines[0], `Natural voices: ${DAMAGED}`);
      for (const line of lines) assert.doesNotMatch(line, /[\\/]/);
      assert.ok(clips.sad);
      // It starts nothing and stops nothing.
      assert.deepEqual(
        [test.requests, test.forgotten, test.stops],
        [[], [], []],
      );
    });

    it("audit_v16_regression: preserves a persona binding without declaring the voice ready", async () => {
      const test = await cast({ settings: { qwenVoice: "custom" } });
      assert.deepEqual(await status(test), [
        `Natural voices: ${NOBODY}`,
        "Russian voices: Ready.",
        "Compact: Ready.",
      ]);
      const { speaker } = await test.addSpeaker("Мира", ["neutral"], "persona:p1");
      assert.equal((await status(test))[0], `Natural voices: ${NOBODY}`);
      assert.equal(library.SpeakerLibrary.open(test.dataDir).bindings["persona:p1"], speaker);
      // A voice of the package needs nobody.
      const preset = await cast({ settings: { engine: "qwen" } });
      assert.equal((await status(preset))[0], `Natural voices: Ready. ${FREE}`);
    });

    it("audit_v16_control: a reachable binding works and a persona cannot repair the default", async () => {
      const test = await cast();
      const { speaker } = await test.addSpeaker("Мира", ["neutral"], "persona:p1");
      await test.run("speaker-bind", { speaker, to: "chat" });
      assert.equal((await status(test))[0], `Natural voices: Ready. ${FREE}`);
      const { clips } = await test.addSpeaker("Олег", ["neutral"], "default");
      writeFileSync(test.pathOf(clips.neutral), "damaged");
      assert.equal((await status(test))[0], `Natural voices: ${DAMAGED}`);
    });

    it("audit_v17_control: rechecks recordings and reports a missing neutral before damage", async () => {
      const test = await cast();
      const { clips } = await test.addSpeaker("Мира", ["neutral"]);
      const { speaker } = await test.addSpeaker("Олег", ["sad"], null);
      await test.run("speaker-bind", { speaker }, "c2");
      const speakers = library.SpeakerLibrary.open(test.dataDir);
      const check = () => casting.checkSpeakers(casting.resolveClip, speakers);
      check();
      writeFileSync(test.pathOf(clips.neutral), "damaged");
      assert.throws(check, { code: "absent-neutral" });
      speakers.unbind("chat:c2");
      assert.throws(check, { code: "corrupt-neutral" });
    });

    it("names what the installation lacks first, without its folder", async () => {
      const where = join(tmpdir(), "voice", "qwen-runtime");
      const text = `Natural voices are not installed (${where})`;
      const faults = { qwen: new VoiceError("runtime_missing", text) };
      const test = await cast({ faults });
      const [line] = await status(test);
      assert.equal(line, "Natural voices: Natural voices are not installed");
    });
  });

  it("audit_v04_regression: never reserves the floor for an unbound speaker", async () => {
    const test = await cast();
    const { speaker } = await test.addSpeaker("Мира", ["neutral"], null);
    await test.run("speaker-bind", { speaker }, "c2");
    const denied = { chat: "c1", turn: "t1", message: "m1", segment: 0 };
    await test.host.event("segment.open", { ...denied, replay: false });
    await test.say("Готово.", [], { chat: "c2" });
    await until(() => test.written.length, "eligible speaker");
    await test.host.event("text.delta", { ...denied, text: "Без голоса.", offset: 0 });
    await test.host.event("segment.closed", denied);
    await test.host.event("turn.ended", { ...denied, outcome: "completed" });
    assert.deepEqual(test.written, ["Готово."]);
  });

  describe("whose recording is purged", () => {
    it("audit_v03_control: returns a cleanup error after committed storage if eviction fails", async () => {
      const test = await cast({ forget: async () => { throw new Error("eviction"); } });
      const { clips } = await test.addSpeaker("Мира", ["neutral"]);
      await assert.rejects(test.run("clip-purge", { clip: clips.neutral }), refusal("cleanup_failed"));
      assert.equal(existsSync(test.pathOf(clips.neutral)), false);
      assert.deepEqual(test.forgotten, [0]);
    });

    it("audit_v03_regression: awaits silence and eviction on storage failure and keeps the clip retryable", async () => {
      const gate = Promise.withResolvers();
      const test = await cast({ hold: true, stop: () => gate.promise });
      const { clips } = await test.addSpeaker("Мира", ["neutral"]);
      await test.say("Раз.");
      await until(() => test.written.length, "speaking");
      const { mkdirSync, renameSync } = await import("node:fs");
      const file = join(test.dataDir, "state.json");
      const saved = join(test.dataDir, "saved");
      renameSync(file, saved);
      mkdirSync(file);
      let done = false;
      const result = assert.rejects(test.run("clip-purge", { clip: clips.neutral }),
        refusal("storage_failed")).then(() => { done = true; });
      await until(() => test.forgotten.length, "eviction");
      assert.equal(done, false);
      assert.equal(existsSync(test.pathOf(clips.neutral)), false);
      gate.reject(new Error("device"));
      await result;
      assert.ok(test.logs.some((line) => line.includes("cleanup failed (stop)")));
      renameSync(file, join(test.dataDir, "empty"));
      renameSync(saved, file);
      assert.deepEqual(await test.run("clip-purge", { clip: clips.neutral }), { purged: clips.neutral });
    });

    it("is silenced, and the engine has forgotten it when the command answers", async () => {
      const test = await cast({ hold: true });
      const { clips } = await test.addSpeaker("Мира", ["neutral", "sad"]);
      await test.say("Раз.", emotion("sad"));
      await until(() => test.written.length === 1, "the sentence");
      assert.deepEqual([test.forgotten, test.stops], [[], []]);
      const answer = await test.run("clip-purge", { clip: clips.sad });
      assert.deepEqual(answer, { purged: clips.sad });
      // The device was stopped at once, before the engine was done forgetting.
      assert.deepEqual(test.forgotten, [1]);
      assert.deepEqual(test.stops, [false]);
      assert.equal(existsSync(test.pathOf(clips.sad)), false);
      // What is said next is made with what is left of the speaker.
      const made = test.requests.length;
      await test.say("Два.", emotion("sad"), { turn: "t2", message: "m2" });
      await until(() => test.requests.length === made + 1, "the next sentence");
      assert.deepEqual(test.told().at(-1), [
        clips.neutral,
        "neutral",
        "Мира: neutral.",
        "sad",
      ]);
      assert.ok(test.logs.includes("emotion absent-emotion"));
    });

    it("is forgotten also while a voice of the package is chosen", async () => {
      // The process of the natural voices may hold it from before the change.
      const test = await cast({ settings: { engine: "qwen" } });
      const { clips } = await test.addSpeaker("Мира", ["neutral"], "default");
      await test.run("clip-purge", { clip: clips.neutral });
      assert.deepEqual(test.forgotten.length, 1);
    });

    it("asks nothing of the engine when there is no such recording", async () => {
      const test = await cast();
      const { clips } = await test.addSpeaker("Мира", ["neutral"]);
      for (const clip of ["0".repeat(64), "../state", clips.neutral.slice(1)])
        await assert.rejects(
          test.run("clip-purge", { clip }),
          refused("unknown_clip"),
        );
      await assert.rejects(
        test.run("clip-purge", {}),
        refused("invalid_params"),
      );
      assert.deepEqual([test.forgotten, test.stops], [[], []]);
      assert.equal(existsSync(test.pathOf(clips.neutral)), true);
    });

    it("asks nothing of an engine that clones no voice", async () => {
      const test = await cast({ settings: { qwenVoice: "custom" } });
      const { clips } = await test.addSpeaker("Мира", ["neutral"], "default");
      const answer = await test.run("clip-purge", { clip: clips.neutral });
      assert.deepEqual(answer, { purged: clips.neutral });
      assert.deepEqual([test.forgotten, test.stops], [[], []]);
      assert.equal(existsSync(test.pathOf(clips.neutral)), false);
    });
  });

  describe("that is managed in Flock's own lists", () => {
    const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64}/;
    /** What is shown of an answer: all but the ids and the cursor. */
    const shownOf = (value) =>
      JSON.stringify(value, (key, member) =>
        ["id", "value", "selected", "next", "previewChild"].includes(key) ? undefined : member);

    it("is offered with its state and its recordings, and the default one is named", async () => {
      const test = await cast();
      assert.deepEqual(await test.run("speaker-options"), { options: [], selected: null });
      const ready = await test.addSpeaker("Мира", ["neutral", "sad"], "default");
      const mute = await test.addSpeaker("Олег", ["warm"], null);
      const broken = await test.addSpeaker("Анна", ["neutral"], null);
      writeFileSync(test.pathOf(broken.clips.neutral), "damaged");
      const answer = await test.run("speaker-options");
      assert.deepEqual(answer, {
        options: [
          {
            value: ready.speaker,
            label: "Мира",
            description: "2 recordings",
            badge: { label: "Ready", tone: "success" },
            playable: true,
          },
          {
            value: mute.speaker,
            label: "Олег",
            description: "1 recording. Add a Neutral recording so this speaker can be used.",
            badge: { label: "Needs neutral", tone: "warning" },
          },
          {
            value: broken.speaker,
            label: "Анна",
            description: "1 recording. The Neutral recording is damaged. Delete it and add it again.",
            badge: { label: "Damaged recording", tone: "destructive" },
          },
        ],
        selected: ready.speaker,
      });
      assert.doesNotMatch(shownOf(answer), UUID);
      await assert.rejects(test.run("speaker-options", { all: "yes" }), refusal("invalid_params"));
    });

    it("is listed with its badges, and without an id in what is shown", async () => {
      const test = await cast();
      assert.deepEqual(await test.run("speaker-collection"), { items: [] });
      const mira = await test.addSpeaker("Мира\nСтудия", ["sad", "neutral", "warm"], "default");
      await test.run("speaker-bind", { speaker: mira.speaker });
      await test.run("speaker-bind", { speaker: mira.speaker }, "c2");
      const oleg = await test.addSpeaker("Олег", [], null);
      const { items } = await test.run("speaker-collection");
      assert.deepEqual(items, [
        {
          id: mira.speaker,
          title: "Мира Студия",
          meta: "3 recordings · Neutral, Sad, Warm · Used in 2 chats",
          count: 3,
          badges: [
            { label: "Ready", tone: "success" },
            { label: "Default", tone: "default" },
            { label: "This chat", tone: "info" },
          ],
          flags: { isDefault: true, ready: true },
          // The recording that Flock plays for the speaker as a whole.
          previewChild: mira.clips.neutral,
        },
        {
          id: oleg.speaker,
          title: "Олег",
          subtitle: "Add a Neutral recording so this speaker can be used.",
          meta: "0 recordings",
          count: 0,
          badges: [{ label: "Needs neutral", tone: "warning" }],
          flags: { isDefault: false, ready: false },
        },
      ]);
      assert.doesNotMatch(shownOf(items), UUID);
      // Without a chat, and in another one, nobody is that of this chat.
      const command = "speaker-collection";
      for (const place of [{}, { chat: "c3" }]) {
        const [first] = (await test.host.request("command.invoke", { command, ...place })).items;
        assert.deepEqual(first.badges.map(({ label }) => label), ["Ready", "Default"]);
      }
    });

    it("shows its recordings by emotion, text and sound", async () => {
      const test = await cast();
      const gains = { neutral: 2, sad: "-4.5" };
      const { speaker, clips } = await test.addSpeaker("Мира", ["neutral", "sad"], "chat", gains);
      const page = await test.run("clip-collection", { speaker });
      assert.deepEqual(page, {
        items: [
          {
            id: clips.neutral,
            tag: { label: "Neutral" },
            text: "Мира: neutral.",
            meta: "0:01.5 · WAV 16 kHz mono · +2 dB",
            playable: true,
            deleteWarning: "Мира will not be able to speak until you add another Neutral recording.",
          },
          {
            id: clips.sad,
            tag: { label: "Sad" },
            text: "Мира: sad.",
            meta: "0:01.5 · WAV 16 kHz mono · -4.5 dB",
            playable: true,
          },
        ],
        more: false,
        next: null,
      });
      assert.doesNotMatch(shownOf(page), UUID);
      assert.ok(!JSON.stringify(page).includes("durationMs"));
      // With a second neutral one neither is the last, until one is damaged.
      const path = join(root, "another.wav");
      writeFileSync(path, wav(1501));
      const { clip } = await test.run("clip-import", {
        speaker, emotion: "neutral", transcript: "Ещё.", path, gainDb: 0,
      });
      const warned = async () =>
        (await test.run("clip-collection", { speaker })).items
          .filter(({ deleteWarning }) => deleteWarning).map(({ id }) => id);
      assert.deepEqual(await warned(), []);
      writeFileSync(test.pathOf(clips.neutral), "damaged");
      assert.deepEqual(await warned(), [clip.sha256]);
      for (const [args, code] of [
        [{}, "invalid_params"],
        [{ speaker: "nobody" }, "unknown_speaker"],
        [{ speaker, afterClip: "0".repeat(64) }, "invalid_params"],
      ])
        await assert.rejects(test.run("clip-collection", args), refusal(code));
    });

    it("tells the length and the format of a recording in one line", () => {
      const meta = (clip) => {
        const clips = [{ sha256: "a".repeat(64), emotion: "sad", transcript: "Раз.", ...clip }];
        const speakers = { speakers: [{ id: "a", name: "A", clips }] };
        const { items } = casting.LIBRARY_COMMANDS["clip-collection"]({ speakers }, { speaker: "a" });
        return items[0].meta;
      };
      for (const [durationMs, sampleRate, channels, gainDb, line] of [
        [6400, 24_000, 1, undefined, "0:06.4 · WAV 24 kHz mono · 0 dB"],
        [9960, 44_100, 2, 12, "0:10.0 · WAV 44.1 kHz stereo · +12 dB"],
        [30_000, 48_000, 2, -0.001, "0:30.0 · WAV 48 kHz stereo · 0 dB"],
        [61_250, 22_050, 1, -3, "1:01.3 · WAV 22.05 kHz mono · -3 dB"],
      ])
        assert.equal(meta({ durationMs, sampleRate, channels, gainDb }), line);
    });

    it("walks whole recordings within the answer and the page Flock can take", () => {
      const clipOf = (i, transcript) => ({
        sha256: createHash("sha256").update(String(i)).digest("hex"),
        transcript, emotion: "warm", sampleRate: 24_000, channels: 1, durationMs: 2000,
      });
      for (const [count, transcript, limit] of [
        [150, "\u0001".repeat(2000), 20],
        [450, "Раз.", 200],
      ]) {
        const clips = Array.from({ length: count }, (_, i) => clipOf(i, transcript));
        const speakers = { speakers: [{ id: "a", name: "A", clips }] };
        const list = (args) => casting.LIBRARY_COMMANDS["clip-collection"]({ speakers }, args);
        const ids = [];
        let afterClip;
        let pages = 0;
        do {
          const page = list({ speaker: "a", ...(afterClip && { afterClip }) });
          assert.ok(++pages <= count);
          assert.ok(page.items.length <= limit, String(page.items.length));
          assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 240 * 1024);
          ids.push(...page.items.map(({ id }) => id));
          afterClip = page.next;
          assert.equal(page.more, afterClip !== null);
        } while (afterClip);
        assert.ok(pages > 1);
        assert.deepEqual(ids, clips.map(({ sha256 }) => sha256));
      }
    });

    it("is among the 200 that are offered when it is in use, within 240 KiB", () => {
      const offer = (count, name, bindings) => {
        const list = Array.from({ length: count }, (_, i) => ({ id: `s${i}`, name, clips: [] }));
        const { resolveClip } = casting;
        const speakers = { get speakers() { return [...list]; }, bindings };
        return casting.LIBRARY_COMMANDS["speaker-options"]({ speakers, chat: "c1", resolveClip });
      };
      const few = offer(200, "A", { default: "s199" });
      assert.deepEqual(few.options.map(({ value }) => value), Array.from({ length: 200 }, (_, i) => `s${i}`));
      const many = offer(300, "\u0001A".repeat(50), { default: "s299", "chat:c1": "s250", "chat:c2": "s251" });
      const values = many.options.map(({ value }) => value);
      assert.deepEqual([values.length, many.selected], [200, "s299"]);
      assert.deepEqual(["s299", "s250", "s251"].map((id) => values.includes(id)), [true, true, false]);
      // Names no library takes, so that the size is what ends the list.
      const big = offer(200, "я".repeat(2000), { default: "s0" });
      assert.ok(big.options.length > 0 && big.options.length < 200);
      assert.ok(Buffer.byteLength(JSON.stringify(big)) <= 240 * 1024);
    });

    it("is refused as a whole list that is too big for an answer", () => {
      const list = Array.from({ length: 2000 }, (_, i) => ({ id: `s${i}`, name: "я".repeat(100), clips: [] }));
      const { resolveClip } = casting;
      const context = { speakers: { speakers: list, bindings: {} }, resolveClip };
      assert.throws(() => casting.LIBRARY_COMMANDS["speaker-collection"](context), { code: "too_large" });
    });

    it("gets another name, and is deleted with its recordings and its chats", async () => {
      const test = await cast();
      const { speaker, clips } = await test.addSpeaker("Мира", ["neutral", "sad"], "default");
      await test.run("speaker-bind", { speaker });
      const other = await test.addSpeaker("Олег", ["neutral"], null);
      await test.run("speaker-bind", { speaker: other.speaker }, "c2");
      assert.deepEqual(await test.run("speaker-rename", { speaker, name: "Мирослава" }), { speaker });
      assert.equal((await test.run("speaker-options")).options[0].label, "Мирослава");
      for (const [command, args, code] of [
        ["speaker-rename", { speaker, name: " " }, "invalid_speaker"],
        ["speaker-rename", { speaker }, "invalid_params"],
        ["speaker-rename", { speaker: "nobody", name: "A" }, "unknown_speaker"],
        ["speaker-delete", { speaker: "nobody" }, "unknown_speaker"],
        ["speaker-delete", {}, "invalid_params"],
      ])
        await assert.rejects(test.run(command, args), refusal(code), command);
      assert.deepEqual(test.forgotten, []);
      assert.deepEqual(await test.run("speaker-delete", { speaker }), { deleted: speaker });
      // The process of the natural voices holds what it made of them.
      assert.equal(test.forgotten.length, 1);
      for (const clip of Object.values(clips)) assert.ok(!existsSync(test.pathOf(clip)));
      assert.ok(existsSync(test.pathOf(other.clips.neutral)));
      const { speakers, bindings } = await test.run("speaker-list");
      assert.deepEqual(speakers.map(({ id }) => id), [other.speaker]);
      assert.deepEqual(bindings, { "chat:c2": other.speaker });
    });

    it("is explained in words beside the answer for programs", async () => {
      const test = await cast();
      const { speaker, clips } = await test.addSpeaker("Мира", ["neutral", "warm"], "chat", { warm: 3 });
      const ask = async (emotion, args) => {
        const { rows, ...told } = await test.run("emotion-resolve", { emotion, ...args });
        assert.equal(told.kind, "key-value");
        assert.equal(told.speaker, speaker);
        assert.doesNotMatch(JSON.stringify(rows), UUID);
        return [told.clip, Object.fromEntries(rows.map(({ label, value }) => [label, value])), rows];
      };
      assert.deepEqual((await ask("warm")).slice(0, 2), [clips.warm, {
        Speaker: "Мира",
        Emotion: "Warm",
        Result: "Exact match",
        Recording: 'Warm: "Мира: warm."',
        Format: "0:01.5 · WAV 16 kHz mono · +3 dB",
      }]);
      const [clip, fell, rows] = await ask("sad", { speaker: "" });
      assert.equal(clip, clips.neutral);
      assert.equal(fell.Result, "Fell back to Neutral: Мира has no recording for it");
      assert.equal(rows.find(({ label }) => label === "Result").tone, "warning");
      assert.equal((await ask(speaker))[1].Emotion, "Unknown, spoken as Neutral");
      writeFileSync(test.pathOf(clips.neutral), "damaged");
      const [none, silent, last] = await ask("sad", { speaker });
      assert.equal(none, null);
      assert.match(silent.Result, /damaged/);
      assert.equal(last.at(-1).tone, "destructive");
    });
  });

  describe("whose recording is listened to", () => {
    const SILENCE_MS = 1500;
    /** Players that keep what they are told. The first one is that of speech. */
    function players({ write, verify = {}, parts = {} } = {}) {
      const made = [];
      const createSink = ({ command, verify: whole, rate }) => {
        const sink = {
          command, rate, chunks: [], stops: [], drains: 0, closes: 0,
          async write(chunk) {
            if (sink !== made[0]) await whole?.();
            if (sink.closes) throw new VoiceError("cancelled", "Playback cancelled");
            sink.chunks.push(chunk);
            await write?.(sink);
          },
          async drain() { sink.drains += 1; },
          async stop({ fade }) { sink.stops.push(fade); return 0; },
          async close() { sink.closes += 1; },
        };
        made.push(sink);
        return sink;
      };
      const engineParts = Object.fromEntries(["qwen", "silero", "nano"].map((name) =>
        [name, { python: name, verify: verify[name] ?? (async () => {}), ...parts[name] }]));
      return { made, options: { createSink, engineParts } };
    }
    /** Voice with a speaker, and with players whose every write but the first waits. */
    async function listen({ settings = CUSTOM, gains, verify, parts, ...more } = {}) {
      const gate = Promise.withResolvers();
      const { made, options } = players({
        verify,
        parts,
        write: (sink) => (sink !== made[0] && sink.chunks.length > 1 ? gate.promise : undefined),
      });
      const test = await cast({ settings, ...options, ...more });
      const { speaker, clips } = await test.addSpeaker("Мира", ["neutral", "sad"], "default", gains);
      const preview = (args) => test.run("clip-preview", args);
      const play = (clip = clips.neutral) => preview({ action: "play", clip });
      return Object.assign(test, { made, gate, speaker, clips, preview, play });
    }
    const isOver = ({ closes }) => closes > 0;
    const heardBy = (sink) => Buffer.concat(sink.chunks.map(({ pcm }) => pcm));

    it("answers with the first quarter of a second, and plays all of it after that", async () => {
      const test = await listen({ gains: { neutral: 6 } });
      const clip = test.clips.neutral;
      assert.deepEqual(await test.play(), { playing: true, clip, durationMs: SILENCE_MS });
      const [, sink] = test.made;
      assert.deepEqual([sink.command, sink.rate], ["nano", 16_000]);
      // The next piece is on its way, and the answer has not waited for it.
      await until(() => sink.chunks.length === 2, "the second piece");
      await settled();
      assert.equal(sink.chunks.length, 2);
      test.gate.resolve();
      await until(() => isOver(sink), "the end");
      assert.equal(sink.drains, 1);
      const limit = Math.floor(16_000 * 0.25) * 2;
      for (const { pcm, rate } of sink.chunks) {
        assert.equal(rate, 16_000);
        assert.ok(pcm.length > 0 && pcm.length <= limit, String(pcm.length));
      }
      assert.equal(sink.chunks[0].pcm.length, limit);
      // With the loudness that the speaker has.
      const { pcm } = library.decodeWavForPreview(readFileSync(test.pathOf(clip)), 6);
      assert.ok(Buffer.concat(sink.chunks.map((chunk) => chunk.pcm)).equals(pcm));
      assert.deepEqual(test.logs, []);
    });

    it("takes nothing but the id of a recording that is there", async () => {
      const test = await listen();
      const { neutral } = test.clips;
      for (const clip of [
        undefined, "", 7, neutral.slice(1), `${neutral}0`, neutral.toUpperCase(),
        test.pathOf(neutral), `../${neutral}`, `${neutral}\n`, "g".repeat(64),
      ])
        await assert.rejects(test.preview({ action: "play", clip }), refusal("invalid_params"), String(clip));
      for (const args of [
        undefined, [], {}, { clip: neutral }, { action: "pause", clip: neutral },
        { action: "play", clip: neutral, path: test.pathOf(neutral) },
      ])
        await assert.rejects(test.preview(args), refusal("invalid_params"));
      await assert.rejects(test.play("0".repeat(64)), refusal("unknown_clip"));
      // A file beside the recordings is none, whatever its name.
      const stray = "f".repeat(64);
      writeFileSync(test.pathOf(stray), wav(77));
      await assert.rejects(test.play(stray), refusal("unknown_clip"));
      writeFileSync(test.pathOf(neutral), wav(78));
      await assert.rejects(test.play(), (error) => {
        assert.equal(error.data.code, "recording_damaged");
        assert.doesNotMatch(error.message, /[\\/]/);
        return true;
      });
      assert.equal(test.made.length, 1);
    });

    it("ends with Stop, and a Stop too many does nothing", async () => {
      const test = await listen();
      assert.deepEqual(await test.preview({ action: "stop" }), { playing: false });
      await test.play();
      const [, sink] = test.made;
      assert.deepEqual(await test.preview({ action: "stop" }), { playing: false });
      assert.deepEqual([sink.stops, sink.closes], [[true], 1]);
      const heard = sink.chunks.length;
      test.gate.resolve();
      await settled();
      assert.deepEqual([sink.chunks.length, sink.drains, sink.closes], [heard, 0, 1]);
      assert.deepEqual(await test.preview({ action: "stop", clip: test.clips.sad }), { playing: false });
      assert.deepEqual(test.logs, []);
    });

    it("asks nothing more of a player that was stopped in its last piece", async () => {
      const last = Promise.withResolvers();
      const { made, options } = players({
        write: (sink) => (sink.chunks.length === 6 ? last.promise : undefined),
      });
      const test = await cast(options);
      const { clips } = await test.addSpeaker("Мира", ["neutral"]);
      await test.run("clip-preview", { action: "play", clip: clips.neutral });
      await until(() => made[1].chunks.length === 6, "the last piece");
      await test.run("clip-preview", { action: "stop" });
      last.resolve();
      await settled();
      assert.deepEqual([made[1].drains, made[1].closes], [0, 1]);
    });

    it("gives way to the next one, whose player outlives the first", async () => {
      const test = await listen();
      await test.play();
      assert.equal((await test.play(test.clips.sad)).clip, test.clips.sad);
      const [, first, second] = test.made;
      assert.deepEqual([first.stops, first.closes], [[true], 1]);
      test.gate.resolve();
      await until(() => isOver(second), "the end of the second");
      assert.equal(first.closes, 1);
      assert.equal(second.drains, 1);
    });

    it("silences what is spoken first", async () => {
      const test = await listen({ settings: {} });
      const hold = Promise.withResolvers();
      test.made[0].drain = () => hold.promise;
      await test.say("Раз.");
      await until(() => test.made[0].chunks.length === 1, "the sentence");
      assert.deepEqual(test.made[0].stops, []);
      await test.play();
      assert.deepEqual(test.made[0].stops, [true]);
      hold.resolve();
    });

    for (const engine of ["qwen", "silero", "nano"])
      it(`ends before it is removed, also with the engine ${engine}`, async () => {
        for (const remove of [
          (test) => test.run("clip-purge", { clip: test.clips.neutral }),
          (test) => test.run("speaker-delete", { speaker: test.speaker }),
        ]) {
          const test = await listen({ settings: { engine, qwenVoice: "custom" } });
          await test.play();
          const [speech, sink] = test.made;
          const closing = Promise.withResolvers();
          sink.close = async () => { await closing.promise; sink.closes += 1; };
          let isAnswered = false;
          const removed = remove(test).then(() => { isAnswered = true; });
          await until(() => sink.stops.length === 1, "the stop");
          await settled();
          // The command answers when the player is gone, and not before.
          assert.equal(isAnswered, false);
          closing.resolve();
          await removed;
          assert.equal(sink.closes, 1);
          assert.ok(!existsSync(test.pathOf(test.clips.neutral)));
          // Only what clones has to forget it. Nobody was speaking.
          assert.equal(test.forgotten.length, engine === "qwen" ? 1 : 0);
          assert.deepEqual(speech.stops, []);
        }
      });

    it("plays on when a command removes nothing", async () => {
      const test = await listen();
      await test.play();
      const [, sink] = test.made;
      await assert.rejects(test.run("clip-purge", { clip: "0".repeat(64) }), refusal("unknown_clip"));
      await test.run("speaker-rename", { speaker: test.speaker, name: "Другое" });
      await test.run("speaker-collection");
      // History that is shown again is not spoken either.
      const at = { chat: "c1", turn: "t0", message: "m0", segment: 0 };
      await test.host.event("segment.open", { ...at, replay: true });
      assert.deepEqual([sink.stops, sink.closes], [[], 0]);
    });

    it("ends when a reply begins, a message is read, and the voice type changes", async () => {
      for (const begin of [
        (test) => test.say("Раз."),
        async (test) => {
          test.host.serve["chat.readMessage"] = () => ({ text: "Раз." });
          const run = { message: "m9", on: true, generation: 1 };
          await test.host.request("command.invoke", { command: "speak", chat: "c1", ...run });
        },
        (test) => test.change("engine", "nano"),
      ]) {
        const test = await listen({ settings: {} });
        await test.play();
        const [, sink] = test.made;
        await begin(test);
        await until(() => isOver(sink), "the end");
        assert.deepEqual(sink.stops, [true]);
      }
    });

    it("is over when deactivate is answered", async () => {
      const test = await listen();
      await test.play();
      const [, sink] = test.made;
      sink.close = async () => { await settled(); sink.closes += 1; };
      await test.host.request("deactivate");
      assert.equal(sink.closes, 1);
    });

    it("never sounds when it is stopped or withdrawn while it starts", async () => {
      for (const end of [
        (test) => test.preview({ action: "stop" }),
        (test) => test.say("Раз."),
        (test, id) => test.host.notify("$/cancel", { id }),
        (test) => test.run("clip-purge", { clip: test.clips.neutral }),
      ]) {
        const whole = Promise.withResolvers();
        const test = await listen({ verify: { nano: () => whole.promise } });
        const started = test.host.request("command.invoke", {
          command: "clip-preview", args: { action: "play", clip: test.clips.neutral },
        });
        const refused = assert.rejects(started, refusal("cancelled"));
        await until(() => test.made.length === 2, "the player");
        await end(test, started.id);
        whole.resolve();
        await refused;
        await settled();
        assert.deepEqual(test.made[1].chunks, []);
        assert.ok(isOver(test.made[1]));
        // No other runtime is tried for one that nobody waits for.
        assert.equal(test.made.length, 2);
      }
    });

    it("is played by the smallest voice type that is installed, whichever speaks", async () => {
      const damaged = async () => { throw new VoiceError("runtime_damaged", "Voice files changed"); };
      // Each is read whole before it plays anything, and the natural voices have 9 GB.
      for (const [engine, verify, tried] of [
        ["qwen", {}, ["nano"]],
        ["qwen", { nano: damaged }, ["nano", "silero"]],
        ["nano", { nano: damaged, silero: damaged }, ["nano", "silero", "qwen"]],
      ]) {
        const test = await listen({ settings: { engine, qwenVoice: "custom" }, verify });
        assert.equal((await test.play()).playing, true);
        const [, ...sinks] = test.made;
        assert.deepEqual(sinks.map(({ command }) => command), tried);
        assert.deepEqual(sinks.slice(0, -1).map(isOver), tried.slice(1).map(() => true));
        assert.equal(isOver(sinks.at(-1)), false);
      }
      const verify = { qwen: damaged, silero: damaged, nano: damaged };
      const none = await listen({ verify });
      await assert.rejects(none.play(), (error) => {
        assert.equal(error.data.code, "runtime_missing");
        // It is read in the settings and at a speaker, so it fits both places.
        assert.match(error.message, /\. Set up a voice type in Voice settings first\.$/);
        return true;
      });
      assert.ok(none.made.slice(1).every(isOver));
    });

    it("is the neutral one of a speaker that is named itself", async () => {
      const test = await listen({ gains: { neutral: 6 } });
      const { speaker, clips } = test;
      const play = (id) => test.preview({ action: "play", speaker: id });
      assert.deepEqual(await play(speaker), { playing: true, speaker, durationMs: SILENCE_MS });
      const [, sink] = test.made;
      test.gate.resolve();
      await until(() => isOver(sink), "the end");
      const { pcm } = library.decodeWavForPreview(readFileSync(test.pathOf(clips.neutral)), 6);
      assert.ok(heardBy(sink).equals(pcm));
      const mute = await test.addSpeaker("Олег", ["warm"], null);
      await assert.rejects(play(mute.speaker),
        refused("absent-neutral", "Add a Neutral recording so this speaker can be used."));
      writeFileSync(test.pathOf(clips.neutral), "damaged");
      await assert.rejects(play(speaker),
        refused("corrupt-neutral", "The Neutral recording is damaged. Delete it and add it again."));
      await assert.rejects(play("nobody"), refusal("unknown_speaker"));
      assert.equal(test.made.length, 2);
    });

    it("says what is wrong with the sound device, and asks no other voice type", async () => {
      const busy = new VoiceError("player_unavailable", "The sound device failed");
      const { made, options } = players({
        write: (sink) => { if (sink !== made[0]) throw busy; },
      });
      const test = await cast(options);
      const { clips } = await test.addSpeaker("Мира", ["neutral"]);
      const play = { action: "play", clip: clips.neutral };
      for (const count of [2, 3]) {
        await assert.rejects(test.run("clip-preview", play), refused("player_unavailable", busy.message));
        assert.equal(made.length, count);
        assert.ok(isOver(made.at(-1)));
      }
    });

    it("ends with its player, and the next one plays", async () => {
      const test = await listen();
      await test.play();
      const [, sink] = test.made;
      test.gate.reject(new VoiceError("device_lost", "The sound device plays nothing"));
      await until(() => isOver(sink), "the end");
      assert.deepEqual(test.logs, ["preview device_lost"]);
      assert.equal((await test.play(test.clips.sad)).playing, true);
    });

    it("is ended when it takes two seconds more than it is long", async (t) => {
      const test = await listen();
      const timers = t.mock.method(globalThis, "setTimeout");
      await test.play();
      const limits = timers.mock.calls.filter(({ arguments: [, ms] }) => ms === SILENCE_MS + 2000);
      assert.equal(limits.length, 1);
      const [, sink] = test.made;
      assert.equal(isOver(sink), false);
      limits[0].arguments[0]();
      await until(() => isOver(sink), "the limit");
      assert.deepEqual(sink.stops, [true]);
    });

    describe("or which built-in voice", () => {
      /** Half a second of a tone, as an engine gives it. */
      const piece = (tone) => ({ pcm: library.decodeWavForPreview(wav(tone, 0.5, 24_000)).pcm, rate: 24_000 });

      for (const [settings, named, voice] of [
        [{ engine: "silero" }, { sileroVoice: "xenia" }, { name: "xenia" }],
        [{ engine: "nano", speed: 1.5 }, { voice: "sergei" }, { name: "sergei", speed: 1.5 }],
      ])
        it(`says one Russian sentence with the engine ${settings.engine}`, async () => {
          const { engine } = settings;
          const said = [];
          const pieces = [piece(300), piece(400)];
          async function* synthesize(request) {
            said.push(request);
            yield* pieces;
          }
          const test = await listen({ settings, parts: { [engine]: { synthesize } } });
          assert.deepEqual(await test.preview({ action: "play", ...named }),
            { playing: true, ...named, durationMs: 1000 });
          const [, sink] = test.made;
          assert.equal(sink.rate, 24_000);
          test.gate.resolve();
          await until(() => isOver(sink), "the end");
          assert.ok(heardBy(sink).equals(Buffer.concat(pieces.map(({ pcm }) => pcm))));
          assert.deepEqual(said.map((request) => request.voice), [voice]);
          // No digit, Latin letter or sign that an engine would have to spell out.
          assert.match(said[0].text, /^[А-ЯЁ][а-яёА-ЯЁ ,!]+[.!]$/);
          assert.deepEqual(test.logs, []);
        });

      it("is heard as it was recorded when it is one of the package", async () => {
        const recording = wav(350, 1.5);
        const named = [];
        const recordingOf = (voice) => { named.push(voice); return recording; };
        const test = await listen({ settings: { engine: "qwen" }, parts: { qwen: { recordingOf } } });
        assert.deepEqual(await test.preview({ action: "play", qwenVoice: "sveta" }),
          { playing: true, qwenVoice: "sveta", durationMs: SILENCE_MS });
        const [, sink] = test.made;
        test.gate.resolve();
        await until(() => isOver(sink), "the end");
        assert.ok(heardBy(sink).equals(library.decodeWavForPreview(recording).pcm));
        assert.deepEqual(named, [{ name: "sveta" }]);
        // No model is loaded for it.
        assert.deepEqual(test.requests, []);
      });

      const missing = (name) => new VoiceError("runtime_missing",
        `${name} are not installed. Open Voice settings to prepare them. C:\\cache\\python.exe`);

      it("is heard from the package before its voice type is set up", async () => {
        const recording = wav(350, 1.5);
        const test = await listen({
          settings: { engine: "silero" },
          faults: { qwen: missing("Natural voices") },
          parts: { qwen: { recordingOf: () => recording } },
        });
        assert.deepEqual(await test.preview({ action: "play", qwenVoice: "dima-low" }),
          { playing: true, qwenVoice: "dima-low", durationMs: SILENCE_MS });
        const [, sink] = test.made;
        test.gate.resolve();
        await until(() => isOver(sink), "the end");
        assert.ok(heardBy(sink).equals(library.decodeWavForPreview(recording).pcm));
      });

      it("is said by the voice type in use only, and a refusal leaves what plays alone", async () => {
        for (const [settings, faults, refusals] of [
          [{ engine: "silero" }, {}, [
            [{ voice: "olga" }, "not_in_use", "Switch to this voice type to hear its voices."],
            [{ sileroVoice: "olga" }, "invalid_params"],
            [{ sileroVoice: "" }, "invalid_params"],
            [{ sileroVoice: 7 }, "invalid_params"],
            [{ sileroVoice: "ru_vika", voice: "olga" }, "invalid_params"],
            [{ engine: "silero" }, "invalid_params"],
            // The speaker of the library is no voice by itself.
            [{ qwenVoice: "custom" }, "invalid_params"],
          ]],
          [CUSTOM, {}, [[{ qwenVoice: "custom" }, "invalid_params"]]],
          [{ engine: "silero" }, { silero: missing("Russian voices"), nano: missing("Compact voices") }, [
            [{ sileroVoice: "ru_vika" }, "runtime_missing",
              "Russian voices are not installed. Open Voice settings to prepare them."],
            [{ voice: "olga" }, "runtime_missing",
              "Compact voices are not installed. Open Voice settings to prepare them."],
          ]],
        ]) {
          const test = await listen({ settings, faults });
          await test.play();
          const [, sink] = test.made;
          for (const [named, code, message] of refusals)
            await assert.rejects(test.preview({ action: "play", ...named }),
              message ? refused(code, message) : refusal(code), JSON.stringify(named));
          assert.deepEqual([sink.stops, sink.closes, test.made.length], [[], 0, 2]);
        }
      });

      it("says no more when it is stopped or withdrawn before it has spoken", async () => {
        for (const end of [
          (test) => test.preview({ action: "stop" }),
          (test) => test.play(),
          (test, id) => test.host.notify("$/cancel", { id }),
          (test) => test.change("engine", "nano"),
        ]) {
          const signals = [];
          async function* synthesize(_, { signal }) {
            signals.push(signal);
            const { promise, resolve } = Promise.withResolvers();
            signal.addEventListener("abort", resolve);
            await promise;
          }
          const test = await listen({ settings: { engine: "silero" }, parts: { silero: { synthesize } } });
          const started = test.host.request("command.invoke", {
            command: "clip-preview", args: { action: "play", sileroVoice: "ru_vika" },
          });
          const withdrawn = assert.rejects(started, refusal("cancelled"));
          await until(() => signals.length === 1, "the sentence");
          const before = test.made.length;
          await end(test, started.id);
          await withdrawn;
          assert.equal(signals[0].aborted, true);
          // Nothing was played of it: a player since then is that of another sound.
          assert.ok(test.made.slice(before).every(({ rate }) => rate !== 24_000));
          assert.deepEqual(test.logs, []);
        }
      });

      it("tells what its engine says, and the next one is heard", async () => {
        const faults = [new VoiceError("engine_hung", "The speech engine did not answer")];
        async function* synthesize() {
          if (faults.length) throw faults.pop();
          yield piece(300);
        }
        const test = await listen({ settings: { engine: "silero" }, parts: { silero: { synthesize } } });
        const play = () => test.preview({ action: "play", sileroVoice: "ru_vika" });
        await assert.rejects(play(), refused("engine_hung", "The speech engine did not answer"));
        assert.equal(test.made.length, 1);
        assert.equal((await play()).playing, true);
      });
    });

    it("leaves no error behind when the real player is closed under it", async (t) => {
      const errors = [];
      const note = (error) => errors.push(error);
      process.on("unhandledRejection", note);
      t.after(() => process.off("unhandledRejection", note));
      const { WaveSink } = await import("./audio-sink.mjs");
      const { Worker } = await import("./worker.mjs");
      // It answers the first write, and every later one when it is stopped.
      const program = `
        let rest = Buffer.alloc(0);
        const writes = [];
        const answer = (header) => process.stdout.write(JSON.stringify(header) + "\\n");
        process.stdin.on("data", (bytes) => {
          rest = Buffer.concat([rest, bytes]);
          for (;;) {
            const end = rest.indexOf(10);
            if (end < 0) return;
            const { id, op, bytes: size } = JSON.parse(rest.toString("utf8", 0, end));
            if (rest.length < end + 1 + size) return;
            rest = rest.subarray(end + 1 + size);
            if (op === "probe") answer({ id, player: true, python: process.execPath });
            if (op === "write" && writes.push(id) === 1) answer({ id });
            if (op === "stop") {
              for (const late of writes.slice(1)) answer({ id: late });
              answer({ id, ms: 0 });
            }
          }
        });`;
      const started = [];
      const startWorker = ({ name, command }) => {
        started.push(new Worker({ name, command, args: ["-e", program] }));
        return started.at(-1);
      };
      const createSink = (options) => new WaveSink({ ...options, command: process.execPath, startWorker });
      const test = await cast({ createSink, settings: {} });
      const { clips } = await test.addSpeaker("Мира", ["neutral", "sad"], "default");
      for (const clip of [clips.neutral, clips.sad])
        assert.equal((await test.run("clip-preview", { action: "play", clip })).playing, true);
      await test.run("clip-purge", { clip: clips.sad });
      await settled();
      // One looked at the device when Voice started, and each recording had one.
      assert.equal(started.length, 3);
      assert.ok(started.every(({ ended }) => ended));
      assert.deepEqual([errors, test.logs], [[], []]);
      await test.host.request("deactivate");
    });
  });

  describe("when its files have been prepared", () => {
    /** Voice with a setup that lets the test do what the real one does at its end. */
    async function prepared(options) {
      let publish;
      const setup = {
        location: (cacheDir, dataDir) => ({ cacheDir, dataDir }),
        createSetup(_manifest, _cacheDir, _dataDir, done) {
          publish = done;
          return { invoke: () => null, takePlayerCheck: () => false, close: async () => {} };
        },
      };
      const test = await cast({ setup, ...options });
      const ready = (choices) => publish({ ...readSettings(manifest, test.settings), ...choices }, false);
      return Object.assign(test, { ready });
    }

    it("is ready without a speaker, and the setting says who is missing", async () => {
      const PRESET = { engine: "qwen", qwenVoice: "masha-lively" };
      const test = await prepared({ settings: PRESET });
      await test.ready(CUSTOM);
      assert.equal(test.probes, 1);
      await assert.rejects(test.ask("qwenVoice", "custom"), refused("no_speaker", NOBODY));
      await test.addSpeaker("Мира", ["sad"], "default");
      await assert.rejects(test.ask("qwenVoice", "custom"), refused("absent-neutral", NO_NEUTRAL));
      await test.addSpeaker("Олег", ["neutral"], "default");
      await test.ready(CUSTOM);
      assert.equal(await test.ask("qwenVoice", "custom"), null);
    });

    it("is not ready without its files or the graphics memory", async () => {
      const missing = new VoiceError("runtime_missing", "Natural voices are not installed");
      const bare = await prepared({ settings: {}, faults: { qwen: missing } });
      await assert.rejects(bare.ready(CUSTOM), { code: "runtime_missing" });
      const low = new VoiceError("gpu_memory_low", "3.3 GB is free.");
      const full = await prepared({ settings: {}, probe: () => Promise.reject(low) });
      await assert.rejects(full.ready(CUSTOM), { code: "gpu_memory_low" });
    });
  });

  it("is no setting: its choice is never taken for one", async () => {
    const test = await cast({ settings: {} });
    const { speaker } = await test.addSpeaker("Мира", ["neutral"], null);
    await assert.rejects(test.ask("defaultSpeaker", speaker), refusal("invalid_params"));
    await test.host.notify("settings.changed", { key: "defaultSpeaker", value: speaker });
    assert.deepEqual(test.logs, ["settings.changed invalid_params"]);
    assert.deepEqual(Object.keys(readSettings(manifest, {})).sort(), [
      "engine", "qwenVoice", "sileroVoice", "speakMode", "speed", "voice",
    ]);
    assert.deepEqual((await test.run("speaker-list")).bindings, {});
    // It is the command behind the field that keeps it, and that takes it back.
    await test.run("speaker-bind", { speaker, to: "default" });
    assert.equal((await test.run("speaker-options")).selected, speaker);
    await test.run("speaker-bind", { speaker: "", to: "default" });
    assert.equal((await test.run("speaker-options")).selected, null);
  });

  describe("with the real engine of the natural voices", () => {
    /** The engine as index.mjs makes it, with a stand-in for its process. */
    async function real(t, { free = NEEDED_MIB, settings = CUSTOM } = {}) {
      const baseDir = mkdtempSync(join(root, "base-"));
      const receipt = { format: 2, pins: PINS, accepted: ACCEPTED, files: [] };
      writeFileSync(receiptOf(baseDir), JSON.stringify(receipt));
      const worker = starter(ECHO);
      const createEngine = ({ engine, log }) =>
        engine === "qwen"
          ? new QwenEngine({
              baseDir,
              dataDir: baseDir,
              verify: async () => {},
              required: [],
              startWorker: worker.startWorker,
              freeMemory: async () => free,
              log,
            })
          : { check() {}, close: async () => {} };
      const test = await cast({ createEngine, settings });
      t.after(() => test.host.request("deactivate"));
      /** What the process was told for each sentence that was played. */
      test.heard = () =>
        test.written.map(({ pcm }) => JSON.parse(pcm.toString()));
      return Object.assign(test, worker);
    }

    it("audit_v06_regression: status and settings refuse a pending load before a low-memory failure", async (t) => {
      const gpu = Promise.withResolvers();
      const settings = { engine: "qwen", qwenVoice: "masha-lively" };
      const test = await real(t, { settings, free: gpu.promise });
      await test.host.event("turn.started", { chat: "c1", turn: "t1" });
      const [line] = await test.run("voice-status");
      assert.match(line, /^Natural voices: Preparing the voice\./);
      await assert.rejects(test.ask("qwenVoice", "sveta"), refusal("loading"));
      await test.say("Раз.");
      gpu.resolve(0);
      await until(() => test.logs.includes("speech gpu_memory_low"), "failed load");
      await assert.rejects(test.ask("qwenVoice", "sveta"), refusal("gpu_memory_low"));
      assert.deepEqual(test.started, []);
    });

    it("reaches the process with the recording, and a purge ends that process", async (t) => {
      const test = await real(t);
      const gains = { neutral: "3", sad: -6 };
      const emotions = ["neutral", "sad"];
      const { clips } = await test.addSpeaker("Мира", emotions, "chat", gains);
      await test.say("Раз.", emotion("sad"));
      await until(() => test.written.length === 1, "the first sentence");
      assert.deepEqual(test.heard(), [
        {
          loaded: { op: "load", voice: "custom", id: 1, bytes: 0 },
          speak: {
            op: "speak",
            run: 1,
            text: "Раз.",
            voice: "custom",
            refAudio: test.pathOf(clips.sad),
            refText: "Мира: sad.",
            gainDb: -6,
            id: 2,
            bytes: 0,
          },
        },
      ]);
      assert.equal(test.started.length, 1);
      const [first] = test.started;
      assert.equal(first.ended, false);
      // The process holds what it made of each recording it has heard.
      await test.run("clip-purge", { clip: clips.sad });
      assert.equal(first.ended, true);
      assert.equal(test.started.length, 1);
      // The next sentence starts another one, which never saw that recording.
      await test.say("Два.", emotion("sad"), { turn: "t2", message: "m2" });
      await until(() => test.written.length === 2, "the next sentence");
      assert.equal(test.started.length, 2);
      const { loaded, speak } = test.heard()[1];
      assert.deepEqual(loaded, {
        op: "load",
        voice: "custom",
        id: 1,
        bytes: 0,
      });
      assert.deepEqual(
        [speak.refAudio, speak.refText, speak.gainDb, speak.id],
        [test.pathOf(clips.neutral), "Мира: neutral.", 3, 2],
      );
      assert.ok(test.logs.includes("emotion absent-emotion"));
    });

    it("shares that process with the voices of the package", async (t) => {
      const test = await real(t, { settings: { engine: "qwen" } });
      const { clips } = await test.addSpeaker("Мира", ["neutral"], "default");
      await test.say("Раз.");
      await until(() => test.written.length === 1, "the first sentence");
      assert.equal(await test.ask("qwenVoice", "custom"), null);
      await test.change("qwenVoice", "custom");
      await test.say("Два.", undefined, { turn: "t2", message: "m2" });
      await until(() => test.written.length === 2, "the second sentence");
      const [preset, custom] = test.heard();
      assert.deepEqual(preset.speak, {
        op: "speak",
        run: 1,
        text: "Раз.",
        voice: "masha-lively",
        id: 2,
        bytes: 0,
      });
      assert.deepEqual(
        [custom.speak.voice, custom.speak.refAudio, custom.speak.run],
        ["custom", test.pathOf(clips.neutral), 2],
      );
      // It was loaded once, for the voice that spoke first.
      assert.equal(test.started.length, 1);
      assert.deepEqual(custom.loaded, preset.loaded);
      assert.equal(custom.loaded.voice, "masha-lively");
    });

    it("stays silent when the recording changes after its segment has begun", async (t) => {
      const test = await real(t);
      const { clips } = await test.addSpeaker("Мира", ["neutral"]);
      const ids = { chat: "c1", turn: "t1", message: "m1", segment: 0 };
      // The library has found it intact here, before there is any text.
      await test.host.event("segment.open", { ...ids, replay: false });
      const path = test.pathOf(clips.neutral);
      const bytes = readFileSync(path);
      bytes[bytes.length - 1] ^= 1;
      writeFileSync(path, bytes);
      await test.host.event("text.delta", { ...ids, offset: 0, text: "Раз." });
      await test.host.event("segment.closed", ids);
      const changed =
        "The recording of the speaker was changed. Add it again, or choose another voice.";
      await until(
        () => test.host.states("c1").at(-1) === changed,
        "the status",
      );
      assert.ok(test.logs.includes("speech reference_altered"));
      // Nothing of it reached a process, and none was started for it.
      assert.deepEqual([test.written, test.started.length], [[], 0]);
      // The next message is refused by the library already.
      await test.say("Два.", undefined, { turn: "t2", message: "m2" });
      const damaged = "The recordings of the speaker are damaged";
      await until(
        () => test.host.states("c1").at(-1) === damaged,
        "the status",
      );
      assert.deepEqual([test.written, test.started.length], [[], 0]);
    });

    it("is refused by the settings for the installation, the library and the card", async (t) => {
      const settings = { engine: "qwen" };
      const test = await real(t, { settings });
      await assert.rejects(
        test.ask("qwenVoice", "custom"),
        refused("no_speaker", NOBODY),
      );
      await test.addSpeaker("Мира", ["neutral"], "default");
      assert.equal(await test.ask("qwenVoice", "custom"), null);
      const lines = await test.run("voice-status", undefined, undefined);
      // Between them the engine tells how it has read since the start.
      assert.deepEqual(
        [lines[0], ...lines.slice(-2)],
        [
          "Natural voices: Ready. 6.5 GB of graphics memory is free, 6.5 GB is needed.",
          "Russian voices: Ready.",
          "Compact: Ready.",
        ],
      );
      const full = await real(t, { settings, free: NEEDED_MIB - 1 });
      await full.addSpeaker("Мира", ["neutral"], "default");
      await assert.rejects(
        full.ask("qwenVoice", "custom"),
        refused("gpu_memory_low"),
      );
      // Nothing of it has started a process.
      assert.deepEqual([test.started.length, full.started.length], [0, 0]);
    });
  });
});

it("audit_v04_control: an eligible partial sentence reserves the floor", async () => {
  const { at, host, say, end, written } = await start();
  await host.event("segment.open", { ...at, replay: false });
  await host.event("text.delta", { ...at, offset: 0, text: "Начало" });
  const other = { chat: "c2", turn: "t2" };
  await say("Чужой.", other);
  assert.equal(host.states("c2").at(-1), "Another chat is being spoken");
  await host.event("segment.closed", at);
  await end();
  await until(() => host.states("c1").at(-1) === null, "first chat finished");
  await say("Поздно.", { ...other, segment: 1 });
  await end("completed", other);
  await settled();
  assert.deepEqual(written, ["Начало"]);
});

it("audit_v05_regression: drops a closed interim answer and reports the gap once", async () => {
  const test = await start({ settings: { speakMode: "answer" } });
  await test.say("Interim.");
  await test.host.event("feed.gap", test.at);
  await test.end();
  await settled();
  assert.deepEqual(test.written, []);
  assert.equal(test.logs.filter((s) => s.includes("feed_gap")).length, 1);
});

it("audit_v05_control: requires a distinct complete answer after a gap", async () => {
  const { at, host, say, end, written } = await start({ settings: { speakMode: "answer" } });
  await say("Old.");
  await host.event("feed.gap", at);
  await host.event("text.delta", { ...at, offset: 4, text: " suffix" });
  await host.event("segment.closed", at);
  const next = { ...at, segment: 1 };
  await host.event("segment.open", { ...next, replay: false });
  await host.event("text.delta", { ...next, offset: 1, text: "Суффикс." });
  await host.event("segment.closed", next);
  await end();
  await settled();
  assert.deepEqual(written, []);
  const fresh = { ...at, turn: "t2" };
  await say("Старый.", fresh);
  await host.event("feed.gap", fresh);
  await say("Новый.", { ...fresh, segment: 1 });
  await end("completed", fresh);
  await until(() => written.length, "new answer after gap");
  assert.deepEqual(written, ["Новый."]);
});

it("audit_v01_regression: retires Silero before switching playback to Qwen's Python", async () => {
  const closing = Promise.withResolvers();
  const seen = [];
  const drained = [];
  const written = [];
  const test = open({
    createEngine({ engine }) {
      return {
        python: join(tmpdir(), engine, "python.exe"),
        check() {},
        async *synthesize() { yield engine; },
        async close() { seen.push("closing"); await closing.promise; },
      };
    },
    createSink({ command }) {
      seen.push(command);
      return {
        async probe() { seen.push("probe"); },
        async write(engine) {
          assert.equal(command, join(tmpdir(), engine, "python.exe"));
          written.push(engine);
        },
        async drain() { drained.push(command); },
        async stop() { return 0; },
        async close() { seen.push("closed"); },
      };
    },
  });
  await test.host.request("activate", { dataDir: tmpdir() });
  const play = async (generation) => {
    test.host.serve["chat.readMessage"] = () => ({ text: "Раз." });
    await test.host.request("command.invoke", {
      command: "speak", chat: "c1", message: "m", generation, on: true,
    });
    await until(() => test.host.runs().includes("-" + generation), "drain and release");
  };
  await play(121);
  const before = test.host.calls.length;
  const change = test.host.request("settings.changed", { key: "engine", value: "qwen" });
  await until(() => seen.includes("closed"), "old player");
  assert.deepEqual(seen, [join(tmpdir(), "silero", "python.exe"), "probe", "closing", "closed"]);
  const speak = { command: "speak", chat: "c1", message: "m", generation: 123 };
  test.host.serve["chat.readMessage"] = () => ({ text: "Поздно." });
  const pending = test.host.request("command.invoke", { ...speak, on: true });
  const stopped = assert.rejects(pending, refusal("cancelled"));
  await test.host.request("command.invoke", { ...speak, on: false });
  closing.resolve();
  await change;
  await stopped;
  assert.ok(!test.host.calls.slice(before).some(([method]) => method === "chat.readMessage"));
  assert.equal(seen.at(-1), join(tmpdir(), "qwen", "python.exe"));
  await play(124);
  assert.deepEqual(written, ["silero", "qwen"]);
  assert.deepEqual(drained, ["silero", "qwen"].map((name) => join(tmpdir(), name, "python.exe")));
  await test.host.request("deactivate");
});

it("audit_v13_regression: walks whole recordings within the escaped RPC budget", () => {
  const clips = Array.from({ length: 60 }, (_, i) => ({
    sha256: createHash("sha256").update(String(i)).digest("hex"),
    transcript: "я".repeat(1999), emotion: "neutral", sampleRate: 24000,
  }));
  const speakers = { speakers: [{ id: "a", clips }, { id: "b", clips: [] }] };
  const list = (args) => casting.LIBRARY_COMMANDS["speaker-list"]({ speakers }, args);
  const all = [];
  let afterClip;
  let pages = 0;
  do {
    const page = list({ speaker: "a", ...(afterClip && { afterClip }) });
    assert.ok(++pages <= clips.length);
    assert.ok(Buffer.byteLength(JSON.stringify(page)) <= 240 * 1024);
    const wire = JSON.stringify({ jsonrpc: "2.0", id: 8, result: page }) + "\n";
    assert.ok(Buffer.byteLength(wire) < 256 * 1024);
    all.push(...page.speaker.clips);
    afterClip = page.next;
    assert.equal(Boolean(afterClip), page.more);
    if (page.more) assert.equal(afterClip, all.at(-1).sha256);
  } while (afterClip);
  assert.ok(pages > 1);
  assert.deepEqual(all, clips);
});

it("audit_v13_control: keeps a small page whole and rejects foreign cursors", () => {
  const clips = [{ sha256: "a".repeat(64), transcript: "Раз." }];
  const speakers = { speakers: [{ id: "a", clips }, { id: "b", clips: [] }] };
  const list = (args) => casting.LIBRARY_COMMANDS["speaker-list"]({ speakers }, args);
  assert.deepEqual(list({ speaker: "a" }), { speaker: speakers.speakers[0], more: false, next: null });
  assert.throws(() => list({ speaker: "b", afterClip: clips[0].sha256 }), { code: "invalid_params" });
  assert.throws(() => list({ afterClip: clips[0].sha256 }), { code: "invalid_params" });
  assert.ok(!JSON.stringify(list({})).includes("transcript"));
});

it("audit_v14_regression: returns a terminal skip without a busy pill or replay", async () => {
  const test = await start({ settings: { speakMode: "answer" }, hold: true });
  await test.say("Раз.");
  await test.end();
  await until(() => test.drains.length, "first drain");
  const other = { chat: "c2", turn: "t2" };
  await test.say("Пропуск.", other);
  const result = await test.host.request("chat.event", { ...other, kind: "turn.ended", outcome: "completed" });
  assert.deepEqual(result, { skipped: "Another chat is being spoken" });
  assert.ok(!test.host.states("c2").includes("Another chat is being spoken"));
  test.drains.shift()();
  await settled();
  assert.deepEqual(test.written, ["Раз."]);
});

it("audit_v14_control: keeps the owner speaking and admits the next turn", async () => {
  const test = await start({ settings: { speakMode: "answer" }, hold: true });
  const other = { chat: "c2", turn: "t2" };
  await test.say("Раз.");
  await test.end();
  await until(() => test.drains.length, "first drain");
  await test.say("Пропуск.", other);
  await test.end("completed", other);
  assert.equal(test.host.states("c1").at(-1), "Speaking");
  test.drains.shift()();
  await until(() => test.host.states("c1").at(-1) === null, "floor released");
  await test.say("Два.", { ...other, turn: "t3" });
  await test.end("completed", { ...other, turn: "t3" });
  await until(() => test.written.length === 2, "new answer");
  assert.deepEqual(test.written, ["Раз.", "Два."]);
});

// runBackend keeps its state private. Observe the real turn as it enters the
// map and keep the reference even after deletion, so removal cannot hide a leak.
async function trackedAnswer(t) {
  const test = await start({ settings: { speakMode: "answer" } });
  const { host, at } = test;
  const insert = t.mock.method(Map.prototype, "set");
  try {
    await host.event("segment.open", { ...at, replay: false });
    const key = JSON.stringify([at.chat, at.turn]);
    const call = insert.mock.calls.find(({ arguments: [id, value] }) =>
      id === key && value?.segments instanceof Map);
    assert.ok(call, "the backend registered the turn");
    return { ...test, turn: call.arguments[1], turns: call.this };
  } finally {
    insert.mock.restore();
  }
}

function retainedAnswerBytes(turn) {
  // Include the old storage location on every segment. entry.bytes is only
  // the next offset and remains nonzero after the payload is released.
  let bytes = 0;
  for (const owner of [turn.answer, ...turn.segments.values()]) {
    for (const part of owner?.parts ?? []) bytes += part.byteLength;
  }
  return bytes;
}

it("audit_v18_regression: retains only the latest answer across tool calls", async (t) => {
  const { host, at, turn, turns, end, written } = await trackedAnswer(t);
  const chunk = "я".repeat(4096);
  const size = Buffer.byteLength(chunk);
  let peak = 0;
  for (let segment = 0; segment < 50; segment++) {
    const ids = { ...at, segment };
    if (segment) await host.event("segment.open", { ...ids, replay: false });
    assert.equal(retainedAnswerBytes(turn), 0, "replacement " + segment);
    for (const offset of [0, size]) {
      await host.event("text.delta", { ...ids, offset, text: chunk });
      const retained = retainedAnswerBytes(turn);
      assert.equal(retained, offset + size);
      peak = Math.max(peak, retained);
    }
    await host.event("segment.closed", ids);
    assert.equal(retainedAnswerBytes(turn), 2 * size);
  }
  assert.equal(peak, 2 * size);
  assert.equal(turn.segments.size, 50);
  await host.event("feed.gap", at);
  assert.equal(turn.answer, null);
  assert.equal(retainedAnswerBytes(turn), 0);
  await host.event("text.delta", { ...at, offset: 2 * size, text: "old" });
  assert.equal(retainedAnswerBytes(turn), 0);
  const final = { ...at, segment: 50 };
  await host.event("segment.open", { ...final, replay: false });
  await host.event("text.delta", { ...final, offset: 0, text: "Новый ответ." });
  await host.event("segment.closed", final);
  assert.equal(retainedAnswerBytes(turn), Buffer.byteLength("Новый ответ."));
  await end();
  assert.equal(turn.answer, null);
  assert.equal(retainedAnswerBytes(turn), 0);
  assert.equal(turns.size, 0);
  await until(() => written.length, "replacement");
  assert.deepEqual(written, ["Новый ответ."]);

  for (const stop of [true, false]) {
    const next = { ...at, turn: stop ? "stop" : "teardown" };
    await host.event("segment.open", { ...next, replay: false });
    const [pending] = turns.values();
    await host.event("text.delta", { ...next, offset: 0, text: chunk });
    assert.equal(retainedAnswerBytes(pending), size);
    if (stop) {
      await host.event("turn.stopping", next);
      assert.equal(retainedAnswerBytes(pending), 0);
      await host.event("text.delta", { ...next, offset: size, text: chunk });
      assert.equal(retainedAnswerBytes(pending), 0);
      await end("cancelled", next);
    } else {
      await host.request("deactivate");
    }
    assert.equal(pending.answer, null);
    assert.equal(retainedAnswerBytes(pending), 0);
  }
  t.diagnostic(`50 segments, peak ${peak} bytes, released on replacement, gap, end, Stop and teardown`);
});

it("audit_v18_control: late and duplicate deltas cannot grow or change the answer", async (t) => {
  const { host, at, turn, end, written } = await trackedAnswer(t);
  await host.event("text.delta", { ...at, offset: 0, text: "old" });
  const current = { ...at, segment: 1 };
  await host.event("segment.open", { ...current, replay: false });
  assert.equal(retainedAnswerBytes(turn), 0);
  const text = "Ответ.";
  await host.event("text.delta", { ...current, offset: 0, text });
  const size = Buffer.byteLength(text);
  assert.equal(retainedAnswerBytes(turn), size);
  // The old entry is still open and the late offset is valid for that entry.
  await host.event("text.delta", { ...at, offset: 3, text: " suffix" });
  assert.equal(retainedAnswerBytes(turn), size);
  await host.event("text.delta", { ...current, offset: 0, text: "Повод." });
  assert.equal(retainedAnswerBytes(turn), size);
  await host.event("segment.closed", current);
  await end();
  assert.equal(retainedAnswerBytes(turn), 0);
  await until(() => written.length, "current answer");
  assert.deepEqual(written, [text]);
});

it("audit_v17_regression: checks each reachable speaker once and stops at the first intact one", () => {
  const reads = [];
  const speakers = {
    bindings: { ...Object.fromEntries(Array.from({ length: 100 }, (_, i) => ["chat:" + i, "a"])), "chat:b": "b", "chat:c": "c" },
    speakerOf: (key) => ({ clips: [{ emotion: "neutral", id: speakers.bindings[key] }] }),
    isIntact(clip) { reads.push(clip.id); return clip.id === "b"; },
  };
  casting.checkSpeakers(casting.resolveClip, speakers);
  assert.deepEqual(reads, ["a", "b"]);
});
