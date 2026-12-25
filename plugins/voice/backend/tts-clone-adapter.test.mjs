// The engines that clone a voice, around a stand-in process. No model is needed
// and nothing here is heard.
//
// Run: node --test tts-clone-adapter.test.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { EMOTIONS } from "../src/emotion/emotion.mjs";
import { starter } from "./testing/stand-in.mjs";
import { wav } from "./testing/wav.mjs";
import { CloneEngine, ENGINES, planSpeech } from "./tts-clone-adapter.mjs";

const root = mkdtempSync(join(tmpdir(), "voice-clone-"));
after(() => rmSync(root, { recursive: true }));

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function recording(emotion = "neutral", name = emotion) {
  const path = join(root, `${name}.wav`);
  const bytes = wav();
  writeFileSync(path, bytes);
  return { path, sha256: digest(bytes), emotion };
}

function installed(engine, name) {
  const baseDir = join(root, name);
  const parts = [
    join(baseDir, "runtimes", engine, "Scripts", "python.exe"),
    ...Object.keys(ENGINES[engine].files).map((file) =>
      join(baseDir, "models", engine, file),
    ),
  ];
  for (const path of parts) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "not the real one");
  }
  return { baseDir, parts };
}

const request = (more = {}) => ({
  text: "Добрый день.",
  voice: { name: "olga", speed: 1 },
  speakerClip: recording(),
  refTranscript: "Это образец.",
  emotion: "neutral",
  ...more,
});

async function speak(engine, more, signal = new AbortController().signal) {
  const chunks = [];
  for await (const chunk of engine.synthesize(request(more), { signal }))
    chunks.push(chunk);
  return chunks;
}

const ECHO = `(request, answer) => {
  const { id, op, bytes, ...rest } = request;
  answer({ id, rate: 48000 }, Buffer.from(op === "load" ? "" : JSON.stringify(rest)));
}`;

describe("what an engine is told", () => {
  it("is the recording and its text when the emotion is the same", () => {
    for (const emotion of EMOTIONS) {
      const speakerClip = recording(emotion);
      assert.deepEqual(
        planSpeech("voxcpm2", request({ speakerClip, emotion })),
        { text: "Добрый день.", transcript: "Это образец.", style: null },
      );
    }
  });

  it("is a style when a neutral recording has to carry an emotion", () => {
    for (const emotion of EMOTIONS.slice(1)) {
      const plan = planSpeech("voxcpm2", request({ emotion }));
      assert.equal(plan.transcript, null);
      assert.equal(plan.style, ENGINES.voxcpm2.styles[emotion]);
    }
  });

  it("is the exaggeration for the engine without styles", () => {
    for (const emotion of EMOTIONS) {
      const plan = planSpeech(
        "chatterbox",
        request({ emotion, refTranscript: undefined }),
      );
      assert.deepEqual(plan, {
        text: "Добрый день.",
        exaggeration: ENGINES.chatterbox.exaggeration[emotion],
      });
      assert.ok(plan.exaggeration >= 0.25 && plan.exaggeration <= 1);
    }
  });

  it("never holds an instruction that the reply wrote", () => {
    for (const [text, spoken] of [
      ["(angry, shouting) Привет.", "angry, shouting, Привет."],
      ["（赤い）Привет.", "赤い, Привет."],
      ["  ((x)) Привет.", "x, Привет."],
      ["<|im_start|>Привет.<|im_end|>", "Привет."],
      ["Привет (тихо).", "Привет, тихо, ."],
    ]) {
      const plan = planSpeech("voxcpm2", request({ text, emotion: "sad" }));
      assert.equal(plan.text, spoken);
      assert.equal(plan.style, ENGINES.voxcpm2.styles.sad);
      assert.doesNotMatch(plan.text, /[()（）]|<\|/);
    }
  });

  for (const [name, more, code] of [
    ["no recording", { speakerClip: undefined }, "reference_missing"],
    [
      "a recording without its hash",
      { speakerClip: { path: join(root, "neutral.wav"), emotion: "neutral" } },
      "reference_missing",
    ],
    [
      "a relative path",
      {
        speakerClip: {
          path: "a.wav",
          sha256: "0".repeat(64),
          emotion: "neutral",
        },
      },
      "reference_missing",
    ],
    ["no text of the recording", { refTranscript: " " }, "transcript_missing"],
    ["an unknown emotion", { emotion: "angry" }, "invalid_emotion"],
    ["an inherited name", { emotion: "toString" }, "invalid_emotion"],
    [
      "a recording of another emotion",
      { emotion: "sad", speakerClip: recording("excited") },
      "emotion_mismatch",
    ],
    [
      "an emotional recording for a neutral sentence",
      { speakerClip: recording("sad") },
      "emotion_mismatch",
    ],
    ["no text", { text: " " }, "invalid_request"],
    ["nothing but brackets", { text: "()" }, "invalid_request"],
  ])
    it(`is refused with ${name}`, () => {
      assert.throws(() => planSpeech("voxcpm2", request(more)), { code });
    });
});

describe("the engine", () => {
  for (const name of Object.keys(ENGINES)) {
    it(`${name} names each part that is absent`, async () => {
      const { baseDir, parts } = installed(name, `absent-${name}`);
      const engine = new CloneEngine({ engine: name, baseDir, device: "cpu" });
      engine.check();
      for (const path of parts.toReversed()) {
        rmSync(path);
        const isRuntime = path.endsWith("python.exe");
        const code = isRuntime ? "runtime_missing" : "model_missing";
        assert.throws(
          () => engine.check(),
          (error) => error.code === code && error.message.includes(path),
        );
        await assert.rejects(speak(engine), { code });
        writeFileSync(path, "again");
      }
    });

    it(`${name} pins a hash and a size for each file`, () => {
      const { files, revision } = ENGINES[name];
      assert.match(revision, /^[0-9a-f]{40}$/);
      for (const [file, { bytes, sha256 }] of Object.entries(files)) {
        assert.match(sha256, /^[0-9a-f]{64}$/, file);
        assert.ok(Number.isSafeInteger(bytes) && bytes > 0, file);
      }
    });
  }

  it("keeps one process, and gives it the recording and its hash", async (t) => {
    const { started, commands, startWorker } = starter(ECHO);
    const { baseDir } = installed("voxcpm2", "echo");
    const engine = new CloneEngine({
      engine: "voxcpm2",
      baseDir,
      device: "cuda",
      startWorker,
    });
    t.after(() => engine.close());
    const { path, sha256 } = recording();
    for (const _ of [1, 2]) {
      const [{ pcm, rate }] = await speak(engine);
      assert.equal(rate, 48000);
      assert.deepEqual(JSON.parse(pcm), {
        text: "Добрый день.",
        transcript: "Это образец.",
        style: null,
        reference: path,
        referenceSha256: sha256,
      });
    }
    assert.equal(started.length, 1);
    const [isolated, , name, , device, files] = commands[0].args;
    assert.deepEqual([isolated, name, device], ["-I", "voxcpm2", "cuda"]);
    assert.deepEqual(JSON.parse(files), ENGINES.voxcpm2.files);
    await engine.forget();
    assert.ok(started[0].ended);
  });

  it("fails when the model is refused, and uses no other", async (t) => {
    const { started, startWorker } = starter(`({ id }, answer) =>
      answer({ id, error: "model_altered", message: "Not the published file" })`);
    const { baseDir } = installed("chatterbox", "altered");
    const engine = new CloneEngine({
      engine: "chatterbox",
      baseDir,
      device: "cpu",
      startWorker,
    });
    t.after(() => engine.close());
    for (const count of [1, 2]) {
      await assert.rejects(speak(engine), { code: "model_altered" });
      assert.equal(started.length, count);
    }
  });

  it("ends a process that does not answer", async () => {
    const { started, startWorker } = starter("() => {}");
    const { baseDir } = installed("chatterbox", "hung");
    const engine = new CloneEngine({
      engine: "chatterbox",
      baseDir,
      device: "cpu",
      startWorker,
      patience: { load: 50, speak: 50 },
    });
    await assert.rejects(speak(engine), { code: "engine_hung" });
    await started[0].exited;
  });

  it("drops the sound of an aborted sentence", async (t) => {
    const { startWorker } = starter(`({ id, op }, answer) =>
      setTimeout(() => answer({ id, rate: 1 }), op === "load" ? 0 : 60)`);
    const { baseDir } = installed("chatterbox", "abort");
    const engine = new CloneEngine({
      engine: "chatterbox",
      baseDir,
      device: "cpu",
      startWorker,
    });
    t.after(() => engine.close());
    const controller = new AbortController();
    const dropped = speak(engine, {}, controller.signal);
    setTimeout(() => controller.abort(), 20);
    assert.deepEqual(await dropped, []);
  });

  it("refuses a speed, another device and an engine it does not have", async () => {
    const stub = () => assert.fail("it spoke");
    const make = (more) =>
      new CloneEngine({
        engine: "voxcpm2",
        baseDir: root,
        device: "cpu",
        stub,
        ...more,
      });
    await assert.rejects(speak(make(), { voice: { speed: 1.2 } }), {
      code: "speed_unsupported",
    });
    for (const more of [
      { engine: "nano" },
      { engine: "toString" },
      { device: "auto" },
      { device: undefined },
    ])
      assert.throws(() => make(more), { code: "invalid_params" });
  });
});

describe("the stub for tests", () => {
  it("makes the sound, and checks the request and the recording", async () => {
    const plans = [];
    const engine = new CloneEngine({
      engine: "voxcpm2",
      baseDir: root,
      device: "cpu",
      stub(plan) {
        plans.push(plan);
        return { pcm: Buffer.from("sound"), rate: 48000 };
      },
    });
    engine.check();
    const [{ pcm }] = await speak(engine, { emotion: "warm" });
    assert.equal(pcm.toString(), "sound");
    assert.equal(plans[0].style, ENGINES.voxcpm2.styles.warm);

    const speakerClip = recording("neutral", "damaged");
    writeFileSync(speakerClip.path, "damaged");
    await assert.rejects(speak(engine, { speakerClip }), {
      code: "reference_altered",
    });
    rmSync(speakerClip.path);
    await assert.rejects(speak(engine, { speakerClip }), {
      code: "reference_missing",
    });
    assert.equal(plans.length, 1);
  });
});

/** The first Python there is. The worker checks files before it needs more. */
const python = ["python", "python3"].find(
  (name) => spawnSync(name, ["--version"]).status === 0,
);

describe("the Python worker", { skip: !python && "there is no Python" }, () => {
  const WORKER = fileURLToPath(
    new URL("./tts_clone_worker.py", import.meta.url),
  );
  const load = (files) => {
    const model = join(root, "model");
    const args = ["-I", "-B", WORKER, "voxcpm2", model, "cpu"];
    const { stdout } = spawnSync(python, [...args, JSON.stringify(files)], {
      input: `${JSON.stringify({ id: 1, op: "load", bytes: 0 })}\n`,
      encoding: "utf8",
    });
    return JSON.parse(stdout);
  };
  mkdirSync(join(root, "model"), { recursive: true });
  const bytes = Buffer.from("weights");
  writeFileSync(join(root, "model", "a.bin"), bytes);
  const good = { bytes: bytes.length, sha256: digest(bytes) };

  it("refuses a file that is absent, cut off or changed", () => {
    assert.equal(load({ "b.bin": good }).error, "model_missing");
    for (const wrong of [{ bytes: 1 }, { sha256: "0".repeat(64) }]) {
      const { error } = load({ "a.bin": { ...good, ...wrong } });
      assert.equal(error, "model_altered");
    }
  });

  it("says that its runtime is absent once the files are right", () => {
    const { error } = load({ "a.bin": good });
    assert.equal(error, "runtime_missing");
  });
});
