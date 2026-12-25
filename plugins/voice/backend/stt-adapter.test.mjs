// The speech recognition around a stand-in process, and the part of the real
// worker that needs no model. No microphone is opened.
//
// Run: node --test stt-adapter.test.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { RECOGNIZERS, SpeechInput } from "./stt-adapter.mjs";
import { starter } from "./testing/stand-in.mjs";

const root = mkdtempSync(join(tmpdir(), "voice-stt-"));
after(() => rmSync(root, { recursive: true }));

function installed(recognizer, name) {
  const baseDir = join(root, name);
  const parts = [
    "runtimes/stt/Scripts/python.exe",
    "models/silero-vad/silero_vad.onnx",
    ...Object.keys(RECOGNIZERS[recognizer].files),
  ].map((path) => join(baseDir, path));
  for (const path of parts) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "not the real one");
  }
  return { baseDir, parts };
}

/** Tells `speech`, then a text once it is finished. */
const HEARS = `(() => {
  const events = [{ event: "speech" }];
  let waiting = null;
  return ({ id, op, hands_free }, answer) => {
    if (op === "next") waiting = id;
    else answer({ id });
    if (op === "listen") events.push({ event: "partial", text: String(hands_free) });
    if (op === "finish") events.push({ event: "final", text: "Раз." }, { event: "end" });
    if (op === "cancel") events.push({ event: "end" });
    if (waiting !== null && events.length > 0) {
      answer({ id: waiting, ...events.shift() });
      waiting = null;
    }
  };
})()`;

describe("the input", () => {
  for (const recognizer of Object.keys(RECOGNIZERS)) {
    it(`names each absent part of ${recognizer}`, async () => {
      const { baseDir, parts } = installed(recognizer, `absent-${recognizer}`);
      const input = new SpeechInput({ baseDir, recognizer });
      input.check();
      for (const path of parts) {
        rmSync(path);
        const isRuntime = path.endsWith("python.exe");
        const code = isRuntime ? "runtime_missing" : "model_missing";
        assert.throws(
          () => input.check(),
          (error) => error.code === code && error.message.includes(path),
        );
        await assert.rejects(input.listen({ handsFree: true }), { code });
        writeFileSync(path, "again");
      }
    });
  }

  it("tells what is heard until the recording is over", async (t) => {
    const { started, commands, startWorker } = starter(HEARS);
    const { baseDir } = installed("gigaam", "hears");
    const input = new SpeechInput({
      baseDir,
      recognizer: "gigaam",
      startWorker,
    });
    t.after(() => input.close());
    const recording = await input.listen({ handsFree: true });
    const heard = [];
    for await (const event of recording.events) {
      heard.push(event);
      if (event.type === "partial") recording.finish();
    }
    assert.deepEqual(heard, [
      { type: "speech", text: undefined },
      { type: "partial", text: "true" },
      { type: "final", text: "Раз." },
    ]);
    const config = JSON.parse(commands[0].args[2]);
    assert.equal(config.recognizer, "gigaam");
    assert.equal(config.program, null);
    // Whatever is used is also checked.
    assert.ok(Object.hasOwn(config.files, config.vad));
    assert.ok(
      Object.keys(config.files).some((path) => path.startsWith(config.model)),
    );
    await input.listen({ handsFree: false });
    assert.equal(started.length, 1);
  });

  it("fails loudly when a model is refused or the process ends", async (t) => {
    const refusing = starter(`({ id }, answer) =>
      answer({ id, error: "model_altered", message: "Not the published file" })`);
    const { baseDir } = installed("whisper", "fails");
    const make = (startWorker) => {
      const input = new SpeechInput({
        baseDir,
        recognizer: "whisper",
        startWorker,
      });
      t.after(() => input.close());
      return input;
    };
    await assert.rejects(
      make(refusing.startWorker).listen({ handsFree: true }),
      {
        code: "model_altered",
      },
    );
    const dying = starter(`({ id, op }, answer) =>
      op === "next" ? process.exit(3) : answer({ id })`);
    const input = make(dying.startWorker);
    const { events } = await input.listen({ handsFree: true });
    await assert.rejects(events.next(), { code: "worker_ended" });
    const { program } = JSON.parse(dying.commands[0].args[2]);
    assert.match(program, /whisper-cli\.exe$/);
  });

  it("does not have a recognizer of another name", () => {
    for (const recognizer of ["toString", "", undefined])
      assert.throws(() => new SpeechInput({ baseDir: root, recognizer }), {
        code: "invalid_params",
      });
  });
});

const python = ["python", "python3"].find(
  (name) => spawnSync(name, ["--version"]).status === 0,
);
const WORKER = fileURLToPath(new URL("./stt_worker.py", import.meta.url));

/** Frames are named by how likely they are speech: "9" is, "0" is not. */
const CUTS = `
import json, sys
sys.path.insert(0, sys.argv[1])
import stt_worker as worker
class Vad:
    def reset(self): pass
    def __call__(self, frame): return int(frame) / 10
def run(hands_free, frames, partials=False):
    told = []
    cuts = worker.Utterances(Vad(), hands_free, lambda kind: told.append([kind]),
                             lambda kind, pcm: told.append([kind, pcm.decode()]), partials)
    for frame in frames: cuts.take(frame.encode())
    if cuts.frames: cuts.end()
    return told
print(json.dumps({name: run(*args) for name, args in json.loads(sys.argv[2]).items()}))
`;

describe("the Python worker", {
  skip: (!python || process.platform !== "win32") && "it needs Python, Windows",
}, () => {
  it("cuts speech out of what it hears", () => {
    const quiet = "0".repeat(19);
    const cases = {
      silence: [true, "0".repeat(100)],
      click: [true, `000900${quiet}`],
      speech: [true, `00099999${quiet}`],
      pause: [true, `99990000099${quiet}`],
      two: [true, `999${quiet}00000000000999${quiet}`],
      partial: [true, "9".repeat(20), true],
      held: [false, "00099000"],
      heldInSilence: [false, "0000"],
    };
    const { stdout, stderr } = spawnSync(
      python,
      ["-B", "-c", CUTS, dirname(WORKER), JSON.stringify(cases)],
      { encoding: "utf8" },
    );
    assert.equal(stderr, "");
    const speech = ["speech"];
    assert.deepEqual(JSON.parse(stdout), {
      silence: [],
      click: [],
      // It begins a little before the speech and ends with the pause.
      speech: [speech, ["final", `00099999${quiet}`]],
      pause: [speech, ["final", `99990000099${quiet}`]],
      two: [
        speech,
        ["final", `999${quiet}`],
        speech,
        ["final", `0000000999${quiet}`],
      ],
      partial: [speech, ["partial", "9".repeat(19)], ["final", "9".repeat(20)]],
      held: [speech, ["final", "00099000"]],
      heldInSilence: [["final", ""]],
    });
  });

  it("refuses a model that is not the published one", () => {
    const vad = join(root, "vad.onnx");
    writeFileSync(vad, "not the real one");
    for (const [path, error] of [
      [vad, "model_altered"],
      [join(root, "absent.onnx"), "model_missing"],
    ]) {
      const want = { bytes: 16, sha256: "0".repeat(64) };
      const config = { recognizer: "gigaam", files: { [path]: want } };
      const { stdout } = spawnSync(
        python,
        ["-I", "-B", WORKER, JSON.stringify(config)],
        {
          input: `${JSON.stringify({ id: 1, op: "load", bytes: 0 })}\n`,
          encoding: "utf8",
        },
      );
      assert.equal(JSON.parse(stdout).error, error);
    }
  });
});
