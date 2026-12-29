// The Russian engine around a stand-in process. With the real one, silently:
//
//   Set FLOCK_VOICE_ENGINE_DIR and FLOCK_VOICE_DATA_DIR before running this test.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";

import { WaveSink } from "./audio-sink.mjs";
import {
  MODELS,
  modelPathOf,
  pythonOf,
  SileroEngine,
} from "./tts-silero-adapter.mjs";
import { Worker } from "./worker.mjs";

const root = mkdtempSync(join(tmpdir(), "voice-silero-"));
after(() => rmSync(root, { recursive: true }));

/** Answers like the Python worker: with what it was asked for as its sound. */
const ECHO = `({ op, text, voice }) => op === "load" ? "" : text + "|" + voice`;
const standIn = (behave) => `
  const behave = ${behave};
  let rest = "";
  process.stdin.setEncoding("utf8").on("data", (text) => {
    const lines = (rest + text).split("\\n");
    rest = lines.pop();
    for (const line of lines) {
      const request = JSON.parse(line);
      const answer = behave(request);
      if (answer === null) continue;
      const failed = typeof answer === "object";
      const payload = Buffer.from(failed ? "" : answer);
      const header = { id: request.id, rate: 48000, ...(failed ? answer : {}) };
      process.stdout.write(JSON.stringify({ ...header, bytes: payload.length }) + "\\n");
      process.stdout.write(payload);
    }
  });`;

function starter(behave = ECHO) {
  const started = [];
  return {
    started,
    startWorker: ({ name, args }) => {
      const worker = new Worker({
        name,
        command: process.execPath,
        args: ["-e", standIn(behave)],
      });
      started.push({ worker, args });
      return worker;
    },
  };
}

/** A folder where these models and the runtime seem to be installed. */
function installed(...models) {
  const baseDir = mkdtempSync(join(root, "base-"));
  const paths = models.map((model) => modelPathOf(baseDir, model));
  for (const path of [pythonOf(baseDir), ...paths]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "not the real one");
  }
  return baseDir;
}

function closing(t, engine) {
  t.after(() => engine.close());
  return engine;
}

async function speak(engine, text, name = "ru_ekaterina", signal) {
  const chunks = [];
  const options = { signal: signal ?? new AbortController().signal };
  for await (const chunk of engine.synthesize(
    { text, voice: { name } },
    options,
  ))
    chunks.push(chunk);
  return chunks;
}
const texts = (chunks) => chunks.map(({ pcm }) => pcm.toString());

describe("the pins of Silero", () => {
  it("are the published files with their licences", () => {
    const { open, personal } = MODELS;
    assert.deepEqual(
      [open, personal].map(({ file, bytes, sha256, licence }) => [
        file,
        bytes,
        sha256,
        licence,
      ]),
      [
        [
          "v5_cis_base_nostress.pt",
          91685438,
          "0405777e332906f0644e08a680f7cfdc2137ea864090079c1fdd30a43c1b8761",
          "MIT",
        ],
        [
          "v5_6_ru.pt",
          147664410,
          "04cc9b1d08ce38bcaa9d02c488d80d3e6806d17f7eaa7c95982f36a3cbf50b2e",
          "CC BY-NC-SA 4.0",
        ],
      ],
    );
  });
});

describe("the Russian engine", () => {
  it("names the part that this voice needs, and takes no other voice", async (t) => {
    const { started, startWorker } = starter();
    const baseDir = installed(MODELS.open);
    const engine = closing(t, new SileroEngine({ baseDir, verify: async () => {}, startWorker }));
    engine.check({ name: "ru_ekaterina" });
    assert.throws(() => engine.check({ name: "xenia" }), {
      code: "model_missing",
      message: /install-silero-runtime\.mjs --personal or choose another/,
    });
    await assert.rejects(speak(engine, "Раз.", "xenia"), {
      code: "model_missing",
    });
    assert.throws(() => engine.check({ name: "olga" }), {
      code: "unknown_voice",
    });
    rmSync(join(baseDir, "silero-runtime-v2"), { recursive: true });
    assert.throws(() => engine.check({ name: "ru_ekaterina" }), {
      code: "runtime_missing",
      message:
        /^Russian voices are not installed\. Run install-silero-runtime\.mjs or choose Compact/,
    });
    assert.equal(started.length, 0);
  });

  it("keeps one process for the voices of a file, and another for the other file", async (t) => {
    const { started, startWorker } = starter();
    const baseDir = installed(MODELS.open, MODELS.personal);
    const engine = closing(t, new SileroEngine({ baseDir, verify: async () => {}, startWorker }));
    for (const name of ["ru_ekaterina", "ru_dmitriy"]) {
      const chunks = await speak(engine, "Раз.", name);
      assert.deepEqual(texts(chunks), [`Раз.|${name}`]);
      assert.equal(chunks[0].rate, 48000);
    }
    assert.equal(started.length, 1);
    assert.deepEqual(texts(await speak(engine, "Два.", "xenia")), [
      "Два.|xenia",
    ]);
    assert.equal(started.length, 2);
    assert.ok(started[0].worker.ended);
    const pinsOf = ({ args }) => JSON.parse(args.at(-1));
    assert.deepEqual(started.map(pinsOf), [
      {
        bytes: MODELS.open.bytes,
        sha256: MODELS.open.sha256,
        accentor: true,
      },
      {
        bytes: MODELS.personal.bytes,
        sha256: MODELS.personal.sha256,
        accentor: false,
      },
    ]);
    await engine.close();
    assert.ok(started[1].worker.ended);
  });

  it("is given no Latin letter, and stays silent without a Russian one", async (t) => {
    const { started, startWorker } = starter();
    const baseDir = installed(MODELS.open);
    const engine = closing(t, new SileroEngine({ baseDir, verify: async () => {}, startWorker }));
    const [silence] = await speak(engine, "...");
    assert.ok(silence.pcm.every((byte) => byte === 0));
    assert.equal(started.length, 0);
    const [said] = texts(await speak(engine, "Открой GitHub и Unity."));
    assert.doesNotMatch(said.split("|")[0], /[A-Za-z]/);
    assert.match(said, /^Открой /);
  });

  it("cuts a sentence the model cannot take, between words", async (t) => {
    const { startWorker } = starter();
    const baseDir = installed(MODELS.open);
    const engine = closing(t, new SileroEngine({ baseDir, verify: async () => {}, startWorker }));
    const text = `${"слово ".repeat(300).trim()}.`;
    const parts = texts(await speak(engine, text)).map(
      (part) => part.split("|")[0],
    );
    assert.ok(parts.length > 1);
    assert.ok(parts.every((part) => part.length <= 800));
    assert.equal(parts.join(" "), text);
  });

  it("gives nothing of a sentence that was stopped", async (t) => {
    const { startWorker } = starter();
    const baseDir = installed(MODELS.open);
    const engine = closing(t, new SileroEngine({ baseDir, verify: async () => {}, startWorker }));
    await speak(engine, "Раз.");
    const controller = new AbortController();
    controller.abort();
    assert.deepEqual(
      await speak(engine, "Два.", "ru_ekaterina", controller.signal),
      [],
    );
    assert.deepEqual(texts(await speak(engine, "Три.")), ["Три.|ru_ekaterina"]);
  });

  it("fails when the model is refused, and tries again later", async (t) => {
    const { started, startWorker } = starter(
      `() => ({ error: "model_altered", message: "Not the published file" })`,
    );
    const baseDir = installed(MODELS.open);
    const engine = closing(t, new SileroEngine({ baseDir, verify: async () => {}, startWorker }));
    for (const count of [1, 2]) {
      await assert.rejects(speak(engine, "Раз."), { code: "model_altered" });
      assert.equal(started.length, count);
    }
  });

  it("ends a process that does not answer", async (t) => {
    const { startWorker } = starter(`({ op }) => op === "load" ? "" : null`);
    const baseDir = installed(MODELS.open);
    const engine = closing(
      t,
      new SileroEngine({ baseDir, verify: async () => {}, startWorker, patience: 400 }),
    );
    await assert.rejects(speak(engine, "Раз."), { code: "engine_hung" });
  });

  const real = process.env.FLOCK_VOICE_ENGINE_DIR;
  for (const model of Object.values(MODELS)) {
    const { voices } = model;
    const optional = real && model === MODELS.personal && !existsSync(modelPathOf(real, model));
    it(`really speaks as ${voices[0]}`, { skip: !real || optional }, async (t) => {
      const engine = closing(t, new SileroEngine({ baseDir: real, dataDir: process.env.FLOCK_VOICE_DATA_DIR }));
      const chunks = await speak(engine, "Сборка GitHub готова.", voices[0]);
      const bytes = chunks.reduce((sum, { pcm }) => sum + pcm.length, 0);
      assert.ok(bytes > 48000, "half a second of sound");
      assert.ok(chunks.some(({ pcm }) => pcm.some((byte) => byte !== 0)));
      const sink = closing(t, new WaveSink({
        command: engine.python, verify: engine.verify, rate: engine.sampleRate,
      }));
      await sink.probe();
      for (const { rate, pcm } of chunks) {
        assert.equal(rate, engine.sampleRate);
        await sink.write({ rate, pcm: Buffer.alloc(pcm.length) });
      }
      await sink.drain();
    });
  }
});
