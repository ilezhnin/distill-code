// The engine and the device around a stand-in process. With the real ones:
//
//   Set FLOCK_VOICE_ENGINE_DIR and FLOCK_VOICE_DATA_DIR before running this test.
//
// The real device then plays silence.

import assert from "node:assert/strict";
import { cpSync, linkSync, mkdirSync, mkdtempSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, describe, it } from "node:test";

import { WaveSink } from "./audio-sink.mjs";
import { SpeechQueue } from "./speech.mjs";
import { until } from "./testing/host.mjs";
import { MODEL, NanoEngine, pythonOf } from "./tts-nano-adapter.mjs";
import { Worker, receiptPath, runtimeSnapshot } from "./worker.mjs";

const root = mkdtempSync(join(tmpdir(), "voice-adapters-"));
after(() => rmSync(root, { recursive: true }));

/** Reads requests like the Python workers do. `behave` is its source text. */
const standIn = (behave) => `
  const answer = (header, payload = Buffer.alloc(0)) => {
    process.stdout.write(JSON.stringify({ ...header, bytes: payload.length }) + "\\n");
    process.stdout.write(payload);
  };
  const behave = ${behave};
  let rest = Buffer.alloc(0);
  process.stdin.on("data", (bytes) => {
    rest = Buffer.concat([rest, bytes]);
    for (;;) {
      const end = rest.indexOf(10);
      if (end < 0) return;
      const request = JSON.parse(rest.toString("utf8", 0, end));
      if (rest.length < end + 1 + request.bytes) return;
      const payload = rest.subarray(end + 1, end + 1 + request.bytes);
      rest = rest.subarray(end + 1 + request.bytes);
      behave(request, payload, answer);
    }
  });`;

/** Starts stand-ins and keeps them, so that a test can see them end. */
function starter(behave) {
  const started = [];
  return {
    started,
    startWorker: ({ name }) => {
      const worker = new Worker({
        name,
        command: process.execPath,
        args: ["-e", standIn(behave)],
      });
      started.push(worker);
      return worker;
    },
  };
}

function installed(name) {
  const baseDir = join(root, name);
  const model = join(baseDir, "models", "kitten-tts-2-nano");
  for (const path of [
    pythonOf(baseDir),
    ...Object.keys(MODEL.files).map((file) => join(model, file)),
  ]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "not the real one");
  }
  return { baseDir, model };
}

/** Closes it when the test ends, also by a failure. A process left open would
 * keep the test runner waiting. */
function closing(t, part) {
  t.after(() => part.close());
  return part;
}

const voice = { name: "olga", speed: 1 };
async function speak(engine, text, signal = new AbortController().signal) {
  const chunks = [];
  for await (const chunk of engine.synthesize({ text, voice }, { signal }))
    chunks.push(chunk);
  return chunks;
}

describe("the engine", () => {
  const ECHO = `({ op, id, text, voice, speed }, _payload, answer) =>
    answer({ id, rate: 24000 }, Buffer.from(op === "load" ? "" : [text, voice, speed].join("|")))`;

  it("names the part that is absent", async (t) => {
    const { baseDir, model } = installed("absent");
    rmSync(join(model, "vocab.json"));
    const engine = closing(t, new NanoEngine({ baseDir }));
    assert.throws(() => engine.check(), {
      code: "model_missing",
      message: /vocab\.json/,
    });
    await assert.rejects(speak(engine, "Раз."), { code: "model_missing" });
    rmSync(join(baseDir, "runtime-v2"), { recursive: true });
    assert.throws(() => engine.check(), { code: "runtime_missing" });
  });

  it("keeps one process for all sentences and ends it", async (t) => {
    const { started, startWorker } = starter(ECHO);
    const { baseDir } = installed("echo");
    const engine = closing(t, new NanoEngine({ baseDir, verify: async () => {}, startWorker }));
    for (const text of ["Раз.", "Два."]) {
      const [{ pcm, rate }] = await speak(engine, text);
      assert.equal(pcm.toString(), `${text}|olga|1`);
      assert.equal(rate, 24000);
    }
    assert.equal(started.length, 1);
    await engine.close();
    assert.ok(started[0].ended);
  });

  it("drops the sound of an aborted sentence, not that of the next", async (t) => {
    const { startWorker } =
      starter(`({ op, id, text = "" }, _payload, answer) =>
      setTimeout(() => answer({ id, rate: 1 }, Buffer.from(text)), op === "load" ? 0 : 50)`);
    const { baseDir } = installed("abort");
    const engine = closing(t, new NanoEngine({ baseDir, verify: async () => {}, startWorker }));
    await speak(engine, "Раз.");
    const controller = new AbortController();
    const dropped = speak(engine, "Два.", controller.signal);
    setTimeout(() => controller.abort(), 10);
    assert.deepEqual(await dropped, []);
    const [{ pcm }] = await speak(engine, "Три.");
    assert.equal(pcm.toString(), "Три.");
    await engine.close();
  });

  it("fails when the model is refused, and tries again later", async (t) => {
    const { started, startWorker } = starter(`({ id }, _payload, answer) =>
      answer({ id, error: "model_altered", message: "Not the published file" })`);
    const { baseDir } = installed("altered");
    const engine = closing(t, new NanoEngine({ baseDir, verify: async () => {}, startWorker }));
    for (const count of [1, 2]) {
      await assert.rejects(speak(engine, "Раз."), { code: "model_altered" });
      assert.equal(started.length, count);
    }
    await engine.close();
    await Promise.all(started.map(({ exited }) => exited));
  });

  it("fails when the process dies or hangs, and starts another", async (t) => {
    const { baseDir } = installed("dies");
    const dies = starter(`({ op, id }, _payload, answer) =>
      op === "load" ? answer({ id }) : process.exit(3)`);
    const engine = closing(
      t,
      new NanoEngine({ baseDir, verify: async () => {}, startWorker: dies.startWorker }),
    );
    for (const count of [1, 2]) {
      await assert.rejects(speak(engine, "Раз."), {
        code: "worker_ended",
        message: /exit code 3/,
      });
      assert.equal(dies.started.length, count);
    }
    const hangs = starter("() => {}");
    const hung = closing(
      t,
      new NanoEngine({
        baseDir,
        verify: async () => {},
        startWorker: hangs.startWorker,
        patience: 100,
      }),
    );
    await assert.rejects(speak(hung, "Раз."), { code: "engine_hung" });
    await hangs.started[0].exited;
  });
});

describe("the device", () => {
  const PLAYER = `({ op, id }, payload, answer) => {
    if (op === "probe") return answer({ id, player: true, python: ${JSON.stringify(root)} });
    globalThis.heard = (globalThis.heard ?? 0) + payload.length;
    if (op === "stop") answer({ id, ms: heard });
    else if (op === "write") answer({ id });
  }`;
  const chunk = { pcm: Buffer.alloc(10), rate: 24000 };

  it("stops while a drain is open, and says how much was heard", async (t) => {
    const { started, startWorker } = starter(PLAYER);
    const sink = closing(t, new WaveSink({ command: root, startWorker }));
    assert.equal(await sink.stop({ fade: false }), 0);
    assert.equal(started.length, 0);
    await sink.write(chunk);
    sink.drain().catch(() => {}); // The stand-in never answers it.
    assert.equal(await sink.stop({ fade: true }), 10);
    await sink.close();
    assert.ok(started[0].ended);
  });

  it("ends a player that does not stop, and starts another", async (t) => {
    const { started, startWorker } =
      starter(`({ op, id }, _payload, answer) => {
      if (op === "probe") return answer({ id, player: true, python: ${JSON.stringify(root)} });
      if (op === "write") answer({ id });
    }`);
    const sink = closing(
      t,
      new WaveSink({ command: root, startWorker, patience: 50 }),
    );
    await sink.write(chunk);
    await assert.rejects(sink.stop({ fade: false }), { code: "player_hung" });
    assert.ok(started[0].ended);
    await sink.write(chunk);
    assert.equal(started.length, 2);
    await sink.close();
  });

  it("tells that the player died", async (t) => {
    const { startWorker } = starter("() => process.exit(1)");
    const sink = closing(t, new WaveSink({ command: root, startWorker }));
    await assert.rejects(sink.write(chunk), { code: "worker_ended" });
    assert.equal(await sink.stop({ fade: false }), 0);
  });
});

const REAL = process.env.FLOCK_VOICE_ENGINE_DIR;
const dataDir = process.env.FLOCK_VOICE_DATA_DIR;
describe("the real parts", {
  skip: !REAL && "FLOCK_VOICE_ENGINE_DIR is not set",
}, () => {
  it("synthesizes Russian speech with the installed model", async (t) => {
    const engine = closing(t, new NanoEngine({ baseDir: REAL, dataDir }));
    engine.check();
    const [{ pcm, rate }] = await speak(engine, "Рыжий кот нашёл фонарь.");
    assert.equal(rate, 24000);
    const seconds = pcm.length / 2 / rate;
    assert.ok(seconds > 0.8 && seconds < 5, `${seconds} s`);
    let peak = 0;
    for (let at = 0; at < pcm.length; at += 2)
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(at)));
    assert.ok(peak > 3000, `peak ${peak}`);
    await engine.close();
  });

  it("refuses a model with one changed byte", async (t) => {
    const baseDir = join(root, "real-altered");
    const { model } = installed("real-altered");
    cpSync(join(REAL, "models"), join(baseDir, "models"), { recursive: true });
    writeFileSync(join(model, "vocab.json"), Buffer.alloc(1313));
    const engine = closing(
      t,
      new NanoEngine({
        baseDir,
        verify: new NanoEngine({ baseDir: REAL, dataDir }).verify,
        startWorker: ({ command: _, ...options }) =>
          new Worker({ ...options, command: pythonOf(REAL) }),
      }),
    );
    await assert.rejects(speak(engine, "Раз."), {
      code: "model_altered",
      message: /vocab\.json/,
    });
    await engine.close();
  });

  it("goes from text to the device, and falls silent on a stop", async (t) => {
    const engine = closing(t, new NanoEngine({ baseDir: REAL, dataDir }));
    const sink = closing(t, new WaveSink({ command: engine.python, verify: engine.verify }));
    const changes = [];
    const queue = new SpeechQueue({
      engine,
      // The same sound at volume zero.
      sink: {
        write: ({ pcm, rate }) =>
          sink.write({ pcm: Buffer.alloc(pcm.length), rate }),
        drain: () => sink.drain(),
        stop: (options) => sink.stop(options),
      },
      onChange: (change) => changes.push(change),
    });
    const reached = (index, state) =>
      until(
        () => changes.some((c) => c.index === index && c.state === state),
        `${state} of sentence ${index}`,
        20_000,
      );
    queue.switchChat("c1");
    const reply = queue.openReply({ chat: "c1", message: "m1" });
    const start = performance.now();
    for (const [index, text] of ["Да.", "Рыжий кот нашёл фонарь."].entries())
      reply.say({ index, text, voice });
    await reached(0, "playing");
    t.diagnostic(`first sound: ${Math.round(performance.now() - start)} ms`);
    await reached(0, "spoken");
    await reached(1, "playing");
    await new Promise((resolve) => setTimeout(resolve, 400));
    await queue.stop();
    await reached(1, "interrupted");
    const { position, error } = changes.at(-1);
    assert.equal(error, undefined);
    assert.ok(position > 100 && position < 700, `${position} ms`);
    await Promise.all([engine.close(), sink.close()]);
  });

  it("plays to the end, and stops at once in between", async (t) => {
    const sink = closing(t, new WaveSink({ command: pythonOf(REAL), verify: new NanoEngine({ baseDir: REAL, dataDir }).verify }));
    const silence = (seconds) => ({
      pcm: Buffer.alloc(seconds * 48000),
      rate: 24000,
    });
    const timed = async (work) => {
      const start = performance.now();
      const result = await work;
      return { result, ms: performance.now() - start };
    };
    await sink.write(silence(0.1)); // Starts the player.
    await sink.drain();
    const whole = await timed(sink.write(silence(1)).then(() => sink.drain()));
    assert.ok(whole.ms > 900 && whole.ms < 2500, `played ${whole.ms} ms`);
    for (const fade of [false, true]) {
      sink.write(silence(10)).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 700));
      const stop = await timed(sink.stop({ fade }));
      t.diagnostic(`stop with fade ${fade}: ${Math.round(stop.ms)} ms`);
      // The fade itself takes 40 ms. Sound that was not cut off takes 160.
      assert.ok(stop.ms < 140, `stopped after ${stop.ms} ms`);
      assert.ok(stop.result > 200 && stop.result < 1000, `${stop.result} ms`);
    }
    await sink.close();
  });
});

async function checkRuntimes(check) {
  for (const [name, type] of [["nano", "NanoEngine"], ["silero", "SileroEngine"], ["qwen", "QwenEngine"]]) {
    const adapter = await import("./tts-" + name + "-adapter.mjs");
    const { runtimeOptions, [type]: Engine } = adapter;
    const dataDir = mkdtempSync(join(root, "proof-"));
    const baseDir = mkdtempSync(join(root, "cache-"));
    const home = mkdtempSync(join(root, "bootstrap-"));
    const options = runtimeOptions(baseDir, dataDir);
    if (name === "nano") installed(basename(baseDir));
    if (name === "silero") {
      const path = adapter.modelPathOf(baseDir, adapter.MODELS.open);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, "test");
    }
    const voice = { name: { nano: "olga", silero: "ru_ekaterina", qwen: "sveta" }[name] };
    const folder = dirname(dirname(options.python));
    mkdirSync(dirname(options.python), { recursive: true });
    for (const model of options.models ?? []) mkdirSync(model.folder, { recursive: true });
    writeFileSync(join(folder, "pyvenv.cfg"), "home = " + home + "\ninclude-system-site-packages = false\n");
    const files = [options.python, join(folder, "voice.py"), join(folder, "voice.pyd"),
      join(home, "python.exe"), join(home, "python312.dll")];
    for (const file of files) writeFileSync(file, "abc");
    const receipt = receiptPath(dataDir, name);
    const snapshot = await runtimeSnapshot(options);
    writeFileSync(receipt, JSON.stringify(snapshot));
    let started = 0;
    const startWorker = () => { started++; throw new Error("Unexpected launch"); };
    const engine = new Engine({ baseDir, dataDir, startWorker, required: [], freeMemory: async () => 9999 });
    const sink = new WaveSink({ command: engine.python, verify: engine.verify, startWorker });
    try {
      await engine.verify();
      await check({ engine, sink, files, voice, baseDir, folder, receipt, snapshot, options });
      assert.equal(started, 0, name);
    } finally {
      await engine.close();
      await sink.close();
    }
  }
}

it("audit_f_06_regression: refuses changed modules and binaries before any engine or player launch", async () => {
  await checkRuntimes(async ({ engine, sink, files, voice }) => {
    for (const file of files) {
      const { atime, mtime } = statSync(file);
      writeFileSync(file, "def");
      utimesSync(file, atime, mtime);
      await assert.rejects(engine.verify(), { code: "runtime_damaged" });
      await assert.rejects(sink.probe(), { code: "runtime_damaged" });
      const stream = engine.synthesize({ text: "Раз.", voice }, { signal: new AbortController().signal });
      await assert.rejects(stream.next(), { code: "runtime_damaged" });
      writeFileSync(file, "abc");
    }
  });
});

it("audit_f_06_control: accepts intact trees and unrelated data but rejects invalid receipts and links", async () => {
  await checkRuntimes(async ({ engine, baseDir, folder, receipt, snapshot, options }) => {
    for (const change of [{ format: 1 }, { pins: "old" }, { files: [] },
      { files: [...snapshot.files, snapshot.files[0]] }, { files: [["../x", 1, "0".repeat(64)]] }]) {
      writeFileSync(receipt, JSON.stringify({ ...snapshot, ...change }));
      await assert.rejects(engine.verify(), { code: "runtime_damaged" });
    }
    writeFileSync(receipt, JSON.stringify(snapshot));
    writeFileSync(join(baseDir, "other"), "unrelated");
    await engine.verify();
    const link = join(baseDir, "duplicate");
    linkSync(options.python, link);
    await assert.rejects(engine.verify(), { code: "runtime_damaged" });
    unlinkSync(link);
    writeFileSync(join(folder, "extra.dll"), "extra");
    await assert.rejects(engine.verify(), { code: "runtime_damaged" });
  });
});

it("probes the selected player without a write and closes it", async () => {
  const seen = [];
  const command = join(root, "silero-runtime", "Scripts", "python.exe");
  const sink = new WaveSink({
    command,
    startWorker(options) {
      assert.equal(options.command, command);
      assert.deepEqual(options.args.slice(0, 3), ["-I", "-B", "-S"]);
      return {
        async request({ op }) {
          seen.push(op);
          return { header: { player: true, python: command } };
        },
        async close() { seen.push("close"); },
      };
    },
  });
  await sink.probe();
  assert.deepEqual(seen, ["probe", "close"]);
});

it("audit_v01_control: refuses a handshake from another interpreter before the first PCM write", async () => {
  const seen = [];
  const sink = new WaveSink({
    command: join(root, "qwen-runtime-v2", "Scripts", "python.exe"),
    startWorker: () => ({
      async request({ op }) {
        seen.push(op);
        return { header: { player: true, python: pythonOf(root) } };
      },
      async close() { seen.push("close"); },
    }),
  });
  await assert.rejects(sink.write({ rate: 24000, pcm: Buffer.alloc(80) }), { code: "player_unavailable" });
  assert.deepEqual(seen, ["probe", "close"]);
});
