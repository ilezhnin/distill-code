// The engine of the natural voices with a stand-in process and small stand-in
// files: no graphics card, no model and no Python.
//
// Run: node --test tts-qwen-adapter.test.mjs
// With FLOCK_VOICE_ENGINE_DIR=<cache folder> the installed model speaks as well.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { LIBRARY_COMMANDS, resolveClip, resolveSpeech } from "./casting.mjs";
import { SpeakerLibrary } from "./library.mjs";
import { SpeechQueue } from "./speech.mjs";
import { ECHO, starter } from "./testing/stand-in.mjs";
import { wav } from "./testing/wav.mjs";
import {
  ACCEPTED,
  CUSTOM_VOICE,
  entriesOf,
  lowMemory,
  MODELS,
  modelDirOf,
  NEEDED_MIB,
  PINS,
  PRESETS,
  pythonOf,
  QwenEngine,
  REQUIRED_FILES,
  readPreset,
  receiptOf,
} from "./tts-qwen-adapter.mjs";

const root = mkdtempSync(join(tmpdir(), "voice-qwen-"));
after(() => rmSync(root, { recursive: true }));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Speaks each text in three chunks and tells what it lost at the end. */
const TALK = `(() => {
  let open = null;
  const report = { frames: 3, ended: "eos", tailDb: -60, heldBack: 1, words: 2, unmatched: 1, stressFailed: 0 };
  return ({ id, op, run, text, voice }, answer) => {
    if (op === "stop") open = null;
    if (op === "load" || op === "stop") return answer({ id });
    if (op === "speak") open = { run, left: 3, said: text + "|" + voice };
    if (open?.run !== run) return answer({ id });
    if (open.left === 0) return answer({ id, ...report });
    open.left -= 1;
    answer({ id, rate: 24000 }, Buffer.from(open.said + "|" + open.left));
  };
})()`;

/** The required files with a few bytes each. */
const SMALL = REQUIRED_FILES.map(({ path, bytes }, i) =>
  bytes === undefined ? { path } : { path, bytes: 10 + i },
);

/** A folder as the installer leaves it. */
function installed({ required = SMALL } = {}) {
  const baseDir = mkdtempSync(join(root, "base-"));
  const files = required.map(({ path, bytes = 5 }) => {
    const full = join(baseDir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, "x".repeat(bytes));
    return [path, bytes, sha256(readFileSync(full))];
  });
  const test = { baseDir, files };
  test.write = (change = {}) => {
    const receipt = { format: 2, pins: PINS, accepted: ACCEPTED, files };
    const text = JSON.stringify({ ...receipt, ...change });
    writeFileSync(receiptOf(baseDir), text);
  };
  test.write();
  return test;
}

const ready = installed();
/** An engine that finds everything, unless `options` say otherwise. */
function open(t, behave = TALK, options = {}) {
  const worker = starter(behave);
  const sums = { words: 0, unmatched: 0, stressFailed: 0, heldBack: 0 };
  const logs = [];
  const engine = new QwenEngine({
    baseDir: ready.baseDir,
    dataDir: options.baseDir ?? ready.baseDir,
    verify: async () => {},
    required: SMALL,
    startWorker: worker.startWorker,
    freeMemory: async () => NEEDED_MIB,
    sums,
    log: (code) => logs.push(code),
    ...options,
  });
  t.after(() => engine.close());
  return { ...worker, engine, sums, logs };
}

async function speak(engine, text, { name = "masha-lively", signal } = {}) {
  const chunks = [];
  const request = { text, voice: { name } };
  const options = { signal: signal ?? new AbortController().signal };
  for await (const { pcm, rate } of engine.synthesize(request, options)) {
    assert.equal(rate, 24_000);
    chunks.push(pcm.toString());
  }
  return chunks;
}
const whole = (text, name = "masha-lively") =>
  [2, 1, 0].map((left) => `${text}|${name}|${left}`);
const alive = (started) => started.filter((worker) => !worker.ended).length;

describe("the natural voices", () => {
  const { contributes } = JSON.parse(
    readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
  );
  const [{ fields }] = contributes["settings.schema"];

  it("are the ones that the form offers, in the same order, and the speaker from the library", () => {
    const { options, default: first } = fields.find(
      ({ key }) => key === "qwenVoice",
    );
    assert.deepEqual(
      options.map(({ value }) => value),
      [...Object.keys(PRESETS), CUSTOM_VOICE],
    );
    assert.deepEqual(options.at(-1), {
      value: "custom",
      label: "Speaker from library",
    });
    // The process warms up with the first one, which is also the default.
    assert.equal(first, Object.keys(PRESETS)[0]);
    assert.equal(first, "masha-lively");
    assert.equal(Object.keys(PRESETS).length, 4);
    assert.ok(!Object.hasOwn(PRESETS, CUSTOM_VOICE));
  });

  it("have the recordings that presets.json names, and a level each", () => {
    for (const { file, bytes, sha256: digest, transcript, gainDb } of [
      ...Object.values(PRESETS),
    ]) {
      const data = readFileSync(new URL(`presets/${file}`, import.meta.url));
      assert.deepEqual([data.length, sha256(data)], [bytes, digest], file);
      assert.match(transcript, /[а-яё].*[.!?…]$/i);
      assert.ok(Math.abs(gainDb) <= 10, file);
    }
  });

  it("can be listened to without a model, by those very recordings", (t) => {
    const nothing = join(root, "nothing");
    const { engine } = open(t, TALK, { baseDir: nothing });
    for (const [name, { sha256: digest }] of Object.entries(PRESETS))
      assert.equal(sha256(engine.recordingOf({ name })), digest, name);
    // One that is not as it was packed is not played.
    const folder = mkdtempSync(join(root, "presets-"));
    const [name, { file }] = Object.entries(PRESETS)[0];
    for (const change of [() => {}, () => writeFileSync(join(folder, file), wav(300))]) {
      change();
      assert.throws(() => readPreset(name, pathToFileURL(`${folder}/`)), (error) => {
        assert.equal(error.code, "preset_damaged");
        assert.ok(error.message.length <= 120);
        assert.doesNotMatch(error.message, /[\\/]/);
        return true;
      });
    }
  });

  it("say what is wrong in no more than a status can hold", async (t) => {
    const { engine } = open(t);
    const texts = [lowMemory(0).message, lowMemory(NEEDED_MIB - 1).message];
    assert.match(texts[1], /6\.5 GB of graphics memory, 6\.4 GB is free/);
    for (const [change, code] of [
      [{ baseDir: join(root, "nothing") }, "runtime_missing"],
      [{ required: [{ path: "qwen-runtime-v2/none" }] }, "runtime_damaged"],
    ]) {
      const other = open(t, TALK, change).engine;
      assert.throws(
        () => other.check({ name: "sveta" }),
        (error) => {
          texts.push(error.message);
          return error.code === code;
        },
      );
    }
    for (const text of texts) assert.ok(text.length <= 120, text);
    assert.throws(() => engine.check({ name: "olga" }), {
      code: "unknown_voice",
    });
  });
});

describe("the list of required files", () => {
  it("requires every model file with its size and unique runtime paths", () => {
    const models = Object.values(MODELS).flatMap(({ folder, files }) =>
      Object.entries(files).map(([name, [bytes, digest]]) => {
        assert.match(digest, /^[0-9a-f]{64}$/);
        return { path: `${folder}/${name}`, bytes };
      }),
    );
    assert.deepEqual(
      Object.values(MODELS).map(({ files }) => Object.keys(files).length),
      [11, 23],
    );
    assert.deepEqual(REQUIRED_FILES.slice(0, models.length), models);
    const runtime = REQUIRED_FILES.slice(models.length);
    assert.equal(runtime.length, 30);
    for (const { path, bytes } of runtime) {
      assert.match(path, /^qwen-runtime-v2\//);
      assert.equal(bytes, undefined);
    }
    assert.equal(new Set(REQUIRED_FILES.map(({ path }) => path)).size, REQUIRED_FILES.length);
  });

  it("is passed by itself and by a longer list, and by no shorter one", () => {
    const files = REQUIRED_FILES.map(({ path, bytes = 1 }) => [path, bytes, sha256(path)]);
    assert.equal(entriesOf(files).size, files.length);
    const more = [...files, ["qwen-runtime-v2/Lib/site-packages/a.dll", 1, sha256("dll")]];
    assert.equal(entriesOf(more).size, more.length);
    for (const [i, [path]] of files.entries()) {
      assert.equal(entriesOf(files.toSpliced(i, 1)), null, path);
      const empty = files.with(i, [path, 0, sha256(path)]);
      assert.equal(entriesOf(empty), null, `${path}, empty`);
    }
    for (let i = 0; i < 34; i += 1) {
      const [path, bytes] = files[i];
      assert.equal(entriesOf(files.with(i, [path, bytes + 1, sha256(path)])), null, path);
    }
  });
});

describe("the receipt", () => {
  const refused = (code, baseDir, required = SMALL) => {
    const { started, startWorker } = starter(TALK);
    const engine = new QwenEngine({ baseDir, dataDir: baseDir, required, startWorker });
    assert.throws(() => engine.check({ name: "sveta" }), { code });
    assert.equal(started.length, 0);
  };
  const accepted = ({ baseDir }) =>
    new QwenEngine({ baseDir, dataDir: baseDir, required: SMALL }).check({ name: "sveta" });

  it("lets a complete installation speak, and looks at it quickly", () => {
    accepted(ready);
    const many = [
      ...SMALL,
      ...Array.from({ length: 480 }, (_, i) => ({
        path: `qwen-runtime-v2/Lib/site-packages/p${i % 20}/${i}.dll`,
      })),
    ];
    const test = installed({ required: many });
    const engine = new QwenEngine({ baseDir: test.baseDir, dataDir: test.baseDir, required: SMALL });
    engine.check({ name: "sveta" });
    const start = performance.now();
    engine.check({ name: "sveta" });
    const took = performance.now() - start;
    assert.ok(took < 200, `${took} ms for ${many.length} files`);
  });

  it("tells one that was never begun from one that was broken off", () => {
    const test = installed();
    rmSync(receiptOf(test.baseDir));
    refused("runtime_damaged", test.baseDir);
    rmSync(join(test.baseDir, "qwen-runtime-v2"), { recursive: true });
    refused("runtime_missing", test.baseDir);
    const alone = mkdtempSync(join(root, "alone-"));
    mkdirSync(dirname(pythonOf(alone)), { recursive: true });
    writeFileSync(pythonOf(alone), "x");
    refused("runtime_damaged", alone);
  });

  it("refuses a missing or shorter file and allows an unchanged file with a new timestamp", () => {
    const names = [
      "qwen-runtime-v2/Lib/site-packages/torch/lib/c10.dll",
      "qwen-runtime-v2/Lib/site-packages/torch-2.16.0+cu132.dist-info/RECORD",
      "models/qwen/tts/model.safetensors",
    ];
    for (const [i, name] of names.entries()) {
      const test = installed();
      const path = join(test.baseDir, name);
      if (i === 0) renameSync(path, `${path}.gone`);
      else writeFileSync(path, readFileSync(path).subarray(1));
      refused("runtime_damaged", test.baseDir);
    }
    const test = installed();
    const path = join(test.baseDir, names[2]);
    utimesSync(path, new Date(), new Date(Date.now() - 60_000));
    accepted(test);
  });

  it("is refused when it is not one of this version, or not one at all", () => {
    const test = installed();
    for (const change of [
      { format: 1 },
      { pins: "0".repeat(64) },
      { accepted: { ...ACCEPTED, notice: "0".repeat(64) } },
      { accepted: { ...ACCEPTED, licence: "0".repeat(64) } },
      { accepted: undefined },
      { files: [] },
      { files: undefined },
      { files: {} },
    ]) {
      test.write(change);
      refused("runtime_damaged", test.baseDir);
    }
    for (const text of ["", "{", "null", "[]", '"yes"', "7"]) {
      writeFileSync(receiptOf(test.baseDir), text);
      refused("runtime_damaged", test.baseDir);
    }
    test.write();
    accepted(test);
  });

  it("is refused without any one of the 62 required files", () => {
    const test = installed();
    for (const i of SMALL.keys()) {
      test.write({ files: test.files.toSpliced(i, 1) });
      refused("runtime_damaged", test.baseDir);
    }
  });

  it("holds a model to its pinned size, whatever is on the disk", () => {
    const test = installed();
    const [path, bytes] = test.files[3];
    const full = join(test.baseDir, path);
    writeFileSync(full, "x".repeat(bytes + 1));
    const changed = sha256(readFileSync(full));
    test.write({ files: test.files.with(3, [path, bytes + 1, changed]) });
    refused("runtime_damaged", test.baseDir);
  });

  it("names no file outside the two folders, and none twice", () => {
    const test = installed();
    const outside = join(root, "outside.txt");
    writeFileSync(outside, "x");
    const changed = sha256("x");
    for (const path of [
      "../outside.txt",
      "C:/x",
      "/x",
      "models\\qwen\\x",
      "models/qwen/../../../outside.txt",
      "models/qwen/./x",
      "models/qwen/",
      "models/qwen/tts/x:y",
      "models/other/x",
      "qwen-runtime-v2/ ../x",
      "",
      7,
      test.files[0][0],
    ]) {
      const files = [...test.files, [path, 1, changed]];
      assert.equal(entriesOf(files, SMALL), null, String(path));
      test.write({ files });
      refused("runtime_damaged", test.baseDir);
    }
    for (const entry of [
      null,
      "x",
      ["qwen-runtime-v2/x"],
      ["qwen-runtime-v2/x", -1, changed],
      ["qwen-runtime-v2/x", 1.5, changed],
      ["qwen-runtime-v2/x", 1, "1"],
      ["qwen-runtime-v2/x", 1, 1, 1],
    ])
      assert.equal(entriesOf([...test.files, entry], SMALL), null);
  });
});

describe("the engine", () => {
  it("speaks in chunks, from one process, and counts what was lost", async (t) => {
    const { engine, started, commands, sums, logs } = open(t);
    assert.equal(engine.isWarm, false);
    assert.deepEqual(await speak(engine, "Раз."), whole("Раз."));
    assert.equal(engine.isWarm, true);
    const said = await speak(engine, "Открой GitHub.", { name: "sveta" });
    assert.match(said[0], /^Открой [а-яё+]+\.\|sveta\|2$/);
    assert.equal(started.length, 1);
    assert.deepEqual(sums, {
      words: 4,
      unmatched: 2,
      stressFailed: 0,
      heldBack: 2,
    });
    assert.deepEqual(logs, Array(2).fill("stress unmatched=1 of=2 failed=0"));
    assert.equal(
      engine.summary,
      "Since the start: 2 of 4 words without a stress mark, 2 early endings held back.",
    );
    const [{ command, args }] = commands;
    assert.equal(command, pythonOf(ready.baseDir));
    assert.equal(args[0], "-I");
    assert.equal(args[1], "-B");
    assert.match(args[2], /tts_qwen_worker\.py$/);
    assert.deepEqual(args.slice(3), [
      modelDirOf(ready.baseDir, MODELS.tts),
      modelDirOf(ready.baseDir, MODELS.ruaccent),
    ]);
    await engine.close();
    assert.equal(engine.isWarm, false);
    assert.equal(alive(started), 0);
  });

  it("starts nothing for a text without a letter it can say", async (t) => {
    const { engine, started } = open(t);
    const [silence] = await speak(engine, "...");
    assert.match(silence, /^\0+$/);
    assert.equal(started.length, 0);
  });

  it("starts nothing without the memory, and says how much is free", async (t) => {
    const { engine, started } = open(t, TALK, {
      freeMemory: async () => NEEDED_MIB - 1,
    });
    const low = { code: "gpu_memory_low", message: /6\.4 GB is free/ };
    await assert.rejects(engine.probe(), low);
    await assert.rejects(speak(engine, "Раз."), low);
    assert.equal(started.length, 0);
  });

  it("does not count the memory of its own process as missing", async (t) => {
    let free = NEEDED_MIB;
    const { engine, started } = open(t, TALK, { freeMemory: async () => free });
    assert.equal(
      await engine.probe(),
      "6.5 GB of graphics memory is free, 6.5 GB is needed.",
    );
    engine.prepare({ name: "sveta" });
    await assert.rejects(engine.probe(), { code: "loading" });
    await speak(engine, "Раз.");
    free = 0;
    assert.equal(await engine.probe(), "The model is loaded.");
    await speak(engine, "Раз.");
    assert.equal(started.length, 1);
  });

  it("tells a card that has run out while it speaks from a broken engine", async (t) => {
    const { engine } = open(
      t,
      `({ id, op }, answer) => answer(op === "load" ? { id } : { id, error: "gpu_memory_low", message: "1024" })`,
    );
    await assert.rejects(speak(engine, "Раз."), {
      code: "gpu_memory_low",
      message: /1\.0 GB is free/,
    });
  });

  it("calls an installation damaged that does not load, and tries again", async (t) => {
    for (const behave of [
      `({ id }, answer) => answer({ id, error: "engine_failed", message: "ImportError" })`,
      `() => process.exit(3)`,
    ]) {
      const { engine, started } = open(t, behave);
      for (const count of [1, 2]) {
        const damaged = { code: "runtime_damaged" };
        await assert.rejects(speak(engine, "Раз."), damaged);
        assert.equal(started.length, count);
        await started.at(-1).exited;
      }
    }
  });

  it("audit_v06_control: shares one warm load and loses readiness on worker exit", async (t) => {
    const { engine, started } = open(t);
    engine.prepare({ name: "sveta" });
    const both = await Promise.all([
      speak(engine, "Раз."),
      assert.rejects(engine.probe(), { code: "loading" }),
      engine.prepare({ name: "sveta" }),
    ]);
    assert.deepEqual(both[0], whole("Раз."));
    assert.equal(started.length, 1);
    assert.equal(engine.isWarm, true);
    assert.equal(await engine.probe(), "The model is loaded.");
    await started[0].kill();
    assert.equal(engine.isWarm, false);
  });

  it("says nothing more after a stop, and speaks the next text whole", async (t) => {
    const { engine, started } = open(t);
    for (const chunks of [1, 2, 3]) {
      const controller = new AbortController();
      const { signal } = controller;
      const request = { text: "Раз.", voice: { name: "sveta" } };
      let count = 0;
      for await (const _ of engine.synthesize(request, { signal })) {
        count += 1;
        if (count === chunks) controller.abort();
      }
      assert.equal(count, chunks);
      assert.deepEqual(await speak(engine, "Два."), whole("Два."));
    }
    const controller = new AbortController();
    controller.abort();
    const { signal } = controller;
    assert.deepEqual(await speak(engine, "Три.", { signal }), []);
    assert.equal(started.length, 1);
  });

  it("lets a load go on when its sentence is stopped", async (t) => {
    const { engine, started } = open(t);
    const controller = new AbortController();
    const { signal } = controller;
    const stopped = speak(engine, "Раз.", { signal });
    await pause(5);
    controller.abort();
    assert.deepEqual(await stopped, []);
    assert.deepEqual(await speak(engine, "Два."), whole("Два."));
    assert.equal(started.length, 1);
  });

  it("starts no process when it is closed while it looks at the card", async (t) => {
    const { promise, resolve } = Promise.withResolvers();
    const { engine, started } = open(t, TALK, { freeMemory: () => promise });
    const spoken = speak(engine, "Раз.");
    await pause(20);
    const closed = engine.close();
    resolve(NEEDED_MIB);
    await assert.rejects(spoken, { code: "worker_ended" });
    await closed;
    assert.equal(started.length, 0);
  });
});

describe("the speaker from the library", () => {
  let tone = 300;
  /** A recording as the library keeps it: named after the hash of its bytes. */
  function recorded(more = {}) {
    tone += 7;
    const bytes = wav(tone);
    const digest = sha256(bytes);
    const folder = mkdtempSync(join(root, "clips-"));
    const path = join(folder, `${digest}.wav`);
    writeFileSync(path, bytes);
    return {
      speakerClip: { path, sha256: digest, emotion: "neutral", gainDb: 0 },
      refTranscript: "Привет, это я.",
      ...more,
    };
  }
  async function speakCustom(engine, text, parts) {
    const chunks = [];
    const request = { text, voice: { name: CUSTOM_VOICE }, ...parts };
    const { signal } = new AbortController();
    for await (const { pcm, rate } of engine.synthesize(request, { signal })) {
      assert.equal(rate, 24_000);
      chunks.push(pcm);
    }
    return chunks;
  }
  /** What the stand-in was told, for a text that it speaks in one chunk. */
  const toldFor = async (engine, text, parts) => {
    const [chunk, ...rest] = await speakCustom(engine, text, parts);
    assert.deepEqual(rest, []);
    return JSON.parse(chunk.toString());
  };

  it("is a voice of its own, which the engine clones like the four of the package", async (t) => {
    const { engine, started } = open(t);
    assert.equal(CUSTOM_VOICE, "custom");
    assert.deepEqual(engine.capabilities, { clones: true });
    assert.equal(engine.usesSpeaker({ name: CUSTOM_VOICE }), true);
    for (const name of Object.keys(PRESETS))
      assert.equal(engine.usesSpeaker({ name }), false, name);
    // It needs the same installation, and is no way around a missing one.
    engine.check({ name: CUSTOM_VOICE });
    for (const [change, code] of [
      [{ baseDir: join(root, "nothing") }, "runtime_missing"],
      [{ required: [{ path: "qwen-runtime-v2/none" }] }, "runtime_damaged"],
    ]) {
      const other = open(t, TALK, change).engine;
      assert.throws(() => other.check({ name: CUSTOM_VOICE }), { code });
      await assert.rejects(speakCustom(other, "Раз.", recorded()), { code });
    }
    for (const name of ["olga", "Custom", "", undefined, "toString"])
      assert.throws(() => engine.check({ name }), { code: "unknown_voice" });
    assert.equal(started.length, 0);
  });

  it("audit_v23_regression: preserves both gain limits from clip import through reopen and Qwen", async (t) => {
    const { engine, started } = open(t, ECHO);
    for (const [index, gainDb] of [0, -12, 4.5, 12].entries()) {
      const dataDir = mkdtempSync(join(root, "gain-"));
      const speakers = SpeakerLibrary.open(dataDir);
      const speaker = speakers.addSpeaker("Мира");
      speakers.bind("default", speaker);
      const source = join(dataDir, "source.wav");
      writeFileSync(source, wav(600 + index));
      LIBRARY_COMMANDS["clip-import"]({ speakers }, {
        speaker, emotion: "neutral", transcript: "Привет, это я.", gainDb, path: source,
      });
      const reopened = SpeakerLibrary.open(dataDir);
      const { request: parts } = resolveSpeech(resolveClip, reopened, "c1", "sad");
      const { path } = parts.speakerClip;
      const { loaded, speak } = await toldFor(engine, "Раз.", parts);
      assert.deepEqual(speak, {
        op: "speak",
        run: index + 1,
        text: "Раз.",
        voice: "custom",
        refAudio: path,
        refText: "Привет, это я.",
        gainDb,
        id: index * 2 + 2,
        bytes: 0,
      });
      // It was loaded without any recording of a speaker.
      assert.deepEqual(loaded, {
        op: "load",
        voice: "custom",
        id: 1,
        bytes: 0,
      });
    }
    assert.equal(started.length, 1);
  });

  it("loads before a speaker has a recording, in the process the other voices use", async (t) => {
    const { engine, started } = open(t, ECHO);
    engine.prepare({ name: CUSTOM_VOICE });
    while (!engine.isWarm) await pause(5);
    assert.equal(started.length, 1);
    const [preset] = await speak(engine, "Раз.", { name: "sveta" });
    const [custom] = await speakCustom(engine, "Два.", recorded());
    assert.equal(JSON.parse(preset).speak.voice, "sveta");
    assert.equal(JSON.parse(custom.toString()).speak.voice, "custom");
    assert.equal(started.length, 1);
  });

  it("changes nothing in what the process is told for a voice of the package", async (t) => {
    const { engine } = open(t, ECHO);
    for (const [index, name] of Object.keys(PRESETS).entries()) {
      // Whatever the library chose for another voice does not reach it.
      const request = { text: "Раз.", voice: { name }, ...recorded() };
      const { signal } = new AbortController();
      const chunks = [];
      for await (const { pcm } of engine.synthesize(request, { signal }))
        chunks.push(pcm.toString());
      const { loaded, speak: told } = JSON.parse(chunks[0]);
      assert.deepEqual(told, {
        op: "speak",
        run: index + 1,
        text: "Раз.",
        voice: name,
        id: index * 2 + 2,
        bytes: 0,
      });
      assert.equal(loaded.voice, "masha-lively");
    }
  });

  it("audit_v23_control: rejects invalid gains and unusable recordings before starting Qwen", async (t) => {
    const { engine, started } = open(t, ECHO);
    const good = recorded();
    const clip = good.speakerClip;
    const gone = recorded();
    rmSync(gone.speakerClip.path);
    const altered = recorded();
    const bytes = readFileSync(altered.speakerClip.path);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(altered.speakerClip.path, bytes);
    const other = recorded();
    const texts = [];
    for (const [name, parts, code] of [
      ["no recording", { refTranscript: "Раз." }, "reference_missing"],
      ["none at all", {}, "reference_missing"],
      [
        "a relative path",
        { ...good, speakerClip: { ...clip, path: "clips/a.wav" } },
        "reference_missing",
      ],
      [
        "a path that is no text",
        { ...good, speakerClip: { ...clip, path: 7 } },
        "reference_missing",
      ],
      [
        "a short hash",
        { ...good, speakerClip: { ...clip, sha256: clip.sha256.slice(1) } },
        "reference_missing",
      ],
      [
        "a hash in capitals",
        {
          ...good,
          speakerClip: { ...clip, sha256: clip.sha256.toUpperCase() },
        },
        "reference_missing",
      ],
      [
        "a hash that is no text",
        { ...good, speakerClip: { ...clip, sha256: [clip.sha256] } },
        "reference_missing",
      ],
      ["a file that is gone", gone, "reference_gone"],
      ["a file that was changed", altered, "reference_altered"],
      [
        "the file of another recording",
        { ...good, speakerClip: { ...clip, path: other.speakerClip.path } },
        "reference_altered",
      ],
      [
        "no text of it",
        { ...good, refTranscript: undefined },
        "transcript_missing",
      ],
      [
        "an empty text of it",
        { ...good, refTranscript: " \n" },
        "transcript_missing",
      ],
      [
        "a text that is none",
        { ...good, refTranscript: 7 },
        "transcript_missing",
      ],
      ...[
        undefined,
        null,
        "3",
        Number.NaN,
        Number.POSITIVE_INFINITY,
        12.01,
        -12.01,
        -13,
      ].map((gainDb) => [
        `the loudness ${gainDb}`,
        { ...good, speakerClip: { ...clip, gainDb } },
        "invalid_gain",
      ]),
    ])
      for (const text of ["Раз.", "...", ""])
        await assert.rejects(
          speakCustom(engine, text, parts),
          (error) => {
            assert.equal(error.code, code);
            texts.push(error.message);
            return true;
          },
          `${name}, ${JSON.stringify(text)}`,
        );
    assert.equal(started.length, 0);
    assert.equal(new Set(texts).size, 5);
    for (const text of texts) {
      assert.ok(text.length <= 120, text);
      assert.doesNotMatch(text, /[\\/]/);
      assert.ok(!text.includes(clip.sha256));
    }
    // The good one is still spoken, by the one process this needed.
    const { speak: told } = await toldFor(engine, "Раз.", good);
    assert.equal(told.refAudio, clip.path);
    assert.equal(started.length, 1);
  });

  it("starts nothing for a text without a letter, once its recording is the right one", async (t) => {
    const { engine, started } = open(t, ECHO);
    const [silence, ...rest] = await speakCustom(engine, "...", recorded());
    assert.match(silence.toString(), /^\0+$/);
    assert.deepEqual(rest, []);
    assert.equal(started.length, 0);
  });

  it("forgets a recording that was purged by ending the process that holds it", async (t) => {
    const { engine, started } = open(t, ECHO);
    // Nothing runs yet, and there is nothing to forget.
    await engine.forget();
    assert.equal(started.length, 0);
    const parts = recorded();
    await toldFor(engine, "Раз.", parts);
    assert.equal(engine.isWarm, true);
    await engine.forget();
    assert.equal(engine.isWarm, false);
    assert.ok(started[0].ended, "the process still holds the recording");
    assert.equal(alive(started), 0);
    // The purge has removed the file, and nothing of it is spoken any more.
    rmSync(parts.speakerClip.path);
    await assert.rejects(speakCustom(engine, "Два.", parts), {
      code: "reference_gone",
    });
    assert.equal(started.length, 1);
    // Another recording, and a voice of the package, get a new process.
    const { loaded } = await toldFor(engine, "Три.", recorded());
    assert.equal(loaded.id, 1);
    assert.deepEqual(
      await speak(engine, "Раз.", { name: "sveta" }).then((c) => c.length),
      1,
    );
    assert.equal(started.length, 2);
  });

  it("forgets also while it speaks, and the sentence ends with the process", async (t) => {
    const HANGS = `({ id, op }, answer) => op === "load" && answer({ id })`;
    const { engine, started } = open(t, HANGS);
    const spoken = speakCustom(engine, "Раз.", recorded());
    spoken.catch(() => {});
    while (!engine.isWarm) await pause(5);
    await pause(20);
    await engine.forget();
    await assert.rejects(spoken, { code: "worker_ended" });
    assert.equal(alive(started), 0);
  });
});

describe("a process that never answers a chunk", () => {
  const HANGS = `({ id, op }, answer) => op === "load" && answer({ id })`;

  it("is ended after a stop, and the next click speaks", async (t) => {
    const calls = [];
    const behaviours = [starter(HANGS), starter(TALK)];
    const { engine } = open(t, TALK, {
      stopMs: 200,
      startWorker: (options) => {
        const { startWorker } = behaviours[Math.min(calls.length, 1)];
        const worker = startWorker(options);
        calls.push(worker);
        return worker;
      },
    });
    const controller = new AbortController();
    const spoken = speak(engine, "Раз.", { signal: controller.signal });
    while (!engine.isWarm) await pause(5);
    await pause(20);
    const start = performance.now();
    controller.abort();
    assert.deepEqual(await spoken, []);
    assert.ok(performance.now() - start < 100, "the stop waited for it");
    assert.deepEqual(await speak(engine, "Два."), whole("Два."));
    const took = performance.now() - start;
    assert.ok(took < 3000, `${took} ms until the next one spoke`);
    assert.ok(calls[0].ended);
    assert.equal(calls.length, 2);
  });

  it("is gone within three seconds of a stop, with the limit it is shipped with", async (t) => {
    const { engine, started } = open(t, HANGS);
    const controller = new AbortController();
    const spoken = speak(engine, "Раз.", { signal: controller.signal });
    while (!engine.isWarm) await pause(5);
    await pause(20);
    const start = performance.now();
    controller.abort();
    assert.deepEqual(await spoken, []);
    await started[0].exited;
    const took = performance.now() - start;
    assert.ok(took > 2400 && took < 3000, `${took} ms until it was gone`);
  });

  it("is ended without one, with words that say so", async (t) => {
    const { engine, started } = open(t, HANGS, { chunkMs: 200 });
    const start = performance.now();
    await assert.rejects(speak(engine, "Раз."), {
      code: "engine_hung",
      message: /^Natural voices stopped answering and were ended\./,
    });
    assert.ok(performance.now() - start < 3000);
    await started[0].exited;
    assert.equal(alive(started), 0);
  });

  it("is ended when it does not even load", async (t) => {
    const { engine, started } = open(t, `() => {}`, { loadMs: 200 });
    await assert.rejects(speak(engine, "Раз."), { code: "engine_hung" });
    await started[0].exited;
    assert.equal(alive(started), 0);
  });
});

describe("an idle engine", () => {
  it("gives its memory back after five minutes, not before", async (t) => {
    const { engine, started } = open(t);
    await speak(engine, "Раз.");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    await speak(engine, "Два.");
    t.mock.timers.tick(5 * 60_000 - 1);
    assert.equal(engine.isWarm, true);
    t.mock.timers.tick(1);
    assert.equal(engine.isWarm, false);
    t.mock.timers.reset();
    await started[0].exited;
    assert.deepEqual(await speak(engine, "Три."), whole("Три."));
    assert.equal(started.length, 2);
  });

  // The acceptance asks for 1000 of them, which take a minute and a half.
  const count = Number(process.env.FLOCK_VOICE_SENTENCES ?? 60);
  it(`speaks ${count} sentences that come when the time is up`, async (t) => {
    let most = 0;
    const talking = starter(TALK);
    const { engine } = open(t, TALK, {
      idleMs: 50,
      startWorker: (options) => {
        const worker = talking.startWorker(options);
        most = Math.max(most, alive(talking.started));
        return worker;
      },
    });
    for (let i = 0; i < count; i += 1) {
      assert.deepEqual(await speak(engine, "Раз."), whole("Раз."), `no. ${i}`);
      await pause(44 + (i % 13));
    }
    assert.equal(most, 1);
    assert.ok(talking.started.length > 1, "it never ran out of time");
  });
});

describe("the installed model", () => {
  const real = process.env.FLOCK_VOICE_ENGINE_DIR;
  const dataDir = process.env.FLOCK_VOICE_DATA_DIR;
  const isThere = real && dataDir && existsSync(receiptOf(dataDir));
  it("really speaks as every voice", { skip: !isThere }, async (t) => {
    const engine = new QwenEngine({ baseDir: real, dataDir });
    t.after(() => engine.close());
    const { signal } = new AbortController();
    for (const name of Object.keys(PRESETS)) {
      const request = { text: "Сборка GitHub готова.", voice: { name } };
      let bytes = 0;
      for await (const { pcm } of engine.synthesize(request, { signal })) {
        assert.ok(pcm.some((byte) => byte !== 0));
        bytes += pcm.length;
      }
      assert.ok(bytes > 48_000, `${name}: a second of sound`);
    }
  });

  it("really speaks as a speaker from the library, quieter when told so", {
    skip: !isThere,
  }, async (t) => {
    const engine = new QwenEngine({ baseDir: real, dataDir });
    t.after(() => engine.close());
    // A recording of the package stands in for one of the operator: it is
    // copied to where a library would keep it, under the name of its hash.
    const [{ file, sha256: digest, transcript }] = Object.values(PRESETS);
    const folder = mkdtempSync(join(root, "library-"));
    const path = join(folder, `${digest}.wav`);
    writeFileSync(
      path,
      readFileSync(new URL(`presets/${file}`, import.meta.url)),
    );
    const { signal } = new AbortController();
    const peakAt = async (gainDb) => {
      const request = {
        text: "Сборка GitHub готова.",
        voice: { name: CUSTOM_VOICE },
        speakerClip: { path, sha256: digest, emotion: "neutral", gainDb },
        refTranscript: transcript,
      };
      let bytes = 0;
      let peak = 0;
      for await (const { pcm } of engine.synthesize(request, { signal })) {
        bytes += pcm.length;
        for (let at = 0; at + 1 < pcm.length; at += 2)
          peak = Math.max(peak, Math.abs(pcm.readInt16LE(at)));
      }
      assert.ok(bytes > 48_000, `${gainDb} dB: a second of sound`);
      return peak;
    };
    const [plain, quiet] = [await peakAt(0), await peakAt(-12)];
    assert.ok(plain > 2000, `a peak of ${plain}`);
    // The same seed makes the same sound, so only the level differs.
    const ratio = quiet / plain;
    assert.ok(ratio > 0.2 && ratio < 0.32, `-12 dB made it ${ratio}`);
    await engine.forget();
    assert.equal(engine.isWarm, false);
  });
});

it("refuses a pending load without a second GPU query", async (t) => {
  const gpu = Promise.withResolvers();
  let queries = 0;
  const { engine } = open(t, undefined, { freeMemory: () => { queries++; return gpu.promise; } });
  engine.prepare({ name: "sveta" });
  const check = engine.probe();
  gpu.resolve(0);
  await assert.rejects(check, { code: "loading" });
  await assert.rejects(speak(engine, "Раз."), { code: "gpu_memory_low" });
  assert.equal(queries, 1);
});

async function checkEnding(t, ended, expected) {
  const worker = TALK.replace("left: 3", "left: 1")
    .replace('ended: "eos",', ended === undefined ? "" : `ended: ${JSON.stringify(ended)},`);
  const { engine } = open(t, worker);
  const events = [];
  const done = Promise.withResolvers();
  const queue = new SpeechQueue({
    engine,
    sink: {
      async write({ pcm }) { assert.ok(pcm.length); events.push("write"); },
      async drain() { events.push("drain"); },
      async stop() { return 0; },
    },
    onChange({ state, error }) {
      if (state === "spoken" || state === "failed") {
        events.push([state, error?.code]);
        done.resolve();
      }
    },
  });
  t.after(() => queue.close());
  await queue.switchChat("a");
  queue.openReply({ chat: "a", message: "m" }).say({
    index: 0, text: "Да.", voice: { name: "sveta" },
  });
  await done.promise;
  assert.deepEqual(events, ["write", "drain", [expected ? "failed" : "spoken", expected]], ended);
}

it("audit_v07_regression: drains partial speech once and fails both length limits", async (t) => {
  for (const ended of ["max_seq_len", "max_new_tokens"])
    await checkEnding(t, ended, "incomplete_speech");
});

it("audit_v07_control: only eos succeeds and missing or unknown endings are invalid", async (t) => {
  for (const ended of [undefined, "other"]) await checkEnding(t, ended, "invalid_response");
  await checkEnding(t, "eos");
});
