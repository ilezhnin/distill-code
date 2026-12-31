// Runs outside the RPC thread. Only the backend may publish a generation.
import { createReadStream } from "node:fs";
import { lstat, rm } from "node:fs/promises";
import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";

import * as natural from "../backend/tts-qwen-adapter.mjs";
import * as russian from "../backend/tts-silero-adapter.mjs";
import * as compact from "../backend/tts-nano-adapter.mjs";
import { WaveSink } from "../backend/audio-sink.mjs";
import { verifier } from "../backend/worker.mjs";
import { programs } from "./bootstrap.mjs";
import { failure } from "./setup.mjs";
import * as qwen from "./install-qwen-runtime.mjs";
import * as silero from "./install-silero-runtime.mjs";
import * as nano from "./install-nano-runtime.mjs";

const engines = {
  qwen: [qwen, natural, natural.QwenEngine],
  silero: [silero, russian, russian.SileroEngine],
  nano: [nano, compact, compact.NanoEngine],
};

function modelFile(engine, model, name) {
  if (engine === "silero") {
    const item = Object.values(russian.MODELS).find((item) => item.url === model);
    return { url: item.url, path: "models/silero/" + item.file, want: item };
  }
  const url = "https://huggingface.co/" + model.repo + "/resolve/" + model.revision + "/" + name;
  if (engine === "nano")
    return { url, path: "models/kitten-tts-2-nano/" + name, want: model.files[name] };
  const [bytes, sha256] = model.files[name];
  return { url, path: model.folder + "/" + name, want: { bytes, sha256 } };
}

// Never follow a junction out of a cache when importing old model files.
async function regular(root, relative) {
  let path = root;
  for (const part of relative.split("/")) {
    path = join(path, part);
    const stat = await lstat(path).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!stat) return false;
    if (stat.isSymbolicLink()) throw new nano.InstallError("runtime_damaged", "Unexpected link");
  }
  return true;
}

export function modelSource(engine, roots, signal, progress, download = nano.fetchBytes) {
  return async function* fetchFile(model, name) {
    const file = modelFile(engine, model, name);
    signal.throwIfAborted();
    if (engine === "silero" && file.want === russian.MODELS.open) {
      progress("copying-model", 0, file.want.bytes);
      // installFile checks size and SHA-256 before making the copy visible.
      yield* silero.bundledModel(signal);
      return;
    }
    for (const root of new Set(roots)) {
      signal.throwIfAborted();
      if (!(await regular(root, file.path))) continue;
      const path = join(root, file.path);
      progress("checking-model", 0, file.want.bytes);
      try {
        await nano.verifyFile(path, file.want);
      } catch (error) {
        if (error.code === "hash_mismatch" || error.code === "model_missing") continue;
        throw error;
      }
      progress("copying-model", 0, file.want.bytes);
      yield* createReadStream(path, { signal });
      return;
    }
    const names = engine === "qwen"
      ? Object.values(natural.MODELS).flatMap((item) => Object.keys(item.files).map((key) => item.folder + "/" + key))
      : engine === "nano" ? Object.keys(model.files) : [file.path];
    const index = names.indexOf(engine === "nano" ? name : file.path) + 1;
    if (!index) throw new nano.InstallError("stale_pins", "Unknown model file");
    let bytes = 0;
    let next = 0;
    const report = () => progress("downloading-model", bytes, file.want.bytes, index, names.length);
    report();
    for await (const part of download(file.url, signal, file.want.bytes)) {
      bytes += part.length;
      if (bytes === file.want.bytes || Date.now() >= next) {
        report();
        next = Date.now() + 250;
      }
      yield part;
    }
  };
}

async function checkPlayer(engine, signal) {
  const player = new WaveSink({ command: engine.python, verify: engine.verify, rate: engine.sampleRate });
  const cancel = () => void player.close();
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await player.probe();
  } finally {
    signal.removeEventListener("abort", cancel);
    await player.close();
  }
}

async function smoke(Engine, { cacheDir, dataDir }, voice, signal) {
  const engine = new Engine({ baseDir: cacheDir, dataDir });
  const cancel = () => void engine.close();
  signal.throwIfAborted();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    engine.check(voice);
    await checkPlayer(engine, signal);
    signal.throwIfAborted();
    // Qwen warms its CUDA graphs with a full sentence, including for custom
    // speakers. Setup never reads or sends a recording from the library.
    if (engine.prepare) await engine.prepare(voice);
    else {
      let samples = 0;
      for await (const { pcm } of engine.synthesize({ text: "\u0413\u043e\u043b\u043e\u0441 \u0433\u043e\u0442\u043e\u0432.", voice }, { signal }))
        samples += pcm.length;
      if (!samples) throw new nano.InstallError("engine_failed", "No samples");
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    await engine.close();
  }
}

export async function provision(job, signal, progress, {
  run = job.fresh && programs(job.fresh.cacheDir, signal, progress),
  test = smoke,
  download,
} = {}) {
  const { engine, voice, personal, current, fresh, cacheDir, verifyOnly, acceptance } = job;
  const [installer, adapter, Engine] = engines[engine];
  const options = {
    run, personal, staging: fresh?.cacheDir,
    agree: (terms) => acceptance !== undefined && acceptance === terms,
    fetchFile: modelSource(engine, [current.cacheDir, cacheDir], signal, progress, download),
    report: () => progress("model-checked"),
  };
  progress("verifying");
  let chosen = current;
  try {
    const runtime = adapter.runtimeOptions(current.cacheDir, current.dataDir);
    // No Python launch, model additions or receipt repairs on an untrusted tree.
    await verifier(runtime)();
    if (engine !== "qwen") {
      const files = engine === "nano"
        ? Object.keys(compact.MODEL.files).map((name) => "models/kitten-tts-2-nano/" + name)
        : Object.values(russian.MODELS).map(({ file }) => "models/silero/" + file);
      for (const path of files) await regular(current.cacheDir, path);
    }
    if (verifyOnly) {
      // Automatic status is read-only. Check CPU model pins separately as
      // only Qwen includes its models in the format-2 inventory.
      const instance = new Engine({ baseDir: current.cacheDir, dataDir: current.dataDir });
      instance.check(voice);
      if (engine === "nano") {
        for (const [name, want] of Object.entries(compact.MODEL.files))
          await nano.verifyFile(join(current.cacheDir, "models", "kitten-tts-2-nano", name), want);
      } else if (engine === "silero") {
        const model = personal ? russian.MODELS.personal : russian.MODELS.open;
        await nano.verifyFile(russian.modelPathOf(current.cacheDir, model), model);
      }
      progress("testing-voice");
      await checkPlayer(instance, signal);
      return false;
    }
    try {
      await installer.verify({ ...current, ...options });
    } catch (error) {
      if (engine === "qwen" || error.code !== "model_missing") throw error;
      // A compatible CPU runtime can take a missing model without replacing
      // any file or issuing a new receipt.
      await installer.install({ ...current, ...options });
    }
  } catch (error) {
    signal.throwIfAborted();
    if (verifyOnly || !["runtime_damaged", "runtime_altered", "runtime_missing", "model_missing",
      "hash_mismatch", "program_failed"].includes(error.code)) throw error;
    if (engine === "qwen") {
      // Refuse a multi-GB fresh install before downloading on unsupported hardware.
      await new Engine({ baseDir: fresh.cacheDir, dataDir: fresh.dataDir }).probe({ signal });
    }
    chosen = fresh;
    progress("preparing-models");
    await installer.install({ ...fresh, ...options });
    // The private wheel cache and bootstrap executable are no longer needed.
    await rm(join(fresh.cacheDir, "uv_cache_dir"), { recursive: true, force: true });
    await rm(join(fresh.cacheDir, "uv.exe"), { force: true });
  }
  signal.throwIfAborted();
  progress("testing-voice");
  await test(Engine, chosen, voice, signal);
  signal.throwIfAborted();
  return chosen === fresh;
}

if (parentPort && workerData?.voiceSetup) {
  const controller = new AbortController();
  parentPort.once("message", () => controller.abort());
  try {
    const fresh = await provision(workerData.voiceSetup, controller.signal,
      (stage, bytes, total, fileIndex, fileCount) =>
        parentPort.postMessage({ stage, bytes, total, fileIndex, fileCount }));
    parentPort.postMessage({ fresh });
  } catch (error) {
    parentPort.postMessage({ failure: failure(error.code) });
  } finally {
    parentPort.close();
  }
}
