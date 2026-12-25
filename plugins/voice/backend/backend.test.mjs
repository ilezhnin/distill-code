// The backend in this process, with an engine and a device the test steers.
// Every reply here is invented.
//
// Run: node --test backend.test.mjs

import assert from "node:assert/strict";
import {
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
import { VoiceError } from "./errors.mjs";
import * as library from "./library.mjs";
import { TestHost, until } from "./testing/host.mjs";
import { NanoEngine } from "./tts-nano-adapter.mjs";

const manifest = JSON.parse(
  readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
);
const refusal = (code) => (error) => error.data.code === code;
/** Long enough for everything that needs no answer from the test. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

/** A device that plays until the test lets it go on, or that needs no time. */
function open({ hold = false, engine: engineParts = {}, ...parts } = {}) {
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
      version: "0.1.0",
      hostApi: "^1.0",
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
    const settings = { voice: "sergei", speed: 1.5 };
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
    assert.deepEqual(test.voices, [{ name: "olga", speed: 1 }]);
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
      await until(() => test.written.length === 1, "the first sentence");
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
    const test = await start({ settings: { voice: "sergei" } });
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
  const speak = { command: "speak", chat: "c1", message: "m9" };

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
      ["chat.readMessage", { chat: "c1", message: "m9" }],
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

  it("fades out at Stop speaking, and lets the turn go on", async () => {
    const test = await start({ hold: true });
    await test.say("Раз. Два.");
    await until(() => test.written.length === 1, "the first sentence");
    await test.host.request("command.invoke", { command: "stop", chat: "c1" });
    assert.deepEqual(test.stops, [true]);
    await test.say("Три.", { message: "m2" });
    await until(() => test.written.length === 2, "the next message");
    assert.deepEqual(test.written, ["Раз.", "Три."]);
  });

  for (const [name, stop] of [
    [
      "Stop speaking",
      (host) => host.request("command.invoke", { command: "stop" }),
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
  });

  it("says why it does not speak", async () => {
    const test = await start();
    const { host } = test;
    const invoke = (params) => host.request("command.invoke", params);
    await assert.rejects(
      invoke({ command: "sing" }),
      refusal("invalid_params"),
    );
    await assert.rejects(
      invoke({ command: "speak", chat: "c1" }),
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
    const speak = { command: "speak", chat: "c1", message: "m" };
    await assert.rejects(
      test.host.request("command.invoke", speak),
      refusal("model_missing"),
    );
    const at = { chat: "c1", turn: "t", message: "m", segment: 0 };
    await test.host.event("segment.open", { ...at, replay: false });
    // Two sentences fail for one reason, which is told once.
    await test.host.event("text.delta", {
      ...at,
      offset: 0,
      text: "Раз. Два. ",
    });
    await test.host.event("segment.closed", at);
    await until(() => test.logs.length === 2, "both failures");
    await settled();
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
      "The speech runtime is not installed",
    ]);
    const command = { command: "speak", chat: "c1", message: "m" };
    await assert.rejects(host.request("command.invoke", command), (error) => {
      assert.equal(error.message, "The speech runtime is not installed");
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
    settings: { voice: "sergei", speed: 1.5 },
  });

  it("comes from schema 1 and keeps its settings", async () => {
    const { host, voices } = open(schema2);
    const dataDir = folder(old);
    await host.request("initialize", { dataDir });
    assert.deepEqual(await host.request("migrate", { from: 1, to: 2 }), {
      dataSchema: 2,
    });
    assert.deepEqual(JSON.parse(stateOf(dataDir)).settings, {
      voice: "sergei",
      speed: 1.5,
    });
    await host.request("activate");
    host.serve["chat.readMessage"] = () => ({ text: "Привет." });
    await host.request("command.invoke", {
      command: "speak",
      chat: "c1",
      message: "m1",
    });
    await until(() => voices.length === 1, "the sentence");
    assert.deepEqual(voices, [{ name: "sergei", speed: 1.5 }]);
  });

  it("gives way to the settings the host names", async () => {
    const { host, voices } = open(schema2);
    const dataDir = folder(old);
    await host.request("migrate", { from: 1, to: 2, dataDir });
    await host.request("activate", { dataDir, settings: { voice: "tatiana" } });
    host.serve["chat.readMessage"] = () => ({ text: "Привет." });
    await host.request("command.invoke", {
      command: "speak",
      chat: "c1",
      message: "m1",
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
