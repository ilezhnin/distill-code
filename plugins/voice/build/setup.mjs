import { createHash, randomUUID } from "node:crypto";
import {
  lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { Worker } from "node:worker_threads";
import { VoiceError } from "../backend/errors.mjs";
import { builtInVoice, readSettings } from "../backend/settings.mjs";
import { ACCEPTED } from "../backend/tts-qwen-adapter.mjs";
import { MODELS, modelPathOf } from "../backend/tts-silero-adapter.mjs";
import * as qwen from "./install-qwen-runtime.mjs";
import * as silero from "./install-silero-runtime.mjs";

const LIMIT_MS = 60 * 60 * 1000;
const invalid = () => new VoiceError("invalid_params", "Choose a valid voice setup action and voice type.");
const damaged = () => new VoiceError("runtime_damaged", "Voice setup files changed. Run Set up voices again.");
const pointer = (data, engine) => join(data, engine + "-active.txt");
const marker = (data, engine) => join(data, engine + "-preparing");
const digest = (data) => createHash("sha256").update(data).digest("hex");
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

function ordinary(path, folder) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (stat.isSymbolicLink() || !(folder ? stat.isDirectory() : stat.isFile() && stat.nlink === 1))
    throw damaged();
  return true;
}

// Pointers and receipts travel with the host's data generation. No path in
// them may choose another root. An absent pointer denotes the 0.6.1 layout.
export function location(cacheDir, dataDir, engine) {
  const file = pointer(dataDir, engine);
  if (!ordinary(file, false)) return { cacheDir, dataDir };
  const name = readFileSync(file, "utf8");
  if (!/^v-[a-zA-Z0-9]{6}$/.test(name)) throw damaged();
  const current = { cacheDir: join(cacheDir, name), dataDir: join(dataDir, name) };
  for (const path of Object.values(current)) ordinary(path, true);
  return current;
}

// Conservative fresh-install estimates including wheels and managed Python.
// Actual transfer depends on which pinned model files already exist.
function offer(engine, personal) {
  const cpu = "Windows x64, CPU";
  const common = " Download size is approximate for an empty cache. Verified files are reused." +
    " Setup may take up to one hour. Downloads use uv (MIT) and CPython (PSF). See setup/THIRD-PARTY.md.";
  if (engine === "qwen") {
    const licence = read("../backend/presets/LICENSE.md");
    const notice = read("../backend/presets/NOTICE.md");
    if (digest(licence) !== ACCEPTED.licence || digest(notice) !== ACCEPTED.notice) throw damaged();
    const acceptance = qwen.termsOf();
    return {
      acceptance,
      terms: acceptance.replace(/^The licence in full: .*$/m, () => licence) + "\nRUAccent: MIT." + common,
      requirements: "Windows x64, NVIDIA with CUDA 13 driver, 6.5 GB free GPU memory, 20 GB free disk.",
      downloadBytes: 9_000_000_000,
    };
  }
  if (engine === "silero") {
    const acceptance = personal ? silero.termsOf(MODELS.personal) : undefined;
    return {
      acceptance,
      terms: "Silero v5 CIS base voices are included (MIT). " + MODELS.open.licenceUrl +
        (acceptance ? "\n" + acceptance : "") + common,
      requirements: cpu + ", 3 GB free disk.",
      downloadBytes: 260_000_000 + (personal ? MODELS.personal.bytes : 0),
    };
  }
  return { terms: "KittenTTS 2 Nano: Apache-2.0." + common,
    requirements: cpu + ", 1 GB free disk.", downloadBytes: 200_000_000 };
}

// Reduce both installer and subprocess errors before they leave the worker.
export function failure(code) {
  let reason = "unavailable";
  if (["download_failed", "program_network"].includes(code)) reason = "network";
  if (["ENOSPC", "EACCES", "EPERM", "EROFS", "cleanup_failed", "cache_missing"].includes(code)) reason = "storage";
  if (["unsupported_platform", "gpu_missing", "gpu_memory_low", "player_unavailable", "player_hung"].includes(code))
    reason = "hardware";
  if (["runtime_damaged", "runtime_missing", "runtime_altered", "model_missing",
    "model_altered", "hash_mismatch", "stale_pins", "receipt_refused"].includes(code)) reason = "integrity";
  if (code === "cancelled" || code === "timeout") reason = "interrupted";
  return { state: "failed", reason };
}

function progress(token, { stage, bytes, total, fileIndex, fileCount }) {
  const state = "preparing";
  if (stage === "downloading-model")
    return { state, token, stage: "downloading", downloadKind: "model", fileIndex, fileCount,
      percent: Math.min(100, Math.floor(bytes * 100 / total)) };
  if (stage === "downloading-uv") return { state, token, stage: "downloading", downloadKind: "runtime" };
  if (stage.startsWith("installing") || stage === "copying-model") return { state, token, stage: "installing" };
  if (stage === "testing-voice") return { state, token, stage: "checking" };
  return { state, token, stage: "verifying" };
}

function freshFolders(cacheDir, dataDir) {
  const folder = mkdtempSync(join(cacheDir, "v-"));
  const data = join(dataDir, basename(folder));
  try {
    mkdirSync(data);
    return { cacheDir: folder, dataDir: data };
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    throw error;
  }
}

const pending = (dir) => join(dir, ".voice-pending");
const claimPattern = /^\.voice-setup-([1-9]\d{0,9})-(v-[a-zA-Z0-9]{6})-([a-f0-9]{32})$/;
const removeTree = (path) => rm(path, { recursive: true, force: true, maxRetries: 2 });

// Announce before listing. Concurrent writers may both back off, but cannot
// both pass. A PID that was reused or cannot be checked is still busy.
function claim(cacheDir, dataDir, fresh) {
  const name = basename(fresh.cacheDir);
  const key = `.voice-setup-${process.pid}-${name}-${randomUUID().replaceAll("-", "")}`;
  const file = join(cacheDir, key);
  const owner = digest(dataDir);
  writeFileSync(file, owner, { flag: "wx", flush: true });
  try {
    const abandoned = [];
    for (const other of readdirSync(cacheDir)) {
      const match = claimPattern.exec(other);
      if (!match || other === key) continue;
      try {
        process.kill(Number(match[1]), 0);
        throw new VoiceError("setup_busy", "Another voice setup is running.");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
      const path = join(cacheDir, other);
      if (ordinary(path, false) && readFileSync(path, "utf8") === owner)
        abandoned.push({ path, key: other, name: match[2] });
    }
    return { file, key, abandoned };
  } catch (error) {
    rmSync(file);
    throw error;
  }
}

// Only reclaim a pair created for this data root, never a copied rollback
// marker, an unmarked legacy folder or a generation eligible for publication.
async function recover(cacheDir, dataDir, abandoned) {
  for (const { path, key, name } of abandoned) {
    const dirs = [join(cacheDir, name), join(dataDir, name)];
    const selected = ["nano", "qwen", "silero"].some((engine) =>
      basename(location(cacheDir, dataDir, engine).cacheDir).toLowerCase() === name.toLowerCase());
    if (!selected && dirs.every((dir) => ordinary(dir, true) && ordinary(pending(dir), false) &&
      readFileSync(pending(dir), "utf8") === key)) {
      for (const dir of dirs) await removeTree(dir);
    }
    rmSync(path);
  }
}

// One activation, one worker, at most one outstanding offer per selector.
// The host reviews the offer again on retry. Polls never initiate a download.
export function createSetup(manifest, cacheDir, dataDir, publish, limit = LIMIT_MS) {
  const offers = new Map();
  let last;
  let running;

  function cancel(reason = "cancelled") {
    if (running && !running.reason && !running.publishing) {
      running.reason = reason;
      last.result = { state: "preparing", stage: "cancelling", token: last.token };
      const { worker } = running;
      if (worker) {
        worker.postMessage("cancel");
        running.kill = setTimeout(() => void worker.terminate(), 3000);
      }
    }
    return running?.done;
  }

  async function finish(job, result) {
    clearTimeout(job.timer);
    clearTimeout(job.kill);
    job.publishing = true;
    const { fresh, engine } = job;
    let failed = job.reason ? failure(job.reason) : result?.failure;
    let keep = false;
    try {
      if (!failed && typeof result?.fresh !== "boolean") failed = failure("setup_failed");
      if (!failed && result.fresh) {
        const target = pointer(dataDir, engine);
        const name = basename(fresh.cacheDir);
        const part = join(fresh.dataDir, "pointer.part");
        writeFileSync(part, name, { flag: "wx", flush: true });
        // Disarm recovery before any other host generation can inherit the pointer.
        for (const dir of Object.values(fresh)) rmSync(pending(dir));
        renameSync(part, target);
        keep = true;
      }
      if (!failed) await publish(job.selected, keep);
    } catch (error) {
      failed = failure(error.code);
    } finally {
      if (job.marked) {
        try {
          rmSync(marker(dataDir, engine));
        } catch (error) {
          failed ??= failure(error.code ?? "cleanup_failed");
        }
      }
      if (fresh && !keep) {
        for (const path of Object.values(fresh)) {
          try {
            await removeTree(path);
          } catch {
            failed ??= failure("cleanup_failed");
          }
        }
      }
      if (job.claim) {
        try {
          rmSync(job.claim.file);
        } catch {
          failed ??= failure("cleanup_failed");
        }
      }
      if (!failed) last.checkedUntil = Date.now() + 5000;
      // Keep only the public stage. Never echo a run token, URL or process output.
      const { stage, downloadKind } = last.result;
      last.result = failed
        ? { ...failed, stage, ...(downloadKind && { downloadKind }) }
        : { state: "ready" };
      running = undefined;
    }
  }

  function launch(target, verifyOnly, acceptance) {
    const { engine, current, voice, personal, id } = target;
    const token = randomUUID();
    let fresh;
    let lease;
    if (!verifyOnly) {
      try {
        fresh = freshFolders(cacheDir, dataDir);
        lease = claim(cacheDir, dataDir, fresh);
      } catch (error) {
        if (fresh) for (const folder of Object.values(fresh)) rmSync(folder, { recursive: true });
        return failure(error.code);
      }
    }
    const voiceSetup = { engine, voice, personal, current, fresh, cacheDir, verifyOnly, acceptance };
    last = { id, token, result: { state: "preparing", token, stage: "verifying" } };
    const job = { engine, fresh, selected: target.selected, claim: lease };
    running = job;
    job.timer = setTimeout(() => cancel("timeout"), limit);
    job.done = start().catch((error) => finish(job, { failure: failure(error.code) }));
    return last.result;

    async function start() {
      if (!verifyOnly) {
        for (const dir of Object.values(fresh))
          writeFileSync(pending(dir), lease.key, { flag: "wx", flush: true });
        const file = marker(dataDir, engine);
        if (!ordinary(file, false)) writeFileSync(file, "", { flag: "wx", flush: true });
        job.marked = true;
        await recover(cacheDir, dataDir, lease.abandoned);
        if (job.reason) return finish(job);
      }
      const worker = new Worker(new URL("./provision.mjs", import.meta.url), { workerData: { voiceSetup } });
      job.worker = worker;
      let result;
      worker.on("message", (message) => {
        if (!message.stage) result = message;
        else if (!job.reason) last.result = progress(token, message);
      });
      worker.on("error", () => { result = { failure: failure("setup_failed") }; });
      return new Promise((resolve) => worker.once("exit", (code) =>
        resolve(finish(job, code ? undefined : result))));
    }
  }

  function invoke(args, settings) {
    if (!args || typeof args !== "object" || Array.isArray(args) ||
        Object.keys(args).some((k) => !["op", "key", "value", "token"].includes(k))) throw invalid();
    const { op, key, value, token } = args;
    if (!["status", "review", "start", "cancel"].includes(op) ||
        !["engine", "sileroVoice", "qwenVoice", "voice"].includes(key) || typeof value !== "string" ||
        (token !== undefined && (typeof token !== "string" || !token || token.length > 128))) throw invalid();
    const selected = readSettings(manifest, { ...settings, [key]: value });
    const { engine } = selected;
    if (key !== "engine" && key !== { silero: "sileroVoice", qwen: "qwenVoice", nano: "voice" }[engine])
      throw invalid();
    const voice = builtInVoice(selected);
    const personal = engine === "silero" && MODELS.personal.voices.includes(voice.name);
    const id = JSON.stringify([engine, voice.name]);
    if (op === "cancel" || (op === "status" && token !== undefined)) {
      if (!last || last.token !== token || last.id !== id) return failure("cancelled");
      if (op === "cancel") void cancel();
      return last.result;
    }
    if (running) return last.id === id && op === "status" ? last.result : failure("setup_busy");
    if (!cacheDir || cacheDir === dataDir || !ordinary(cacheDir, true) || !ordinary(dataDir, true))
      return failure("cache_missing");
    const current = location(cacheDir, dataDir, engine);
    if (op === "status" && ordinary(marker(dataDir, engine), false)) return failure("cancelled");
    const target = { engine, voice, personal, id, current, selected };
    const needsPersonal = personal && !ordinary(modelPathOf(current.cacheDir, MODELS.personal), false);
    if (op === "status" && !needsPersonal && ordinary(join(current.dataDir, engine + "-receipt.json"), false))
      return launch(target, true);
    const { acceptance, ...shown } = offer(engine, personal);
    const bound = digest(JSON.stringify([key, value, id, settings, shown]));
    if (op === "start") {
      const pending = offers.get(key);
      if (!pending || pending.token !== token || pending.bound !== bound || Date.now() > pending.until)
        throw new VoiceError("licence_required", "Review and accept the terms for the selected voice.");
      offers.clear();
      return launch(target, false, acceptance);
    }
    const nonce = randomUUID();
    offers.set(key, { token: nonce, bound, until: Date.now() + 10 * 60_000 });
    return { state: "installed", token: nonce, ...shown };
  }

  // The host saves a pending selection immediately after readiness. Its
  // five-second settings RPC can consume this player probe once. Launches
  // still require a full, independent verification on every new process.
  function takePlayerCheck(settings) {
    if (!last?.checkedUntil || Date.now() > last.checkedUntil ||
        last.id !== JSON.stringify([settings.engine, builtInVoice(settings).name])) return false;
    delete last.checkedUntil;
    return true;
  }

  return { invoke, takePlayerCheck, close: () => cancel() };
}
