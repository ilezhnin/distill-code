import assert from "node:assert/strict";
import { ChildProcess, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { pathToFileURL } from "node:url";

import { startBackend, until } from "../backend/testing/host.mjs";
import { wav } from "../backend/testing/wav.mjs";
import { SpeakerLibrary } from "../src/library/library.mjs";
import { MODELS } from "../backend/tts-silero-adapter.mjs";
import { createSetup, location } from "./setup.mjs";
import { modelSource } from "./provision.mjs";
import { fetchBytes, installFile, runProgram } from "./install-nano-runtime.mjs";
import { pack, verifyPackage } from "./pack.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "voice-upgrade-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = () => mkdtempSync(join(root, "v-"));
  const unpack = (files) => {
    const path = folder();
    for (const [name, data] of files) {
      mkdirSync(dirname(join(path, name)), { recursive: true });
      writeFileSync(join(path, name), data);
    }
    return join(path, "backend");
  };
  return { folder, unpack, cacheDir: folder(), dataDir: folder() };
}

it("answers initialize before loading playback and reports only safe failure stages after cancellation", {
  timeout: 60_000,
}, async (t) => {
  const { folder, unpack, cacheDir, dataDir } = fixture(t);
  const { files } = pack({ outDir: folder() });
  // Instrument only the unpacked test copy. Fail inside the real provisioning
  // thread without starting Python, contacting a server or changing a receipt.
  const marker = join(dataDir, "loaded");
  const player = "backend/audio-sink.mjs";
  files.set(player, Buffer.from(files.get(player) +
    `\nimport { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "loaded");`));
  const worker = "backend/setup/provision.mjs";
  const source = files.get(worker).toString();
  const start = '  progress("verifying");';
  assert.ok(source.includes(start));
  files.set(worker, Buffer.from(source.replace(start, `
    if (job.voice.name === "ru_dmitriy") {
      signal.throwIfAborted();
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      signal.throwIfAborted();
    }
    if (job.engine === "nano") {
      progress("downloading-uv");
      throw Object.assign(new Error("private URL"), { code: "download_failed" });
    }
    progress("testing-voice");
    throw Object.assign(new Error("private path"), { code: job.personal ? "player_hung" : "private code" });
  `)));
  const entry = join(unpack(files), "index.mjs");
  const begin = performance.now();
  const { host, child, exited } = startBackend(entry);
  try {
    const hello = await host.request("initialize", { hostApi: "1.5", cacheDir, dataDir, settings: selected });
    t.diagnostic(`initialize ${hello.version} ${Math.round(performance.now() - begin)} ms`);
    assert.equal(existsSync(marker), false);
    await host.request("activate");
    assert.ok(existsSync(marker));
    for (const [key, value, expected] of [
      ["sileroVoice", "ru_dmitriy", { stage: "cancelling", reason: "interrupted" }],
      ["engine", "silero", { stage: "checking", reason: "unavailable" }],
      ["sileroVoice", "xenia", { stage: "checking", reason: "hardware" }],
      ["engine", "nano", { stage: "downloading", downloadKind: "runtime", reason: "network" }],
    ]) {
      const ask = (op, token) => host.request("command.invoke", {
        command: "voice-setup", args: { key, value, op, token },
      });
      const offer = await ask("review");
      const run = await ask("start", offer.token);
      assert.equal(run.state, "preparing");
      if (expected.stage === "cancelling") await ask("cancel", run.token);
      let result;
      do {
        await new Promise((resolve) => setTimeout(resolve, 20));
        result = await ask("status", run.token);
      } while (result.state === "preparing");
      assert.deepEqual(result, { state: "failed", ...expected });
      assert.deepEqual(readdirSync(cacheDir), []);
      assert.deepEqual(readdirSync(dataDir), ["loaded"]);
    }
    await host.request("deactivate");
    assert.equal(await exited, 0);
  } finally {
    child.kill();
    await exited;
  }
});

it("says which speaker is missing for the voice from the library, and never that setup is unavailable", {
  timeout: 60_000,
}, async (t) => {
  const { folder, unpack, cacheDir, dataDir } = fixture(t);
  const { files } = pack({ outDir: folder() });
  // The natural voices count as installed in the unpacked test copy. All that
  // looks at speakers is the code of the package.
  const change = (path, from, to) => {
    const text = files.get(path).toString();
    assert.equal(text.split(from).length, 2, path);
    files.set(path, Buffer.from(text.replace(from, to)));
  };
  change("backend/tts-qwen-adapter.mjs", "checkReceipt(this.#baseDir, this.#dataDir, this.#required);", "");
  change("backend/tts-qwen-adapter.mjs", "await this.#freeMemory({ signal });", "8192;");
  change("backend/audio-sink.mjs", "return this.#open(true, this.#rate);", "return Promise.resolve();");
  change("backend/setup/provision.mjs", '  progress("verifying");', "  return false;");
  writeFileSync(join(dataDir, "qwen-receipt.json"), "{}");
  const settings = { engine: "qwen", qwenVoice: "masha-lively" };
  const { host, child, exited } = startBackend(join(unpack(files), "index.mjs"));
  try {
    await host.request("initialize", { hostApi: "1.7", cacheDir, dataDir, settings });
    assert.deepEqual(await host.request("activate"), { engine: { ready: true } });
    const run = (command, args) => host.request("command.invoke", { command, args });
    const choice = { key: "qwenVoice", value: "custom" };
    const prepare = async () => {
      let result = await run("voice-setup", { ...choice, op: "status" });
      const { token } = result;
      while (result.state === "preparing") {
        await new Promise((resolve) => setTimeout(resolve, 20));
        result = await run("voice-setup", { ...choice, op: "status", token });
      }
      return result;
    };
    const save = () => host.request("settings.check", choice);
    const { options: none } = await run("speaker-options");
    assert.deepEqual(none, []);
    assert.deepEqual(await prepare(), { state: "ready" });
    await assert.rejects(save(), (error) => {
      assert.equal(error.data.code, "no_speaker");
      assert.match(error.message, /Default speaker/);
      assert.match(error.message, /Speakers tab/);
      return true;
    });
    const { speaker } = await run("speaker-add", { name: "Reader" });
    await run("speaker-bind", { speaker, to: "default" });
    await assert.rejects(save(), (error) => error.data.code === "absent-neutral");
    const path = join(folder(), "sample.wav");
    writeFileSync(path, wav(440));
    await run("clip-import", { speaker, emotion: "neutral", transcript: "Hello", path, gainDb: 0 });
    // The host asks again by itself once a speaker is chosen.
    assert.deepEqual(await prepare(), { state: "ready" });
    assert.equal(await save(), null);
    await host.request("deactivate");
    assert.equal(await exited, 0);
  } finally {
    child.kill();
    await exited;
  }
});

it("offers setup after the 0.6.0 to 0.6.1 runtime_missing upgrade", async (t) => {
  const { folder, unpack, cacheDir, dataDir } = fixture(t);
  const scripts = join(cacheDir, "silero-runtime", "Scripts");
  const models = join(cacheDir, "models", "silero");
  mkdirSync(scripts, { recursive: true });
  mkdirSync(models, { recursive: true });
  const legacy = join(scripts, "python.exe");
  writeFileSync(legacy, "legacy");
  writeFileSync(join(models, MODELS.open.file), "legacy model");
  const library = SpeakerLibrary.open(dataDir);
  const speaker = library.addSpeaker("Reader");
  library.bind("chat:demo", speaker);
  const clips = ["neutral", "warm"].map((emotion, i) =>
    library.addClip(speaker, { emotion, transcript: "Hello", wav: wav(440 + i), gainDb: -3 + i }));
  const state = () => readFileSync(join(dataDir, "state.json"));
  const before = state();
  const settings = { engine: "silero", qwenVoice: "custom" };
  async function activate(files, inspect) {
    const entry = join(unpack(files), "index.mjs");
    const start = performance.now();
    const { host, child, exited } = startBackend(entry);
    try {
      const { version } = await host.request("initialize", { hostApi: "1.5", cacheDir, dataDir, settings });
      const initialized = performance.now();
      const { engine } = await host.request("activate");
      const activated = performance.now();
      t.diagnostic(`${version} initialize ${Math.round(initialized - start)} ms, activate ${Math.round(activated - initialized)} ms`);
      assert.ok(initialized - start < 20_000 && activated - initialized < 20_000);
      t.diagnostic(version + " activation: " + engine.code);
      assert.equal(engine.code, "runtime_missing");
      if (inspect) await inspect((args) => host.request("command.invoke", { command: "voice-setup", args }));
      await host.request("deactivate");
      assert.equal(await exited, 0);
    } finally {
      child.kill();
      await exited;
    }
  }
  const archives = process.env.FLOCK_VOICE_RELEASES;
  if (archives) {
    const release = (v) => verifyPackage(readFileSync(join(archives, "voice-" + v + ".flockplugin")));
    const old = unpack(release("0.6.0"));
    const { SileroEngine } = await import(pathToFileURL(join(old, "tts-silero-adapter.mjs")));
    new SileroEngine({ baseDir: cacheDir }).check({ name: "ru_ekaterina" });
    t.diagnostic("0.6.0 Silero layout check passed");
    await activate(release("0.6.1"));
  }
  await activate(pack({ outDir: folder() }).files, async (setup) => {
    const status = await setup({ op: "status", key: "engine", value: "silero" });
    assert.equal(status.state, "installed");
    assert.match(status.terms, /Silero/);
    const natural = await setup({ op: "review", key: "engine", value: "qwen" });
    assert.match(natural.terms, /OpenRAIL/);
    assert.doesNotMatch(natural.terms, /[A-Z]:\\/i);
    await assert.rejects(setup({ op: "start", key: "engine", value: "qwen", token: status.token }),
      (error) => error.data.code === "licence_required");
  });
  assert.equal(readFileSync(legacy, "utf8"), "legacy");
  assert.deepEqual(state(), before);
  for (const clip of clips) assert.ok(library.isIntact(clip));
});

for (const [engine, label] of [["nano", "Compact"], ["silero", "Silero"]])
it("installs " + label + " from the archive without Python or uv on PATH", {
  skip: process.env.FLOCK_VOICE_DOWNLOAD !== engine, timeout: 900000,
}, async (t) => {
  const { folder, unpack, cacheDir, dataDir } = fixture(t);
  assert.deepEqual(readdirSync(cacheDir), []);
  assert.deepEqual(readdirSync(dataDir), []);
  t.diagnostic("Empty cache and data, no preloaded files");
  const entry = join(unpack(pack({ outDir: folder() }).files), "index.mjs");
  const before = process.env.PATH;
  process.env.PATH = "";
  const { host, child, exited } = startBackend(entry);
  process.env.PATH = before;
  try {
    // Exercise the pending selector path: the host only saves after ready.
    const settings = { engine: engine === "nano" ? "silero" : "nano" };
    await host.request("initialize", { hostApi: "1.5", dataDir, cacheDir, settings });
    assert.equal((await host.request("activate")).engine.code, "runtime_missing");
    const setup = (op, token) => host.request("command.invoke", {
      command: "voice-setup", args: { op, key: "engine", value: engine, token },
    });
    const first = await setup("start", (await setup("review")).token);
    let cancelled = await setup("cancel", first.token);
    while (cancelled.state === "preparing") {
      await new Promise((resolve) => setTimeout(resolve, 100));
      cancelled = await setup("status", first.token);
    }
    assert.deepEqual(cancelled, { state: "failed", stage: "cancelling", reason: "interrupted" });
    assert.deepEqual(readdirSync(cacheDir), []);
    assert.deepEqual(readdirSync(dataDir), []);
    t.diagnostic("Cancellation left the cache and data empty. Reviewing again.");
    let previous;
    for (const action of ["start", "start", "verify"]) {
      let result = action === "verify" ? await setup("status") : await setup("start", (await setup("review")).token);
      assert.equal(result.state, "preparing");
      let stage;
      while (result.state === "preparing") {
        assert.equal(await host.request("ping"), null);
        if (stage !== result.stage) {
          stage = result.stage;
          t.diagnostic(action + " " + stage);
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
        result = await setup("status", result.token);
      }
      t.diagnostic(JSON.stringify(result));
      assert.equal(result.state, "ready");
      const current = readFileSync(join(dataDir, engine + "-active.txt"), "utf8");
      if (engine === "silero") {
        const bytes = readFileSync(join(cacheDir, current, "models", "silero", MODELS.open.file));
        const hash = createHash("sha256").update(bytes).digest("hex");
        assert.equal(hash, MODELS.open.sha256);
        t.diagnostic(`Silero ${bytes.length} bytes SHA256 ${hash}`);
      }
      if (previous) assert.equal(current, previous);
      else {
        const choice = { key: "engine", value: engine };
        const start = Date.now();
        await host.request("settings.check", choice);
        assert.ok(Date.now() - start < 5000);
        await host.notify("settings.changed", choice);
        t.diagnostic("Saved verified selection within the host deadline");
      }
      assert.ok(current.startsWith("v-"));
      previous = current;
    }
    await host.request("deactivate");
    assert.equal(await exited, 0);
  } finally {
    child.kill();
    await exited;
  }
});

const manifest = JSON.parse(readFileSync(new URL("../plugin.json", import.meta.url)));
const selected = { engine: "silero", sileroVoice: "ru_vika", qwenVoice: "custom" };

it("packs a fieldless host setup command and every pinned installer dependency", (t) => {
  const { files } = pack({ outDir: fixture(t).folder() });
  assert.equal(JSON.parse(files.get("plugin.json")).minApp, "0.6.5");
  const fields = manifest.contributes["settings.schema"][0].fields;
  const command = manifest.contributes.command.find(({ id }) => id === "voice-setup");
  assert.equal(command.fields, undefined);
  assert.equal(command.requiresChatOn, undefined);
  assert.deepEqual(fields.filter((f) => f.setupCommand === command.id).map((f) => f.key),
    ["engine", "qwenVoice", "sileroVoice", "voice"]);
  for (const engine of ["nano", "silero", "qwen"]) {
    for (const path of ["install-" + engine + "-runtime.mjs", engine + "-requirements.lock.txt"]) {
      const packed = files.get("backend/setup/" + path);
      assert.ok(packed);
      if (path.endsWith(".txt"))
        assert.deepEqual(packed, readFileSync(new URL(path, import.meta.url)));
    }
  }
  for (const name of ["setup.mjs", "provision.mjs", "bootstrap.mjs", "THIRD-PARTY.md"])
    assert.ok(files.has("backend/setup/" + name));
});

it("binds consent to the activation, exact choice and terms without automatic installs", (t) => {
  const { cacheDir, dataDir } = fixture(t);
  const first = createSetup(manifest, cacheDir, dataDir, assert.fail);
  const next = createSetup(manifest, cacheDir, dataDir, assert.fail);
  for (const [key, engine, value] of [["qwenVoice", "qwen", "sveta"], ["voice", "nano", "olga"]]) {
    const request = { op: "status", key, value };
    assert.throws(() => first.invoke(request, selected), { code: "invalid_params" });
    assert.equal(first.invoke(request, { ...selected, engine }).state, "installed");
  }
  for (const [key, value, notice] of [
    ["engine", "qwen", /OpenRAIL/], ["sileroVoice", "xenia", /CC BY-NC-SA/],
    ["engine", "nano", /Apache-2.0/], ["engine", "silero", /MIT/],
  ]) {
    const request = { key, value };
    const offer = first.invoke({ ...request, op: "status" }, selected);
    assert.equal(offer.state, "installed");
    assert.match(offer.terms, notice);
    assert.ok(offer.terms.length <= 8192 && offer.requirements.length <= 512 && offer.downloadBytes > 0);
    assert.doesNotMatch(offer.terms, /[A-Z]:\\/i);
    const start = { ...request, op: "start", token: offer.token };
    const refused = { code: "licence_required" };
    assert.throws(() => first.invoke({ ...start, token: undefined }, selected), refused);
    assert.throws(() => first.invoke({ ...start, value: key === "sileroVoice" ? "baya" :
      value === "nano" ? "silero" : "nano" }, selected), refused);
    assert.throws(() => next.invoke(start, selected), refused);
    const review = first.invoke({ ...request, op: "review" }, selected);
    assert.notEqual(offer.token, review.token);
    assert.throws(() => first.invoke(start, selected), refused);
  }
  assert.throws(() => first.invoke({ op: "start", key: "engine", value: "unknown" }, selected),
    { code: "invalid_params" });
  assert.deepEqual(readdirSync(cacheDir), []);
  assert.deepEqual(readdirSync(dataDir), []);
});

it("puts everything that binds before the operator when the natural voices are set up", (t) => {
  // The settings repeat none of it beside the picker, so nothing may be missing here.
  const { cacheDir, dataDir } = fixture(t);
  const setup = createSetup(manifest, cacheDir, dataDir, assert.fail);
  for (const [key, value] of [["engine", "qwen"], ["qwenVoice", "sveta"]]) {
    const { terms } = setup.invoke({ op: "review", key, value }, { ...selected, engine: "qwen" });
    for (const name of ["LICENSE.md", "NOTICE.md"])
      assert.ok(terms.includes(readFileSync(new URL("../backend/presets/" + name, import.meta.url), "utf8")), name);
    assert.match(terms, /published under Apache-2\.0\./);
    assert.match(terms, /training texts comes from a collection without a stated licence, and asks to check this before commercial use\./);
  }
});

it("reports an interrupted installation on restart and lets the operator review it", (t) => {
  const { cacheDir, dataDir } = fixture(t);
  const marker = join(dataDir, "silero-preparing");
  writeFileSync(marker, "");
  const setup = createSetup(manifest, cacheDir, dataDir, assert.fail);
  const ask = (op) => setup.invoke({ op, key: "engine", value: "silero" }, selected);
  assert.deepEqual(ask("status"), { state: "failed", reason: "interrupted" });
  assert.equal(ask("review").state, "installed");
  assert.deepEqual(readdirSync(cacheDir), []);
  assert.equal(readFileSync(marker, "utf8"), "");
});

it("checks stale receipts off the RPC thread, isolates cancellation and allows review", async (t) => {
  const { cacheDir, dataDir } = fixture(t);
  const setup = createSetup(manifest, cacheDir, dataDir, assert.fail);
  t.after(() => setup.close());
  const file = join(dataDir, "silero-receipt.json");
  writeFileSync(file, "stale");
  const ask = (op, token) => setup.invoke({ op, key: "engine", value: "silero", token }, selected);
  const check = ask("status");
  assert.equal(check.state, "preparing");
  assert.equal(ask("cancel", "not-the-run").reason, "interrupted");
  assert.equal(ask("cancel", check.token).stage, "cancelling");
  await until(() => ask("status", check.token).state === "failed", "cancel");
  assert.equal(ask("status", check.token).reason, "interrupted");
  const second = ask("status");
  assert.notEqual(second.token, check.token);
  assert.equal(ask("cancel", check.token).reason, "interrupted");
  await until(() => ask("status", second.token).state === "failed", "integrity failure");
  assert.deepEqual(ask("status", second.token), { state: "failed", stage: "verifying", reason: "integrity" });
  assert.equal(ask("review").state, "installed");
  assert.equal(readFileSync(file, "utf8"), "stale");
  assert.deepEqual(readdirSync(cacheDir), []);
  const limited = createSetup(manifest, cacheDir, dataDir, assert.fail, 1);
  const status = { op: "status", key: "engine", value: "silero" };
  status.token = limited.invoke(status, selected).token;
  await until(() => limited.invoke(status, selected).reason === "interrupted", "setup deadline");
  await limited.close();
});

it("waits for installer process and pipe closure before cancellation can remove staging", async (t) => {
  const spawn = ChildProcess.prototype.spawn;
  let closed = false;
  t.mock.method(ChildProcess.prototype, "spawn", function (options) {
    this.once("close", () => { closed = true; });
    return spawn.call(this, options);
  });
  const controller = new AbortController();
  const work = runProgram(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { signal: controller.signal });
  controller.abort();
  await assert.rejects(work, { name: "AbortError" });
  assert.ok(closed);
});

it("reuses only pinned model bytes and removes an interrupted download before retry", async (t) => {
  const { cacheDir, folder } = fixture(t);
  const bytes = Buffer.from("published");
  const want = { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  const model = { repo: "example", revision: "fixed", files: { weights: want } };
  const dir = join(cacheDir, "models", "kitten-tts-2-nano");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "weights");
  const target = join(folder(), "weights");
  writeFileSync(path, "corrupted");
  let fetches = 0;
  async function* fetch() {
    fetches++;
    yield bytes.subarray(0, 3);
    if (fetches === 1) throw new Error("interrupted");
    yield bytes.subarray(3);
  }
  const source = modelSource("nano", [cacheDir], new AbortController().signal, () => {}, fetch);
  const install = () => installFile(target, source(model, "weights"), want);
  await assert.rejects(install(), /interrupted/);
  assert.deepEqual(readdirSync(dirname(target)), []);
  await install();
  assert.deepEqual(readFileSync(target), bytes);
  assert.equal(readFileSync(path, "utf8"), "corrupted");
  writeFileSync(path, bytes);
  await installFile(join(folder(), "copy"), source(model, "weights"), want);
  assert.equal(fetches, 2);
});

it("keeps the active generation local and independent of a rollback data copy", (t) => {
  const { cacheDir, dataDir, folder } = fixture(t);
  const rollback = folder();
  const pointer = join(dataDir, "qwen-active.txt");
  writeFileSync(pointer, "../other");
  assert.throws(() => location(cacheDir, dataDir, "qwen"), { code: "runtime_damaged" });
  writeFileSync(pointer, "v-ABC123");
  assert.equal(location(cacheDir, dataDir, "qwen").cacheDir, join(cacheDir, "v-ABC123"));
  assert.deepEqual(location(cacheDir, rollback, "qwen"), { cacheDir, dataDir: rollback });
  assert.deepEqual(location(cacheDir, dataDir, "nano"), { cacheDir, dataDir });
});

it("numbers model transfers across files instead of resetting an unlabeled percentage", async (t) => {
  const { cacheDir } = fixture(t);
  const files = { a: { bytes: 4 }, b: { bytes: 6 } };
  const events = [];
  const source = modelSource("nano", [cacheDir], new AbortController().signal,
    (stage, bytes, total, fileIndex, fileCount) => events.push([stage, bytes, total, fileIndex, fileCount]),
    async function* (url) { yield Buffer.alloc(files[url.at(-1)].bytes); });
  for (const name of Object.keys(files)) {
    for await (const _ of source({ repo: "example", revision: "fixed", files }, name));
  }
  t.diagnostic(JSON.stringify(events));
  assert.deepEqual(events, [
    ["downloading-model", 0, 4, 1, 2], ["downloading-model", 4, 4, 1, 2],
    ["downloading-model", 0, 6, 2, 2], ["downloading-model", 6, 6, 2, 2],
  ]);
});

it("resumes an interrupted file, checks the full pin and bounds retries", async (t) => {
  const { cacheDir } = fixture(t);
  const path = join(cacheDir, "model");
  const want = { bytes: 6, sha256: createHash("sha256").update("abcdef").digest("hex") };
  const requests = [];
  const mock = t.mock.method(globalThis, "fetch", async (_, { headers }) => {
    requests.push(headers.Range);
    return requests.length === 1 ? new Response("abc") :
      new Response("def", { status: 206, headers: { "Content-Range": "bytes 3-5/6" } });
  });
  const install = (signal) => installFile(path, fetchBytes("https://example.invalid", signal, want.bytes), want);
  await install();
  assert.deepEqual(requests, [undefined, "bytes=3-"]);
  assert.equal(readFileSync(path, "utf8"), "abcdef");
  mock.mock.mockImplementation(async () => new Response("abcdef".toUpperCase()));
  await assert.rejects(install(), { code: "hash_mismatch" });
  assert.equal(mock.mock.callCount(), 3);
  mock.mock.mockImplementation(async () => new Response(null, { status: 503 }));
  await assert.rejects(install(), { code: "download_failed" });
  assert.equal(mock.mock.callCount(), 6);
  const controller = new AbortController();
  mock.mock.mockImplementation(async () => {
    setImmediate(() => controller.abort());
    throw new TypeError("disconnected");
  });
  await assert.rejects(install(controller.signal), { name: "AbortError" });
  assert.equal(mock.mock.callCount(), 7);
  assert.deepEqual(readdirSync(cacheDir), ["model"]);
  assert.equal(readFileSync(path, "utf8"), "abcdef");
});

it("refuses a concurrent writer sharing the cache, even with separate data", async (t) => {
  const { cacheDir, dataDir, folder } = fixture(t);
  const launch = (data) => {
    const setup = createSetup(manifest, cacheDir, data, assert.fail);
    t.after(() => setup.close());
    const request = { key: "engine", value: "silero" };
    const offer = setup.invoke({ ...request, op: "review" }, selected);
    const result = setup.invoke({ ...request, op: "start", token: offer.token }, selected);
    return { setup, result };
  };
  const first = launch(dataDir);
  assert.equal(first.result.state, "preparing");
  const second = launch(folder());
  assert.equal(second.result.state, "failed");
  await first.setup.close();
  assert.deepEqual(readdirSync(cacheDir), []);
});

it("reclaims a crashed writer's partial files on consent, preserving shared and selected generations", async (t) => {
  const { cacheDir, dataDir, folder } = fixture(t);
  const rollback = folder();
  const crash = (data) => {
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { createSetup } from "${new URL("./setup.mjs", import.meta.url)}";
      import { readdirSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      const [cache, data] = process.argv.slice(1);
      const setup = createSetup(${JSON.stringify(manifest)}, cache, data, () => {});
      const ask = (op, token) => setup.invoke({ op, token, key: "engine", value: "silero" }, ${JSON.stringify(selected)});
      if (ask("start", ask("review").token).state !== "preparing") process.exit(2);
      const claim = readdirSync(cache).find(name => name.startsWith(".voice-setup-" + process.pid + "-"));
      const name = claim.match(/v-[A-Za-z0-9]{6}/)[0];
      writeFileSync(join(cache, name, "uv.whl.crash.part"), "unfinished");
      writeFileSync(join(data, name, "pointer.part"), name);
      process.stdout.write(name);
      process.exit(42);
    `, cacheDir, data], { encoding: "utf8", windowsHide: true, timeout: 5000 });
    assert.equal(result.status, 42, result.stderr);
    return result.stdout;
  };
  const shared = crash(rollback);
  const active = crash(dataDir);
  writeFileSync(join(dataDir, "nano-active.txt"), active);
  const abandoned = crash(dataDir);
  const legacy = "v-ABC123";
  mkdirSync(join(cacheDir, legacy));
  writeFileSync(join(cacheDir, legacy, "uv.whl.legacy.part"), "unknown");
  writeFileSync(join(rollback, "qwen-active.txt"), legacy);
  const setup = createSetup(manifest, cacheDir, dataDir, assert.fail);
  const ask = (op, token) => setup.invoke({ op, token, key: "engine", value: "silero" }, selected);
  assert.equal(ask("status").reason, "interrupted");
  const offer = ask("review");
  const partial = (name) => readFileSync(join(cacheDir, name, "uv.whl.crash.part"), "utf8");
  assert.equal(partial(abandoned), "unfinished");
  const run = ask("start", offer.token);
  await setup.close();
  assert.equal(ask("status", run.token).reason, "interrupted");
  for (const dir of [cacheDir, dataDir]) assert.ok(!readdirSync(dir).includes(abandoned));
  assert.equal(partial(shared), "unfinished");
  assert.equal(partial(active), "unfinished");
  assert.equal(readFileSync(join(cacheDir, legacy, "uv.whl.legacy.part"), "utf8"), "unknown");
  assert.equal(readFileSync(join(dataDir, "nano-active.txt"), "utf8"), active);
  assert.equal(readFileSync(join(rollback, "qwen-active.txt"), "utf8"), legacy);
});

it("refuses a damaged bundled model before publishing or downloading dependencies", async (t) => {
  const { cacheDir, dataDir, folder, unpack } = fixture(t);
  const { files } = pack({ outDir: folder() });
  files.set("backend/setup/" + MODELS.open.file, Buffer.from("broken"));
  const module = await import(pathToFileURL(join(unpack(files), "setup", "setup.mjs")));
  const setup = module.createSetup(manifest, cacheDir, dataDir, assert.fail);
  const ask = (op, token) => setup.invoke({ op, token, key: "engine", value: "silero" }, selected);
  for (let i = 0; i < 2; i++) {
    const run = ask("start", ask("review").token);
    await until(() => ask("status", run.token).state === "failed", "integrity refusal");
    assert.equal(ask("status", run.token).reason, "integrity");
    assert.deepEqual(readdirSync(cacheDir), []);
    assert.deepEqual(readdirSync(dataDir), []);
  }
});

it("cancels an explicit repair without replacing the old runtime, receipt or speaker data", async (t) => {
  const { dataDir, cacheDir } = fixture(t);
  const scripts = join(cacheDir, "runtime-v2", "Scripts");
  mkdirSync(scripts, { recursive: true });
  const python = join(scripts, "python.exe");
  const receipt = join(dataDir, "nano-receipt.json");
  writeFileSync(python, "legacy interpreter");
  writeFileSync(receipt, JSON.stringify({ format: 1 }));
  const library = SpeakerLibrary.open(dataDir);
  const speaker = library.addSpeaker("Reader");
  library.bind("default", speaker);
  const clip = library.addClip(speaker, { emotion: "warm", transcript: "Sample", wav: wav(), gainDb: -4 });
  const state = readFileSync(join(dataDir, "state.json"));
  const setup = createSetup(manifest, cacheDir, dataDir, assert.fail);
  t.after(() => setup.close());
  const ask = (op, token) => setup.invoke({ key: "engine", value: "nano", op, token }, selected);
  const offer = ask("review");
  const run = ask("start", offer.token);
  assert.equal(run.state, "preparing");
  assert.notEqual(offer.token, run.token);
  assert.equal(ask("cancel", run.token).stage, "cancelling");
  await setup.close();
  assert.equal(ask("status", run.token).reason, "interrupted");
  assert.throws(() => ask("start", offer.token), { code: "licence_required" });
  assert.notEqual(ask("review").token, offer.token);
  assert.deepEqual(readdirSync(cacheDir), ["runtime-v2"]);
  assert.equal(readFileSync(python, "utf8"), "legacy interpreter");
  assert.equal(JSON.parse(readFileSync(receipt)).format, 1);
  assert.deepEqual(readFileSync(join(dataDir, "state.json")), state);
  assert.ok(library.isIntact(clip));
});
