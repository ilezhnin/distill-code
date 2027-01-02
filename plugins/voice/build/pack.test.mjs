// Builds packages into a temporary folder and starts one of them.
//
// Run: node --test pack.test.mjs

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { startBackend } from "../backend/testing/host.mjs";
import { wav } from "../backend/testing/wav.mjs";
import { MODELS } from "../backend/tts-silero-adapter.mjs";
import { MODES } from "../src/capture/capture.mjs";
import { EMOTIONS } from "../src/emotion/emotion.mjs";
import { SpeakerLibrary } from "../src/library/library.mjs";
import { ManifestError, readManifest } from "./manifest.mjs";
import { FILES, PackError, pack, RELEASES, verifyPackage } from "./pack.mjs";
import { readZip, writeZip } from "./zip.mjs";

const VOICE = fileURLToPath(new URL("..", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "voice-pack-"));
after(() => rmSync(temp, { recursive: true }));
const digest = (data) => createHash("sha256").update(data).digest("hex");
const refused = (pattern) => (error) =>
  error instanceof PackError && pattern.test(error.message);

/** A copy of what is packed, to be damaged by a test. */
function copy(name, files = FILES) {
  const root = join(temp, name);
  for (const [path, source = path] of files) {
    mkdirSync(dirname(join(root, source)), { recursive: true });
    cpSync(join(VOICE, source), join(root, source));
  }
  return root;
}

describe("the package", () => {
  const { path, files, sha256 } = pack({ outDir: join(temp, "out"), version: "0.1.0" });

  it("holds the listed files and their sums, and nothing else", () => {
    assert.match(path, /voice-0\.1\.0\.flockplugin$/);
    assert.equal(sha256, digest(readFileSync(path)));
    const names = FILES.map(([name]) => name).sort();
    assert.deepEqual([...files.keys()].sort(), ["SHA256SUMS", ...names].sort());
    assert.equal(
      files.get("SHA256SUMS").toString(),
      names.map((name) => `${digest(files.get(name))}  ${name}\n`).join(""),
    );
  });

  it("has the same bytes each time", () => {
    const again = pack({ outDir: join(temp, "again"), version: "0.1.0" });
    assert.equal(again.sha256, sha256);
    assert.notEqual(again.path, path);
  });

  it("runs from where it is unpacked, and leaves no file there", async () => {
    // The host takes a package folder with an unlisted file for tampered.
    const root = join(temp, "unpacked");
    for (const [name, data] of files) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), data);
    }
    const { host, exited } = startBackend(join(root, "backend", "index.mjs"));
    assert.equal((await host.request("initialize")).version, "0.1.0");
    const { engine } = await host.request("activate", { dataDir: temp });
    assert.equal(engine.code, "runtime_missing");
    await host.request("deactivate");
    assert.equal(await exited, 0);
    const left = readdirSync(root, { recursive: true, withFileTypes: true });
    assert.equal(left.filter((entry) => entry.isFile()).length, files.size);
  });
});

describe("the package of 0.1.1", () => {
  const outDir = join(temp, "out");
  const { path, files, sha256 } = pack({ outDir, version: "0.1.1" });
  const names = RELEASES["0.1.1"].files.map(([name]) => name);

  it("holds the library and the migration, which 0.1.0 does not", () => {
    assert.match(path, /voice-0\.1\.1\.flockplugin$/);
    assert.deepEqual([...files.keys()].sort(), ["SHA256SUMS", ...names].sort());
    const first = pack({ outDir, version: "0.1.0" });
    assert.deepEqual(
      names.filter((name) => !first.files.has(name)),
      [
        "backend/library.mjs",
        "backend/migrations/migrate-1-to-2.mjs",
        "backend/src/emotion/emotion.mjs",
        "backend/src/library/library.mjs",
        "backend/src/library/state.mjs",
        "backend/src/library/wav.mjs",
      ],
    );
    assert.notEqual(first.path, path);
  });

  it("differs from 0.1.0 in its manifest by version and data schema only", () => {
    const manifest = JSON.parse(files.get("plugin.json"));
    const first = JSON.parse(pack({ outDir, version: "0.1.0" }).files.get("plugin.json"));
    assert.deepEqual(manifest, { ...first, version: "0.1.1", dataSchema: 2 });
  });

  it("has the same bytes each time", () => {
    const again = pack({ outDir: join(temp, "again"), version: "0.1.1" });
    assert.equal(again.sha256, sha256);
  });

  it("migrates and runs from where it is unpacked", async () => {
    const root = join(temp, "unpacked-2");
    for (const [name, data] of files) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), data);
    }
    const dataDir = join(temp, "schema-1");
    mkdirSync(dataDir);
    const settings = { voice: "sergei" };
    writeFileSync(
      join(dataDir, "state.json"),
      JSON.stringify({ schemaVersion: 1, settings }),
    );
    const { host, exited } = startBackend(join(root, "backend", "index.mjs"));
    const { version } = await host.request("initialize", { dataDir });
    assert.equal(version, "0.1.1");
    await host.request("migrate", { from: 1, to: 2 });
    const state = JSON.parse(readFileSync(join(dataDir, "state.json"), "utf8"));
    assert.equal(state.schemaVersion, 2);
    assert.deepEqual(state.settings, settings);
    const { engine } = await host.request("activate");
    assert.equal(engine.code, "runtime_missing");
    await host.request("deactivate");
    assert.equal(await exited, 0);
    const left = readdirSync(root, { recursive: true, withFileTypes: true });
    assert.equal(left.filter((entry) => entry.isFile()).length, files.size);
  });
});

describe("the package of 0.2.0", () => {
  const outDir = join(temp, "out");
  const { path, files, sha256 } = pack({ outDir, version: "0.2.0" });

  it("adds cloned voices and dictation to 0.1.1, and nothing else", () => {
    assert.match(path, /voice-0\.2\.0\.flockplugin$/);
    const older = pack({ outDir, version: "0.1.1" });
    const names = [...files.keys()];
    assert.deepEqual(
      names.filter((name) => !older.files.has(name)),
      [
        "backend/commands.mjs",
        "backend/expressive.mjs",
        "backend/src/capture/capture.mjs",
        "backend/stt-adapter.mjs",
        "backend/stt_worker.py",
        "backend/tts-clone-adapter.mjs",
        "backend/tts_clone_worker.py",
      ],
    );
    for (const name of older.files.keys()) assert.ok(files.has(name), name);
  });

  it("has the same bytes each time", () => {
    const again = pack({ outDir: join(temp, "again"), version: "0.2.0" });
    assert.equal(again.sha256, sha256);
  });

  it("runs its commands from where it is unpacked", async () => {
    const root = join(temp, "unpacked-3");
    for (const [name, data] of files) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), data);
    }
    const dataDir = join(temp, "schema-2");
    mkdirSync(dataDir);
    const { host, exited } = startBackend(join(root, "backend", "index.mjs"));
    const { version } = await host.request("initialize", {
      hostApi: "1.0",
      dataDir,
    });
    assert.equal(version, "0.2.0");
    const settings = { engine: "voxcpm2" };
    const { engine } = await host.request("activate", { settings });
    assert.equal(engine.code, "runtime_missing");
    assert.match(engine.message, /VoxCPM2/);
    const run = (command, args) =>
      host.request("command.invoke", { command, chat: "c1", args });
    const { speaker } = await run("speaker-add", { name: "Мира" });
    const { speakers } = await run("speaker-list");
    assert.deepEqual(speakers, [{ id: speaker, name: "Мира", clips: [] }]);
    await assert.rejects(run("dictation-start"), {
      data: { code: "host_too_old" },
    });
    await host.request("deactivate");
    assert.equal(await exited, 0);
    const left = readdirSync(root, { recursive: true, withFileTypes: true });
    assert.equal(left.filter((entry) => entry.isFile()).length, files.size);
  });
});

describe("the package of 0.3.0", () => {
  const outDir = join(temp, "out");
  const { path, files, sha256 } = pack({ outDir, version: "0.3.0" });
  const unpack = (name) => {
    const root = join(temp, name);
    for (const [file, data] of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), data);
    }
    return root;
  };

  it("adds the Russian voices to 0.2.0, and no model", () => {
    assert.match(path, /voice-0\.3\.0\.flockplugin$/);
    const older = pack({ outDir, version: "0.2.0" });
    assert.deepEqual(
      [...files.keys()].filter((name) => !older.files.has(name)),
      [
        "backend/src/speakable/respell.mjs",
        "backend/tts-silero-adapter.mjs",
        "backend/tts_silero_worker.py",
      ],
    );
    for (const name of older.files.keys()) assert.ok(files.has(name), name);
    assert.ok([...files.keys()].every((name) => !/\.pt$/.test(name)));
  });

  it("keeps the plugin.json it came out with, and the same bytes each time", () => {
    const source = readFileSync(join(VOICE, "build/plugin-0.3.0.json"));
    assert.deepEqual(files.get("plugin.json"), source);
    const again = pack({ outDir: join(temp, "again"), version: "0.3.0" });
    assert.equal(again.sha256, sha256);
  });

  it("runs from where it is unpacked, and leaves no file there", async () => {
    const root = unpack("unpacked-4");
    const dataDir = join(temp, "schema-2-silero");
    mkdirSync(dataDir);
    const { host, exited } = startBackend(join(root, "backend", "index.mjs"));
    const { version, hostApi } = await host.request("initialize", {
      hostApi: "1.3",
      dataDir,
    });
    assert.deepEqual([version, hostApi], ["0.3.0", "^1.3"]);
    const { engine } = await host.request("activate");
    assert.equal(engine.code, "runtime_missing");
    assert.match(engine.message, /^Russian voices are not installed/);
    const run = (command, args) =>
      host.request("command.invoke", { command, args });
    await run("speaker-add", { name: "Мира" });
    assert.equal((await run("speaker-list")).speakers.length, 1);
    await host.request("deactivate");
    assert.equal(await exited, 0);
    const left = readdirSync(root, { recursive: true, withFileTypes: true });
    assert.equal(left.filter((entry) => entry.isFile()).length, files.size);
  });

  it("starts with the settings of 0.2.0", async () => {
    const root = unpack("unpacked-5");
    const dataDir = join(temp, "schema-2-nano");
    mkdirSync(dataDir);
    const { host, exited } = startBackend(join(root, "backend", "index.mjs"));
    await host.request("initialize", { hostApi: "1.3", dataDir });
    const settings = { engine: "nano", voice: "olga", speed: 1.1 };
    const { engine } = await host.request("activate", { settings });
    assert.equal(engine.code, "runtime_missing");
    assert.match(engine.message, /^The speech runtime is not installed/);
    await host.request("deactivate");
    assert.equal(await exited, 0);
  });
});

describe("the package of 0.3.1", () => {
  const outDir = join(temp, "out");
  const { path, files, sha256 } = pack({ outDir, version: "0.3.1" });
  const unpack = (name) => {
    const root = join(temp, name);
    for (const [file, data] of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), data);
    }
    return root;
  };

  it("has no cloned voices and no dictation, and brings older data along", () => {
    assert.match(path, /voice-0\.3\.1\.flockplugin$/);
    const older = pack({ outDir, version: "0.3.0" });
    const without = (some, others) =>
      [...some.keys()].filter((name) => !others.has(name));
    assert.deepEqual(without(older.files, files), [
      "backend/commands.mjs",
      "backend/expressive.mjs",
      "backend/src/capture/capture.mjs",
      "backend/stt-adapter.mjs",
      "backend/stt_worker.py",
      "backend/tts-clone-adapter.mjs",
      "backend/tts_clone_worker.py",
    ]);
    assert.deepEqual(without(files, older.files), [
      "backend/migrations/migrate-2-to-3.mjs",
      "backend/upgrade.mjs",
    ]);
  });

  it("keeps the plugin.json it came out with, and the same bytes each time", () => {
    const source = readFileSync(join(VOICE, "build/plugin-0.3.1.json"));
    assert.deepEqual(files.get("plugin.json"), source);
    const again = pack({ outDir: join(temp, "again"), version: "0.3.1" });
    assert.equal(again.sha256, sha256);
  });

  for (const from of [1, 2])
    it(`takes over the expressive voice of schema ${from}, from where it is unpacked`, async () => {
      const root = unpack(`unpacked-0.3.1-${from}`);
      const dataDir = join(temp, `schema-${from}-to-3`);
      const cacheDir = join(temp, `cache-${from}`);
      mkdirSync(dataDir);
      mkdirSync(cacheDir);
      const file = join(dataDir, "flock-settings.json");
      const old = { engine: "voxcpm2", dictation: true, speakMode: "answer" };
      writeFileSync(file, JSON.stringify(old));
      const entry = join(root, "backend", "index.mjs");
      // The app starts one process that migrates, and another one that serves.
      const first = startBackend(entry);
      await first.host.request("initialize", { hostApi: "1.3", dataDir });
      const answer = await first.host.request("migrate", { from, to: 3 });
      assert.deepEqual(answer, { dataSchema: 3 });
      await first.host.request("deactivate");
      assert.equal(await first.exited, 0);
      const settings = JSON.parse(readFileSync(file, "utf8"));
      assert.deepEqual(settings, { speakMode: "answer" });

      const { host, exited } = startBackend(entry);
      const { version } = await host.request("initialize", {
        hostApi: "1.3",
        dataDir,
        cacheDir,
        settings,
      });
      assert.equal(version, "0.3.1");
      const { engine } = await host.request("activate");
      assert.match(engine.message, /^Russian voices are not installed/);
      await assert.rejects(
        host.request("command.invoke", { command: "speaker-list" }),
        (error) => error.message === "Voice has no such command",
      );
      await host.request("deactivate");
      assert.equal(await exited, 0);
      const left = readdirSync(root, { recursive: true, withFileTypes: true });
      assert.equal(left.filter((e) => e.isFile()).length, files.size);
    });
});

describe("the package of 0.4.0", () => {
  const version = "0.4.0";
  const { path, files, sha256 } = pack({ outDir: join(temp, "out"), version });

  it("adds the natural voices to 0.3.1, and no model", () => {
    assert.match(path, /voice-0\.4\.0\.flockplugin$/);
    const older = pack({ outDir: join(temp, "out"), version: "0.3.1" });
    const added = [...files.keys()].filter((name) => !older.files.has(name));
    assert.deepEqual(added.sort(), [
      "backend/presets/LICENSE.md",
      "backend/presets/NOTICE.md",
      "backend/presets/dima-low.wav",
      "backend/presets/dima-warm.wav",
      "backend/presets/masha-lively.wav",
      "backend/presets/presets.json",
      "backend/presets/sveta.wav",
      "backend/stress.json",
      "backend/tts-qwen-adapter.mjs",
      "backend/tts_qwen_stress.py",
      "backend/tts_qwen_worker.py",
    ]);
    for (const name of older.files.keys()) assert.ok(files.has(name), name);
    assert.ok(readFileSync(path).length < 5_000_000);
    for (const [name, data] of files)
      assert.ok(data.length < 1_500_000, `${name} is too big for a recording`);
  });

  it("keeps the plugin.json it came out with, and the same bytes each time", () => {
    const source = readFileSync(join(VOICE, "build/plugin-0.4.0.json"));
    assert.deepEqual(files.get("plugin.json"), source);
    const again = pack({ outDir: join(temp, "again"), version });
    assert.equal(again.sha256, sha256);
  });

  it("is kept away from the data and the settings of 0.5.0", async (t) => {
    const root = join(temp, "unpacked-0.4.0-newer");
    for (const [name, data] of files) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), data);
    }
    const dataDir = join(temp, "schema-5-for-0.4.0");
    mkdirSync(dataDir);
    const entry = join(root, "backend", "index.mjs");
    const { child, host, exited } = startBackend(entry);
    t.after(() => child.kill());
    await host.request("initialize", { hostApi: "1.4", dataDir });
    for (const params of [
      { from: 4, to: 5 },
      { from: 5, to: 4 },
      { from: 4, to: 4 },
    ])
      await assert.rejects(
        host.request("migrate", params),
        (error) => error.data.code === "unsupported_migration",
        JSON.stringify(params),
      );
    // What 0.5.0 lets the operator choose is no voice here.
    await assert.rejects(
      host.request("activate", { settings: { qwenVoice: "custom" } }),
      (error) => error.data.code === "invalid_params",
    );
    // After the refusal it starts with what it knows.
    const { engine } = await host.request("activate", {
      settings: { qwenVoice: "sveta" },
    });
    assert.match(engine.message, /^Russian voices are not installed/);
    await host.request("deactivate");
    assert.equal(await exited, 0);
  });

  for (const from of [1, 2, 3])
    it(`takes over the data of schema ${from}, from where it is unpacked`, async () => {
      const root = join(temp, `unpacked-0.4.0-${from}`);
      for (const [name, data] of files) {
        mkdirSync(dirname(join(root, name)), { recursive: true });
        writeFileSync(join(root, name), data);
      }
      const dataDir = join(temp, `schema-${from}-to-4`);
      const cacheDir = join(temp, `cache-0.4.0-${from}`);
      mkdirSync(dataDir);
      mkdirSync(cacheDir);
      const file = join(dataDir, "flock-settings.json");
      const old = { speakMode: "answer", sileroVoice: "xenia" };
      if (from < 3) old.engine = "voxcpm2";
      writeFileSync(file, JSON.stringify(old));
      const entry = join(root, "backend", "index.mjs");
      const first = startBackend(entry);
      await first.host.request("initialize", { hostApi: "1.4", dataDir });
      assert.deepEqual(await first.host.request("migrate", { from, to: 4 }), {
        dataSchema: 4,
      });
      await first.host.request("deactivate");
      assert.equal(await first.exited, 0);
      const settings = JSON.parse(readFileSync(file, "utf8"));
      const { engine: _, ...kept } = old;
      assert.deepEqual(settings, kept);
      const stored = readFileSync(file, "utf8");

      const { host, exited } = startBackend(entry);
      const named = { hostApi: "1.4", dataDir, cacheDir, settings };
      const said = await host.request("initialize", named);
      assert.deepEqual([said.version, said.hostApi], ["0.4.0", "^1.4"]);
      const { engine } = await host.request("activate");
      assert.match(engine.message, /^Russian voices are not installed/);
      const lines = await host.request("command.invoke", {
        command: "voice-status",
      });
      assert.match(lines[0], /^Natural voices: .* are not installed\./);
      await assert.rejects(
        host.request("settings.check", { key: "engine", value: "qwen" }),
        (error) => error.data.code === "runtime_missing",
      );
      await assert.rejects(
        host.request("command.invoke", { command: "speaker-list" }),
        (error) => error.message === "Voice has no such command",
      );
      await host.request("deactivate");
      assert.equal(await exited, 0);
      assert.equal(readFileSync(file, "utf8"), stored);
      const left = readdirSync(root, { recursive: true, withFileTypes: true });
      assert.equal(left.filter((e) => e.isFile()).length, files.size);
    });
});

/** What holds for each package with the recordings of the natural voices. */
function describeRecordings(version) {
  const { files } = pack({ outDir: join(temp, "out"), version });
  const manifest = JSON.parse(files.get("plugin.json"));
  const textOf = (name) => files.get(`backend/presets/${name}`).toString();
  const oneLine = (text) => text.replace(/\s+/g, " ");
  const BINDING =
    "By obtaining, installing, using or redistributing the Voice package (.flockplugin) or any recording in it, you agree to comply with the use restrictions in Section 2 of LICENSE.md.";

  it("holds the four recordings of the package, and no other sound", () => {
    assert.equal(manifest.version, version);
    const sounds = [...files.keys()].filter((name) =>
      /\.(wav|mp3|ogg|flac|m4a|opus)$/i.test(name),
    );
    assert.deepEqual(sounds, [
      "backend/presets/dima-low.wav",
      "backend/presets/dima-warm.wav",
      "backend/presets/masha-lively.wav",
      "backend/presets/sveta.wav",
    ]);
    const { presets } = JSON.parse(textOf("presets.json"));
    assert.deepEqual(
      Object.values(presets)
        .map(({ file }) => `backend/presets/${file}`)
        .sort(),
      sounds,
    );
    for (const { file, sha256: sum } of Object.values(presets))
      assert.equal(digest(files.get(`backend/presets/${file}`)), sum, file);
  });

  it("binds whoever gets the recordings, wherever its text is read", () => {
    const readme = readFileSync(join(VOICE, "README.md"), "utf8");
    const notice = oneLine(textOf("NOTICE.md"));
    assert.equal(notice.split(BINDING).length, 2);
    for (const duty of [
      "(a) include both LICENSE.md and NOTICE.md, and (b) require every recipient, and everyone who redistributes after them, to comply with the use restrictions in Section 2 of LICENSE.md and to include both LICENSE.md and NOTICE.md when they redistribute.",
      "Licence: OpenRAIL",
    ])
      assert.ok(notice.includes(duty), duty);
    const [, licences, release] = readme.split(
      /^## (?:Licences|Release text)$/m,
    );
    for (const part of [licences, release]) {
      assert.ok(oneLine(part).includes(BINDING));
      assert.match(part, /OpenRAIL/);
    }
    // The download page gets the notice whole.
    const quoted = release.replace(/^> ?/gm, "");
    assert.ok(quoted.includes(textOf("NOTICE.md").trim()));
    const [{ fields }] = manifest.contributes["settings.schema"];
    const { description } = fields.find(({ key }) => key === "qwenVoice");
    const texts = [manifest.description];
    if (version !== "0.7.1") texts.push(description);
    else {
      // Both files were agreed to in full before the installation, and are again
      // before the natural voices are set up: see setup.test.mjs for that offer.
      assert.deepEqual(manifest.installTerms.files,
        ["backend/presets/NOTICE.md", "backend/presets/LICENSE.md"]);
      assert.doesNotMatch(JSON.stringify(fields), /OpenRAIL|Apache|licen[cs]e/i);
    }
    for (const text of texts) {
      assert.match(text, /OpenRAIL/);
      assert.match(text, /binds you/);
      assert.match(text, /Section 2 of (its )?LICENSE\.md/);
    }
    assert.ok(manifest.description.length <= 200);
  });

  /** The package with other files, and with the sums that belong to them. */
  function rebuilt(change) {
    const other = new Map([...files].filter(([name]) => name !== "SHA256SUMS"));
    change(other);
    const sums = [...other.keys()]
      .sort()
      .map((name) => `${digest(other.get(name))}  ${name}\n`);
    other.set("SHA256SUMS", Buffer.from(sums.join("")));
    return () => verifyPackage(writeZip([...other]));
  }
  const LICENCE = "backend/presets/LICENSE.md";
  const NOTICE = "backend/presets/NOTICE.md";
  const MASHA = "backend/presets/masha-lively.wav";
  const SVETA = "backend/presets/sveta.wav";
  /** The name the library gives a recording: the hash of its bytes. */
  const CLIP = digest(wav(321));
  const replaced = (name, from, to) => (other) => {
    const text = other.get(name).toString();
    assert.match(text, from, `${from} is not in ${name}`);
    other.set(name, Buffer.from(text.replace(from, to)));
  };

  it("is accepted when only its sums are written again", () => {
    assert.doesNotThrow(rebuilt(() => {}));
  });

  if (["0.6.2", "0.7.1"].includes(version)) it("requires the exact MIT model, notice and binding terms even with new sums", () => {
    const path = "backend/setup/" + MODELS.open.file;
    assert.equal(digest(files.get(path)), MODELS.open.sha256);
    assert.deepEqual(manifest.installTerms.files, [NOTICE, LICENCE]);
    for (const lang of ["en", "es"]) {
      assert.match(manifest.installTerms[lang], /OpenRAIL/);
      assert.match(manifest.installTerms[lang], /LICENSE\.md.*NOTICE\.md/);
    }
    assert.throws(rebuilt((other) => other.set(path, Buffer.from("changed"))), PackError);
    assert.throws(rebuilt((other) => other.set("backend/setup/THIRD-PARTY.md", Buffer.from("MIT"))), PackError);
    const { installTerms, ...rest } = manifest;
    assert.throws(rebuilt((other) => other.set("plugin.json", Buffer.from(JSON.stringify(rest)))), PackError);
    for (const patch of [{ en: "x\ny" }, { es: "x".repeat(321) }, { files: [] }])
      assert.throws(() => readManifest(Buffer.from(JSON.stringify({ ...rest, installTerms: { ...installTerms, ...patch } }))), ManifestError);
  });

  for (const [name, change, message] of [
    [
      "without LICENSE.md",
      (other) => other.delete(LICENCE),
      /have no LICENSE\.md/,
    ],
    [
      "with one changed byte in LICENSE.md",
      (other) => {
        const data = Buffer.from(other.get(LICENCE));
        data[100] ^= 1;
        other.set(LICENCE, data);
      },
      /not the licence of the recordings/,
    ],
    ["without NOTICE.md", (other) => other.delete(NOTICE), /have no NOTICE/],
    [
      "with a notice that only asks for the same",
      replaced(
        NOTICE,
        /\(b\) require every recipient[\s\S]*?redistribute\./,
        "(b) require the same of the recipient.",
      ),
      /lacks duty \(b\)/,
    ],
    [
      "with a notice that asks for the same as well",
      (other) =>
        other.set(
          NOTICE,
          Buffer.from(`${other.get(NOTICE)}\nRequire the same of others.\n`),
        ),
      /"require the same"/,
    ],
    [
      "with a notice without duty (a)",
      replaced(NOTICE, /\(a\) include[^\n]*\n/, ""),
      /lacks duty \(a\)/,
    ],
    [
      "with a notice without duty (b)",
      replaced(NOTICE, /, and\s*\(b\)[\s\S]*?redistribute\./, "."),
      /lacks duty/,
    ],
    [
      "with a notice that binds nobody",
      replaced(NOTICE, /By obtaining[\s\S]*?LICENSE\.md\./, ""),
      /lacks the binding sentence/,
    ],
    [
      "with a notice that leaves out a recording",
      replaced(NOTICE, /, sveta\.wav/, ""),
      /does not name sveta\.wav/,
    ],
    ...["OpenRAIL", "binds you", "Section 2"].map((words) => [
      `with a description without "${words}"`,
      (other) => {
        const description = manifest.description.replace(words, "...");
        const text = JSON.stringify({ ...manifest, description });
        other.set("plugin.json", Buffer.from(text));
      },
      new RegExp(`plugin\\.json lacks "${words}"`),
    ]),
    [
      "with another recording",
      (other) => other.set(MASHA, Buffer.from("RIFF")),
      /masha-lively\.wav is not the recording/,
    ],
    [
      "with a recording that is not in the list",
      (other) => other.set("backend/presets/me.wav", other.get(MASHA)),
      /me\.wav is a private or generated file/,
    ],
    [
      "with a recording under the name of another one of the package",
      (other) => other.set(SVETA, other.get(MASHA)),
      /sveta\.wav is not the recording/,
    ],
    [
      "with a recording of a speaker of the operator",
      (other) => other.set(`backend/library/clips/${CLIP}.wav`, wav(321)),
      /clips\/[0-9a-f]{64}\.wav is private data/,
    ],
    [
      "with a recording of the operator beside the code of the library",
      (other) => other.set(`backend/src/library/${CLIP}.wav`, wav(321)),
      /\.wav is private data/,
    ],
    [
      "with a recording of the operator in the folder of the backend",
      (other) => other.set("backend/Voice.WAV", wav(321)),
      /Voice\.WAV is a private or generated file/,
    ],
    [
      "with the list of the speakers of the operator",
      (other) => other.set("backend/library/state.json", Buffer.from("{}")),
      /library\/state\.json is private data/,
    ],
    [
      "with bytecode that Python left behind",
      (other) =>
        other.set(
          "backend/__pycache__/tts_qwen_worker.cpython-312.pyc",
          Buffer.from("x"),
        ),
      /\.pyc is Python bytecode/,
    ],
    [
      "without the list of the recordings",
      (other) => other.delete("backend/presets/presets.json"),
      /have no presets\.json/,
    ],
    [
      "with a model",
      (other) => other.set("backend/model.safetensors", Buffer.from("x")),
      /private or generated file/,
    ],
    [
      "that is too big",
      (other) => other.set("backend/rpc.mjs", randomBytes(5_000_000)),
      /5000000 are too many/,
    ],
  ])
    it(`is refused ${name}`, () => {
      assert.throws(rebuilt(change), refused(message));
    });

  it("is not built from a folder where the licence is missing or changed", () => {
    const outDir = join(temp, "unlicensed");
    const list = RELEASES[version].files;
    const root = copy("unlicensed-source", list);
    const licence = join(root, LICENCE);
    const text = readFileSync(licence);
    writeFileSync(licence, `${text}\n`);
    assert.throws(() => pack({ outDir, root, version }), refused(/licence of/));
    rmSync(licence);
    assert.throws(() => pack({ outDir, root, version }), PackError);
    writeFileSync(licence, text);
    pack({ outDir, root, version });
  });

  it("is not built with a recording that is none of the package", () => {
    const outDir = join(temp, "private-recording");
    const list = RELEASES[version].files;
    for (const name of [
      "backend/presets/me.wav",
      "backend/presets/sveta-2.wav",
      `backend/library/clips/${CLIP}.wav`,
      `backend/${CLIP}.wav`,
      "backend/presets/clip.flac",
      "backend/presets/clip.mp3",
    ]) {
      const files = [...list, [name, SVETA]];
      assert.throws(
        () => pack({ outDir, version, files }),
        refused(/must not be packed/),
        name,
      );
    }
    // Nor when it lies in the folder of the recordings and nobody lists it.
    const root = copy(`private-recording-${version}`, list);
    writeFileSync(join(root, "backend/presets/me.wav"), wav(321));
    assert.throws(
      () => pack({ outDir, root, version }),
      refused(/me\.wav is not in the list/),
    );
    assert.ok(!existsSync(outDir), "a refused package was written");
  });
}

for (const version of ["0.4.0", "0.5.0", "0.6.2", "0.7.1"])
  describe(`the recordings in the package of ${version}`, () =>
    describeRecordings(version));

describe("the package of 0.5.0", () => {
  const version = "0.5.0";
  const { path, files, sha256 } = pack({ outDir: join(temp, "out"), version });
  const older = pack({ outDir: join(temp, "out"), version: "0.4.0" });
  const unpack = (name) => {
    const root = join(temp, name);
    for (const [file, data] of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), data);
    }
    return root;
  };
  const filesIn = (root) =>
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map(({ name }) => name);

  it("adds the commands of the speaker library to 0.4.0, and nothing else", () => {
    assert.match(path, /voice-0\.5\.0\.flockplugin$/);
    const added = [...files.keys()].filter((name) => !older.files.has(name));
    assert.deepEqual(added, ["backend/casting.mjs", "backend/commands.mjs"]);
    for (const name of older.files.keys()) assert.ok(files.has(name), name);
    assert.deepEqual(
      [...files.keys()].sort(),
      ["SHA256SUMS", ...RELEASES[version].files.map(([name]) => name)].sort(),
    );
    assert.ok(readFileSync(path).length < 5_000_000);
  });

  it("holds neither dictation nor the cloned voices of 0.2.0, and no bytecode", () => {
    const names = [...files.keys()];
    for (const name of [
      "backend/expressive.mjs",
      "backend/stt-adapter.mjs",
      "backend/stt_worker.py",
      "backend/tts-clone-adapter.mjs",
      "backend/tts_clone_worker.py",
      "backend/src/capture/capture.mjs",
    ]) {
      assert.ok(!files.has(name), name);
      assert.ok(
        pack({ outDir: join(temp, "out"), version: "0.3.0" }).files.has(name),
      );
    }
    assert.deepEqual(
      names.filter((name) =>
        /stt|clone|capture|expressive|__pycache__|\.py[cod]$|\.test\.|testing\//i.test(
          name,
        ),
      ),
      [],
    );
    assert.deepEqual(names.filter((name) => name.endsWith(".py")).sort(), [
      "backend/audio_sink_worker.py",
      "backend/tts_nano_worker.py",
      "backend/tts_qwen_stress.py",
      "backend/tts_qwen_worker.py",
      "backend/tts_silero_worker.py",
    ]);
  });

  it("imports nothing that it does not hold", () => {
    // What index.mjs loads only for a package that says so in plugin.json.
    const onDemand = [];
    for (const [name, data] of files) {
      if (!name.endsWith(".mjs")) continue;
      const text = data.toString();
      const folder = name.split("/").slice(0, -1);
      const targetOf = (to) => {
        const parts = [...folder];
        for (const part of to.split("/")) {
          if (part === "..") parts.pop();
          else if (part !== ".") parts.push(part);
        }
        return parts.join("/");
      };
      for (const [, to] of text.matchAll(/\bfrom\s+"(\.[^"]+)"/g))
        assert.ok(files.has(targetOf(to)), `${name} imports ${to}`);
      // Dynamic imports also occur in Promise.all. JSDoc type references
      // to older optional features do not load those modules at runtime.
      const code = text.replace(/\/\*\*[\s\S]*?\*\//g, "");
      for (const [, to] of code.matchAll(/\bimport\("(\.[^"]+)"\)/g))
        if (!files.has(targetOf(to))) onDemand.push(`${name} ${to}`);
    }
    assert.deepEqual(onDemand, ["backend/index.mjs ./expressive.mjs"]);
    // The door to the library leads into the package.
    assert.match(
      files.get("backend/casting.mjs").toString(),
      /from "\.\/src\/emotion\/emotion\.mjs"/,
    );
  });

  it("keeps the plugin.json it came out with, and the same bytes each time", () => {
    const source = readFileSync(join(VOICE, "build/plugin-0.5.0.json"));
    assert.deepEqual(files.get("plugin.json"), source);
    const again = pack({ outDir: join(temp, "again"), version });
    assert.equal(again.sha256, sha256);
  });

  it("takes no bytecode along that Python left in its folder", () => {
    const list = RELEASES[version].files;
    const root = copy("with-bytecode", list);
    const cache = join(root, "backend/__pycache__");
    mkdirSync(cache);
    writeFileSync(join(cache, "tts_qwen_worker.cpython-312.pyc"), "x");
    const built = pack({
      outDir: join(temp, "with-bytecode-out"),
      root,
      version,
    });
    assert.equal(built.sha256, sha256);
    // And none is packed because somebody lists it.
    for (const name of [
      "backend/__pycache__/tts_qwen_worker.cpython-312.pyc",
      "backend/tts_qwen_worker.pyc",
      "backend/tts_qwen_worker.pyo",
      "backend/presets/__pycache__/a.mjs",
      "backend/__pycache__",
    ])
      assert.throws(
        () =>
          pack({
            outDir: join(temp, "bytecode-refused"),
            version,
            files: [...list, [name, "plugin.json"]],
          }),
        refused(/is Python bytecode and must not be packed/),
        name,
      );
    assert.ok(!existsSync(join(temp, "bytecode-refused")));
  });

  for (const from of [1, 2, 3, 4])
    it(`takes over the data of schema ${from}, from where it is unpacked`, async (t) => {
      const root = unpack(`unpacked-0.5.0-${from}`);
      const dataDir = join(temp, `schema-${from}-to-5`);
      const cacheDir = join(temp, `cache-0.5.0-${from}`);
      mkdirSync(dataDir);
      mkdirSync(cacheDir);
      const file = join(dataDir, "flock-settings.json");
      const old = { speakMode: "answer", sileroVoice: "xenia" };
      if (from < 3) old.engine = "voxcpm2";
      if (from === 4) old.qwenVoice = "sveta";
      writeFileSync(file, JSON.stringify(old));
      // A speaker that an older version has added. Schema 1 knew none.
      const neutral = { emotion: "neutral", transcript: "Раз.", wav: wav(410) };
      let before = null;
      if (from === 1) {
        const state = { schemaVersion: 1, settings: {} };
        writeFileSync(join(dataDir, "state.json"), JSON.stringify(state));
      } else {
        const speakers = SpeakerLibrary.open(dataDir);
        const id = speakers.addSpeaker("Мира");
        const clip = speakers.addClip(id, neutral);
        speakers.bind("default", id);
        before = { id, clip: clip.sha256 };
      }
      const clipOf = (sum) => join(dataDir, "library", "clips", `${sum}.wav`);
      const state = () => readFileSync(join(dataDir, "state.json"), "utf8");
      const stateBefore = state();
      const entry = join(root, "backend", "index.mjs");
      // The app starts one process that migrates, and another one that serves.
      const first = startBackend(entry);
      t.after(() => first.child.kill());
      await first.host.request("initialize", { hostApi: "1.4", dataDir });
      assert.deepEqual(await first.host.request("migrate", { from, to: 5 }), {
        dataSchema: 5,
      });
      await first.host.request("deactivate");
      assert.equal(await first.exited, 0);
      const settings = JSON.parse(readFileSync(file, "utf8"));
      const { engine: _, ...kept } = old;
      assert.deepEqual(settings, kept);
      const stored = readFileSync(file, "utf8");
      if (before) {
        assert.equal(state(), stateBefore);
        assert.ok(readFileSync(clipOf(before.clip)).equals(neutral.wav));
      }

      const { child, host, exited, errors } = startBackend(entry);
      t.after(() => child.kill());
      const named = { hostApi: "1.4", dataDir, cacheDir, settings };
      const said = await host.request("initialize", named);
      assert.deepEqual([said.version, said.hostApi], ["0.5.0", "^1.4"]);
      const { engine } = await host.request("activate");
      assert.match(engine.message, /^Russian voices are not installed/);
      // No command of the library needs a chat that is on.
      const run = (command, args) =>
        host.request("command.invoke", { command, args });
      const lines = await run("voice-status");
      assert.match(lines[0], /^Natural voices: .* are not installed\./);
      const check = (key, value) =>
        host.request("settings.check", { key, value });
      await assert.rejects(
        check("engine", "qwen"),
        (error) => error.data.code === "runtime_missing",
      );
      // The speaker from the library is a choice, and asks nobody while the
      // Russian voices speak.
      assert.equal(await check("qwenVoice", "custom"), null);
      assert.equal(await check("qwenVoice", "sveta"), null);
      await assert.rejects(
        check("qwenVoice", "nobody"),
        (error) => error.data.code === "invalid_params",
      );

      const listed = await run("speaker-list");
      assert.deepEqual(
        listed.speakers.map(({ id, name, clips }) => [id, name, clips.length]),
        before ? [[before.id, "Мира", 1]] : [],
      );
      assert.deepEqual(listed.bindings, before ? { default: before.id } : {});
      const { speaker } = await run("speaker-add", { name: "Олег" });
      const recording = join(temp, `recording-${from}.wav`);
      writeFileSync(recording, wav(420 + from));
      const sad = {
        speaker,
        emotion: "sad",
        transcript: "Два.",
        path: recording,
      };
      const { clip } = await run("clip-import", { ...sad, gainDb: "-3" });
      assert.deepEqual(
        [clip.emotion, clip.gainDb, clip.sha256],
        ["sad", -3, digest(wav(420 + from))],
      );
      assert.ok(readFileSync(clipOf(clip.sha256)).equals(wav(420 + from)));
      await assert.rejects(
        run("clip-import", { ...sad, gainDb: "13" }),
        (error) => error.data.code === "invalid_params",
      );
      await assert.rejects(
        run("speaker-bind", { speaker }),
        (error) => error.data.code === "chat_needed",
      );
      assert.deepEqual(await run("speaker-bind", { speaker, to: "default" }), {
        to: "default",
        speaker,
      });
      const resolved = await run("emotion-resolve", {
        emotion: "warm",
        speaker,
      });
      assert.deepEqual(
        [resolved.used, resolved.error, resolved.cause],
        [null, "absent-neutral", "absent-emotion"],
      );
      // With nobody who could speak, the installation is still named first.
      await host.request("settings.changed", {
        key: "qwenVoice",
        value: "custom",
      });
      await assert.rejects(
        check("engine", "qwen"),
        (error) => error.data.code === "runtime_missing",
      );
      assert.match(
        (await run("voice-status"))[0],
        /^Natural voices: .* are not installed\./,
      );
      assert.deepEqual(await run("clip-purge", { clip: clip.sha256 }), {
        purged: clip.sha256,
      });
      assert.ok(!existsSync(clipOf(clip.sha256)));
      for (const command of ["dictation-start", "dictation-stop"])
        await assert.rejects(
          run(command),
          (error) => error.message === "Voice has no such command",
        );
      await host.request("deactivate");
      assert.equal(await exited, 0);
      assert.doesNotMatch(errors(), /Error|Cannot find/);
      assert.equal(readFileSync(file, "utf8"), stored);
      // The host takes a package folder with an unlisted file for tampered.
      const left = filesIn(root);
      assert.equal(left.length, files.size);
      assert.deepEqual(
        left.filter((name) => /\.py[cod]$/.test(name)),
        [],
      );
      // What the operator has added lies in the data folder alone.
      assert.deepEqual(
        filesIn(root)
          .filter((name) => /\.wav$/.test(name))
          .sort(),
        ["dima-low.wav", "dima-warm.wav", "masha-lively.wav", "sveta.wav"],
      );
    });

  it("starts with the speaker from the library as its voice, and says what is missing", async (t) => {
    const root = unpack("unpacked-0.5.0-custom");
    const dataDir = join(temp, "schema-5");
    const cacheDir = join(temp, "cache-0.5.0-custom");
    mkdirSync(dataDir);
    mkdirSync(cacheDir);
    const entry = join(root, "backend", "index.mjs");
    const { child, host, exited } = startBackend(entry);
    t.after(() => child.kill());
    const settings = { engine: "qwen", qwenVoice: "custom" };
    await host.request("initialize", { hostApi: "1.4", dataDir, cacheDir });
    for (const params of [
      { from: 5, to: 5 },
      { from: 5, to: 6 },
      { from: 4, to: 6 },
      { from: 0, to: 5 },
      { from: 5, to: 4 },
    ])
      await assert.rejects(
        host.request("migrate", params),
        (error) => error.data.code === "unsupported_migration",
        JSON.stringify(params),
      );
    const { engine } = await host.request("activate", { settings });
    assert.deepEqual([engine.ready, engine.code], [false, "runtime_missing"]);
    assert.match(engine.message, /^Natural voices are not installed\./);
    const run = (command, args) =>
      host.request("command.invoke", { command, args });
    assert.deepEqual(await run("speaker-list"), { speakers: [], bindings: {} });
    await assert.rejects(run("item-voice-detail"), {
      message: "Voice has no such command",
    });
    await host.request("deactivate");
    assert.equal(await exited, 0);
    assert.equal(filesIn(root).length, files.size);
  });
});

// The previously shipped descriptor, independent of the current manifest.
const manifest060 = {
  "id": "voice",
  "version": "0.6.0",
  "name": "Voice",
  "description": "Reads replies aloud. Contains voice recordings under OpenRAIL: obtaining, installing or redistributing this package binds you to the use restrictions in Section 2 of its LICENSE.md.",
  "hostApi": "^1.5",
  "minApp": "0.6.2",
  "dataSchema": 5,
  "backend": {
    "kind": "node",
    "entry": "backend/index.mjs"
  },
  "permissions": [
    "ui",
    "chat.events:text",
    "chat.message:read",
    "device.audio",
    "process.spawn"
  ],
  "contributes": {
    "chat.toggle": [
      {
        "id": "speak-replies",
        "label": "Speak replies",
        "description": "Read the replies of this chat aloud.",
        "icon": "volume"
      }
    ],
    "message.action": [
      {
        "id": "speak",
        "label": "Read aloud",
        "icon": "volume",
        "activeLabel": "Stop reading aloud",
        "activeIcon": "stop",
        "roles": [
          "assistant"
        ],
        "readsMessage": true
      }
    ],
    "chat.status": [
      {
        "id": "speech",
        "label": "Voice",
        "icon": "volume",
        "optional": true
      }
    ],
    "settings.schema": [
      {
        "id": "settings",
        "optional": true,
        "fields": [
          {
            "key": "engine",
            "label": "Voice type",
            "description": "Natural voices need an NVIDIA graphics card with 6.5 GB of free memory. The others run on the processor.",
            "type": "select",
            "group": "Reading aloud",
            "default": "silero",
            "options": [
              {
                "value": "qwen",
                "label": "Natural voices"
              },
              {
                "value": "silero",
                "label": "Russian voices"
              },
              {
                "value": "nano",
                "label": "Compact"
              }
            ]
          },
          {
            "key": "qwenVoice",
            "label": "Voice",
            "description": "Model under Apache-2.0, but part of its training texts has no stated licence: check before commercial use. Voices from Dialogs, OpenRAIL: using them binds you to Section 2 of LICENSE.md.",
            "type": "select",
            "group": "Reading aloud",
            "visibleWhen": {
              "key": "engine",
              "is": "qwen"
            },
            "default": "masha-lively",
            "options": [
              {
                "value": "masha-lively",
                "label": "Masha, lively"
              },
              {
                "value": "dima-warm",
                "label": "Dima, warm"
              },
              {
                "value": "sveta",
                "label": "Sveta"
              },
              {
                "value": "dima-low",
                "label": "Dima, calm"
              },
              {
                "value": "custom",
                "label": "Speaker from library"
              }
            ]
          },
          {
            "key": "sileroVoice",
            "label": "Voice",
            "type": "select",
            "group": "Reading aloud",
            "visibleWhen": {
              "key": "engine",
              "is": "silero"
            },
            "default": "ru_ekaterina",
            "options": [
              {
                "value": "ru_ekaterina",
                "label": "Ekaterina"
              },
              {
                "value": "ru_vika",
                "label": "Vika"
              },
              {
                "value": "ru_dmitriy",
                "label": "Dmitriy"
              },
              {
                "value": "xenia",
                "label": "Xenia (personal use only)"
              },
              {
                "value": "kseniya",
                "label": "Kseniya (personal use only)"
              },
              {
                "value": "baya",
                "label": "Baya (personal use only)"
              },
              {
                "value": "aidar",
                "label": "Aidar (personal use only)"
              },
              {
                "value": "eugene",
                "label": "Eugene (personal use only)"
              }
            ]
          },
          {
            "key": "voice",
            "label": "Voice",
            "type": "select",
            "group": "Reading aloud",
            "visibleWhen": {
              "key": "engine",
              "is": "nano"
            },
            "default": "olga",
            "options": [
              {
                "value": "olga",
                "label": "Olga"
              },
              {
                "value": "tatiana",
                "label": "Tatiana"
              },
              {
                "value": "sergei",
                "label": "Sergei"
              },
              {
                "value": "alexei",
                "label": "Alexei"
              }
            ]
          },
          {
            "key": "speed",
            "label": "Speed",
            "type": "number",
            "group": "Reading aloud",
            "visibleWhen": {
              "key": "engine",
              "is": "nano"
            },
            "default": 1,
            "min": 0.5,
            "max": 2,
            "step": 0.1
          },
          {
            "key": "speakMode",
            "label": "What to read",
            "description": "Everything while it is written, or only the last part of a finished reply.",
            "type": "select",
            "group": "Reading aloud",
            "default": "live",
            "options": [
              {
                "value": "live",
                "label": "Everything, live"
              },
              {
                "value": "answer",
                "label": "The final answer only"
              }
            ]
          }
        ]
      }
    ],
    "command": [
      {
        "id": "voice-status",
        "label": "Check voice types",
        "description": "Tells for each voice type whether it can speak now, or why not."
      },
      {
        "id": "speaker-add",
        "label": "Add speaker",
        "description": "Create a speaker whose recordings a cloned voice can follow.",
        "group": "Speakers",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "name",
            "label": "Name",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "speaker-list",
        "label": "Show speakers",
        "description": "List the speakers, their recordings and where they speak.",
        "group": "Speakers",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "speaker",
            "label": "Speaker ID",
            "description": "Leave empty for all. One speaker is shown with full transcripts.",
            "type": "string"
          }
        ]
      },
      {
        "id": "speaker-bind",
        "label": "Choose who speaks",
        "description": "Pick the speaker for this chat or for all other chats.",
        "group": "Speakers",
        "advanced": false,
        "optional": true,
        "requiresChatOn": {
          "key": "to",
          "is": "chat"
        },
        "fields": [
          {
            "key": "speaker",
            "label": "Speaker ID",
            "description": "Show speakers lists the IDs. Leave empty to remove the choice.",
            "type": "string"
          },
          {
            "key": "to",
            "label": "Speaks in",
            "type": "select",
            "default": "chat",
            "options": [
              {
                "value": "chat",
                "label": "This chat"
              },
              {
                "value": "default",
                "label": "Chats without their own speaker"
              }
            ]
          }
        ]
      },
      {
        "id": "clip-import",
        "label": "Add recording",
        "description": "Give a speaker a WAV recording for one emotion.",
        "group": "Recordings",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "speaker",
            "label": "Speaker ID",
            "description": "Show speakers lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "emotion",
            "label": "Emotion",
            "type": "select",
            "required": true,
            "default": "neutral",
            "options": [
              {
                "value": "neutral",
                "label": "Neutral"
              },
              {
                "value": "warm",
                "label": "Warm"
              },
              {
                "value": "excited",
                "label": "Excited"
              },
              {
                "value": "serious",
                "label": "Serious"
              },
              {
                "value": "sad",
                "label": "Sad"
              },
              {
                "value": "playful",
                "label": "Playful"
              }
            ]
          },
          {
            "key": "transcript",
            "label": "What is said",
            "description": "The exact words of the recording.",
            "type": "string",
            "multiline": true,
            "required": true
          },
          {
            "key": "path",
            "label": "WAV file",
            "description": "The full path of a file on this computer.",
            "type": "string",
            "fileExtensions": [
              "wav"
            ],
            "placeholder": "D:\\Recordings\\hello.wav",
            "required": true
          },
          {
            "key": "gainDb",
            "label": "Loudness, dB",
            "description": "From -12 to 12. Leave empty to keep the loudness of the recording.",
            "type": "string"
          }
        ]
      },
      {
        "id": "clip-purge",
        "label": "Delete recording for good",
        "description": "Remove a recording and its transcript. This cannot be undone.",
        "group": "Recordings",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "clip",
            "label": "Recording ID",
            "description": "The sha256 of the recording in Show speakers.",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "emotion-resolve",
        "label": "Check the recording for an emotion",
        "description": "Show which recording would be used, without speaking.",
        "group": "Recordings",
        "advanced": true,
        "optional": true,
        "requiresChatOn": {
          "key": "speaker",
          "is": ""
        },
        "fields": [
          {
            "key": "emotion",
            "label": "Emotion",
            "type": "select",
            "required": true,
            "default": "neutral",
            "options": [
              {
                "value": "neutral",
                "label": "Neutral"
              },
              {
                "value": "warm",
                "label": "Warm"
              },
              {
                "value": "excited",
                "label": "Excited"
              },
              {
                "value": "serious",
                "label": "Serious"
              },
              {
                "value": "sad",
                "label": "Sad"
              },
              {
                "value": "playful",
                "label": "Playful"
              }
            ]
          },
          {
            "key": "speaker",
            "label": "Speaker ID",
            "description": "Leave empty for the speaker of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "item-voice-detail",
        "label": "Show voice for this item",
        "group": "Speakers",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "itemId",
            "label": "Item ID",
            "type": "string"
          },
          {
            "key": "itemName",
            "label": "Item name",
            "type": "string"
          }
        ]
      }
    ],
    "sidebar.itemSection": [
      {
        "id": "item-voice",
        "title": "Voice",
        "detailCommand": "item-voice-detail",
        "commands": [
          "speaker-add",
          "speaker-bind",
          "clip-import",
          "clip-purge",
          "speaker-list"
        ]
      }
    ]
  },
  "activation": [
    "chat.enabled",
    "command"
  ]
};

it("audit_v11_control: never replaces a different archive", () => {
  const outDir = join(temp, "collisions");
  mkdirSync(outDir);
  for (const version of ["0.1.0", "0.7.1"]) {
    const path = join(outDir, `voice-${version}.flockplugin`);
    writeFileSync(path, "existing");
    assert.throws(() => pack({ outDir, version }), PackError);
    assert.equal(readFileSync(path, "utf8"), "existing");
  }
});

it("audit_v11_regression: defaults to the last version", () => {
  const { path, files } = pack({ outDir: join(temp, "default") });
  assert.match(path, /voice-0\.7\.1\.flockplugin$/);
  assert.equal(JSON.parse(files.get("plugin.json")).version, "0.7.1");
});

it("keeps the manifest of 0.6.2, which adds setup and pages to 0.6.0", () => {
  const next = JSON.parse(readFileSync(join(VOICE, "build/plugin-0.6.2.json"), "utf8"));
  assert.equal(next.version, "0.6.2");
  const fields = next.contributes.command.find(({ id }) => id === "speaker-list").fields;
  assert.equal(fields.pop().key, "afterClip");
  for (const field of next.contributes["settings.schema"][0].fields) {
    if (!["engine", "qwenVoice", "sileroVoice", "voice"].includes(field.key)) continue;
    assert.equal(field.setupCommand, "voice-setup");
    delete field.setupCommand;
  }
  assert.equal(next.permissions.pop(), "network");
  assert.equal(next.contributes.command.splice(1, 1)[0].id, "voice-setup");
  assert.equal(next.minApp, "0.6.4");
  delete next.installTerms;
  assert.deepEqual({ ...next, version: "0.6.0", minApp: "0.6.2" }, manifest060);
});

it("audit_f_08_regression: resumes without rewriting an identical archive", () => {
  const outDir = join(temp, "resume");
  const { path, sha256 } = pack({ outDir });
  const before = statSync(path, { bigint: true });
  assert.equal(pack({ outDir }).sha256, sha256);
  const after = statSync(path, { bigint: true });
  assert.equal(after.ino, before.ino);
  assert.equal(after.mtimeNs, before.mtimeNs);
  assert.equal(digest(readFileSync(path)), sha256);
});

describe("the package of 0.6.2", () => {
  const version = "0.6.2";
  const { path, files, sha256 } = pack({ outDir: join(temp, "out"), version });
  const older = pack({ outDir: join(temp, "out"), version: "0.5.0" });

  it("is deterministic and adds setup to the manifest and library commands", () => {
    assert.match(path, /voice-0\.6\.2\.flockplugin$/);
    assert.deepEqual(files.get("plugin.json"), readFileSync(join(VOICE, "build/plugin-0.6.2.json")));
    const again = pack({ outDir: join(temp, "again"), version });
    assert.equal(again.sha256, sha256);
    const common = [...files.keys()].filter((path) => !path.startsWith("backend/setup/"));
    assert.deepEqual(common, [...older.files.keys()]);
    assert.deepEqual(
      common.filter((name) => !files.get(name).equals(older.files.get(name))),
      ["backend/commands.mjs", "backend/index.mjs", "plugin.json", "SHA256SUMS"],
    );
  });

  it("opens a 0.5.0 library without migration and reads item details without writing", async (t) => {
    const dataDir = mkdtempSync(join(temp, "shared-schema-5-"));
    const start = async (pkg, api) => {
      const root = mkdtempSync(join(temp, "unpacked-"));
      for (const [file, data] of pkg) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), data);
      }
      const { child, host, exited } = startBackend(join(root, "backend/index.mjs"));
      t.after(() => child.kill());
      const init = await host.request("initialize", { hostApi: api, dataDir });
      assert.equal(init.hostApi, `^${api}`);
      await host.request("activate");
      return {
        run: (command, args, chat) =>
          host.request("command.invoke", { command, args, chat }),
        async stop() {
          await host.request("deactivate");
          assert.equal(await exited, 0);
        },
      };
    };
    const old = await start(older.files, "1.4");
    const { speaker } = await old.run("speaker-add", { name: "Reader" });
    await old.run("speaker-bind", { speaker }, "c1");
    const source = join(temp, "sample.wav");
    const transcript = "First line.\nSecond line.";
    writeFileSync(source, wav(555));
    const { clip } = await old.run("clip-import", {
      speaker, emotion: "neutral", path: source, transcript,
    });
    await old.stop();
    const state = () => readFileSync(join(dataDir, "state.json"));
    const before = state();
    const current = await start(files, "1.5");
    const args = { itemId: "i1", itemName: "River" };
    assert.deepEqual(await current.run("item-voice-detail", args, "c1"), {
      values: { speaker, name: "River", to: "chat" },
    });
    const listed = await current.run("speaker-list", { speaker });
    assert.equal(listed.speaker.clips[0].transcript, transcript);
    await current.stop();
    assert.deepEqual(state(), before);
    assert.deepEqual(
      readFileSync(join(dataDir, "library/clips", `${clip.sha256}.wav`)),
      readFileSync(source),
    );
  });
});

describe("the package of 0.7.1", () => {
  const { path, files, sha256 } = pack({ outDir: join(temp, "out") });
  const older = pack({ outDir: join(temp, "out"), version: "0.6.2" });
  const unpack = (from) => {
    const root = mkdtempSync(join(temp, "unpacked-"));
    for (const [file, data] of from) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), data);
    }
    return join(root, "backend", "index.mjs");
  };

  it("holds the files of 0.6.2 and no other, on the same schema of the data", () => {
    assert.match(path, /voice-0\.7\.1\.flockplugin$/);
    assert.deepEqual([...files.keys()], [...older.files.keys()]);
    assert.deepEqual(files.get("plugin.json"), readFileSync(join(VOICE, "plugin.json")));
    assert.equal(pack({ outDir: join(temp, "again") }).sha256, sha256);
    const [next, before] = [files, older.files].map((from) => JSON.parse(from.get("plugin.json")));
    const { contributes, ...rest } = next;
    const { contributes: _, ...kept } = before;
    assert.deepEqual(rest, { ...kept, version: "0.7.1", hostApi: "^1.7", minApp: "0.6.5" });
    assert.equal(rest.dataSchema, 5);
    assert.match(files.get("backend/library.mjs").toString(), /decodeWavForPreview/);
  });

  it("keeps its new commands out of the packages before it", () => {
    for (const version of ["0.2.0", "0.3.0", "0.5.0", "0.6.2"]) {
      const text = pack({ outDir: join(temp, "out"), version }).files.get("backend/commands.mjs").toString();
      assert.doesNotMatch(text, /"(speaker-(rename|delete|options|collection)|clip-collection)": limited/, version);
      assert.equal(text.includes('"item-voice-detail": limited'), version === "0.6.2", version);
    }
    assert.match(files.get("backend/commands.mjs").toString(), /"clip-collection": limited/);
  });

  it("takes over the data of 0.6.2 without a migration, and gives it back", async (t) => {
    const dataDir = mkdtempSync(join(temp, "shared-0.6.2-"));
    const settingsFile = join(dataDir, "flock-settings.json");
    const chosen = {
      engine: "silero", qwenVoice: "custom", sileroVoice: "ru_vika",
      voice: "sergei", speed: 1.3, speakMode: "answer",
    };
    writeFileSync(settingsFile, JSON.stringify(chosen));
    const start = async (from, hostApi) => {
      const { child, host, exited } = startBackend(unpack(from));
      t.after(() => child.kill());
      const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
      const { version } = await host.request("initialize", { hostApi, dataDir, settings });
      assert.equal((await host.request("activate")).engine.code, "runtime_missing");
      return {
        version, host,
        run: (command, args, chat) => host.request("command.invoke", { command, args, chat }),
        async stop() {
          await host.request("deactivate");
          assert.equal(await exited, 0);
        },
      };
    };
    const source = (tone) => {
      const file = join(temp, `sample-${tone}.wav`);
      writeFileSync(file, wav(tone));
      return file;
    };
    const old = await start(older.files, "1.5");
    assert.equal(old.version, "0.6.2");
    const { speaker } = await old.run("speaker-add", { name: "Reader" });
    const add = (backend, emotion, tone, gainDb) => backend.run("clip-import", {
      speaker, emotion, transcript: `Sample ${emotion}.`, path: source(tone), gainDb,
    });
    const { clip: neutral } = await add(old, "neutral", 611, "");
    const { clip: warm } = await add(old, "warm", 612, "-4.5");
    await old.run("speaker-bind", { speaker, to: "default" });
    await old.run("speaker-bind", { speaker }, "c1");
    await assert.rejects(old.run("speaker-collection"), { message: "Voice has no such command" });
    await old.stop();
    const state = () => readFileSync(join(dataDir, "state.json"), "utf8");
    const before = state();

    const current = await start(files, "1.7");
    assert.equal(current.version, "0.7.1");
    assert.equal(state(), before);
    const { items } = await current.run("speaker-collection", undefined, "c1");
    assert.deepEqual(items.map(({ title, count, flags }) => [title, count, flags]),
      [["Reader", 2, { isDefault: true, ready: true }]]);
    const { items: clips } = await current.run("clip-collection", { speaker });
    assert.deepEqual(clips.map(({ id, meta }) => [id, meta]), [
      [neutral.sha256, "0:01.5 · WAV 16 kHz mono · 0 dB"],
      [warm.sha256, "0:01.5 · WAV 16 kHz mono · -4.5 dB"],
    ]);
    assert.equal(state(), before);
    // Nothing is installed here, so nothing can play it. It says so.
    const listen = (named) => current.run("clip-preview", { action: "play", ...named });
    const silent = { message: /^No voice is installed to play this with\./ };
    for (const named of [{ clip: warm.sha256 }, { speaker }])
      await assert.rejects(listen(named), silent);
    await assert.rejects(listen({ sileroVoice: "ru_vika" }),
      { message: "Russian voices are not installed. Open Voice settings to prepare them." });
    await current.host.request("settings.changed", { key: "engine", value: "qwen" });
    // The recordings of the package need no model. They were found and are whole.
    for (const qwenVoice of ["masha-lively", "dima-warm", "sveta", "dima-low"])
      await assert.rejects(listen({ qwenVoice }), silent);
    await current.host.request("settings.changed", { key: "engine", value: "silero" });
    for (const message of ["settings.check", "settings.changed"])
      await assert.rejects(current.host.request(message, { key: "defaultSpeaker", value: speaker }),
        (error) => error.data.code === "invalid_params");
    // What only 0.7.1 can do leaves data that 0.6.2 reads.
    await current.run("speaker-rename", { speaker, name: "Narrator" });
    const { clip: sad } = await add(current, "sad", 613, 2.5);
    const { speaker: other } = await current.run("speaker-add", { name: "Guest" });
    await current.run("speaker-bind", { speaker: other }, "c2");
    await current.run("speaker-delete", { speaker: other });
    await current.stop();
    const { schemaVersion, librarySchemaVersion, speakerBindings, ...rest } = JSON.parse(state());
    assert.deepEqual([schemaVersion, librarySchemaVersion], [2, 1]);
    assert.deepEqual(Object.keys(rest), ["settings", "speakers"]);
    assert.deepEqual(speakerBindings, { default: speaker, "chat:c1": speaker });
    assert.deepEqual(JSON.parse(readFileSync(settingsFile, "utf8")), chosen);

    const back = await start(older.files, "1.5");
    const { speaker: listed } = await back.run("speaker-list", { speaker });
    assert.equal(listed.name, "Narrator");
    assert.deepEqual(listed.clips.map(({ sha256: id, gainDb }) => [id, gainDb]),
      [[neutral.sha256, undefined], [warm.sha256, -4.5], [sad.sha256, 2.5]]);
    await back.stop();
    // The control: 0.6.2 would not start with a seventh setting.
    writeFileSync(settingsFile, JSON.stringify({ ...chosen, defaultSpeaker: speaker }));
    await assert.rejects(start(older.files, "1.5"), { message: "settings hold an unknown key" });
  });
});

describe("the builder refuses", () => {
  const outDir = join(temp, "refused");
  after(() => assert.ok(!existsSync(outDir), "a refused package was written"));

  it("a missing file", () => {
    const root = copy("missing");
    rmSync(join(root, "src/turn/turn.mjs"));
    assert.throws(
      () => pack({ outDir, root, version: "0.1.0" }),
      refused(/turn\.mjs is missing/),
    );
  });

  it("a backend file that is not in the list", () => {
    for (const name of ["extra.mjs", "verification.log"]) {
      const root = copy(`extra-${name}`);
      writeFileSync(join(root, "backend", name), "");
      assert.throws(() => pack({ outDir, root, version: "0.1.0" }), refused(/not in the list/));
    }
    const root = copy("extra-data");
    mkdirSync(join(root, "backend/data"));
    assert.throws(() => pack({ outDir, root, version: "0.1.0" }), refused(/not in the list/));
  });

  for (const name of [
    "data/state.json",
    "backend/data/state.json",
    "logs/voice.txt",
    "backend/logs/voice.txt",
    "backend/library/clips/a.txt",
    "backend/src/library/state.json",
    "backend/src/library/library/clip.mjs",
    "backend/src/filter/verification.log",
    "backend/voice.wav",
    "backend/model.onnx",
    "backend/model.safetensors",
    "backend/ve.pt",
    "backend/audiovae.pth",
    "backend/ggml-small.bin",
    "backend/whisper-cli.exe",
    "backend/src/capture/data/a.txt",
    "backend/.env",
    "backend/rpc.test.mjs",
    "backend/testing/host.mjs",
    "backend/presets/me.wav",
    "backend/presets/sveta.WAV",
    "backend/library/clips/0123456789abcdef.wav",
    "backend/library/state.json",
    "backend/__pycache__/tts_nano_worker.cpython-312.pyc",
    "backend/tts_nano_worker.pyc",
    "backend/../secret.mjs",
    "/backend/index.mjs",
    "backend\\index.mjs",
    "readme.md",
  ])
    it(`the listed file ${name}`, () => {
      const files = [...FILES, [name, "plugin.json"]];
      assert.throws(() => pack({ outDir, files }), PackError);
    });

  it("a file with a path into the home folder", () => {
    const home = homedir();
    for (const [index, data] of [
      home,
      home.replaceAll("\\", "/").toUpperCase(),
      JSON.stringify(home),
      Buffer.from(home, "utf16le"),
      Buffer.from(` ${home}`, "utf16le").subarray(1),
    ].entries()) {
      const root = copy(`home-${index}`);
      writeFileSync(join(root, "backend/errors.mjs"), data);
      assert.throws(
        () => pack({ outDir, root, version: "0.1.0" }),
        refused(/private text/),
        index,
      );
    }
  });

  it("a version that is not planned", () => {
    for (const version of [
      "0.1.2",
      "0.3.2",
      "0.4.1",
      "0.5.1",
      "0.6.0",
      "0.7.0",
      "",
      "toString",
    ])
      assert.throws(
        () => pack({ outDir, version }),
        refused(/There is no version/),
      );
  });

  it("a manifest that is not the one of the last version", () => {
    const root = copy("other-manifest");
    const text = readFileSync(join(VOICE, "plugin.json"), "utf8");
    for (const [from, to] of [
      ['"dataSchema": 5', '"dataSchema": 4'],
      ['"version": "0.7.1"', '"version": "0.6.2"'],
      ['"version": "0.7.1"', '"version": "0.7.2"'],
    ]) {
      assert.ok(text.includes(from), from);
      writeFileSync(join(root, "plugin.json"), text.replace(from, to));
      assert.throws(() => pack({ outDir, root, version: "0.1.0" }), refused(/does not describe/));
    }
    // Nor is the manifest of 0.4.0 that of the last version.
    cpSync(join(VOICE, "build/plugin-0.4.0.json"), join(root, "plugin.json"));
    assert.throws(() => pack({ outDir, root, version: "0.1.0" }), refused(/does not describe/));
  });

  it("a manifest the host would refuse", () => {
    const root = copy("manifest");
    writeFileSync(join(root, "plugin.json"), "{}");
    assert.throws(() => pack({ outDir, root, version: "0.1.0" }), ManifestError);
  });
});

describe("the check of a finished package finds", () => {
  const { path } = pack({ outDir: join(temp, "tampered") });
  const original = [...readZip(readFileSync(path))];
  const verify = (change) => {
    const files = new Map(original);
    change(files);
    return () => verifyPackage(writeZip([...files]));
  };

  it("nothing wrong with the original", () => {
    assert.doesNotThrow(verify(() => {}));
  });
  it("audit_f_08_control: rejects extra checksum data and case aliases", () => {
    const sums = new Map(original).get("SHA256SUMS").toString();
    const first = sums.slice(0, sums.indexOf("\n") + 1);
    for (const text of [sums + "trailing", `${"0".repeat(64)}  SHA256SUMS\n${sums}`, first + sums]) {
      const change = (files) => files.set("SHA256SUMS", Buffer.from(text));
      assert.throws(verify(change), refused(/SHA256SUMS/));
    }
    const alias = (files) => files.set("PLUGIN.JSON", files.get("plugin.json"));
    assert.throws(verify(alias), refused(/only by case/));
  });
  it("a changed file", () => {
    const change = (files) =>
      files.set("backend/rpc.mjs", Buffer.from("changed"));
    assert.throws(verify(change), refused(/rpc\.mjs was changed/));
  });
  it("an added file", () => {
    const change = (files) => files.set("backend/new.mjs", Buffer.from(""));
    assert.throws(verify(change), refused(/new\.mjs is not listed/));
  });
  it("an added ui script", () => {
    const change = (files) => files.set("ui/index.js", Buffer.from(""));
    assert.throws(verify(change), refused(/no place in a package/));
  });
  it("a removed file", () => {
    const change = (files) => files.delete("backend/rpc.mjs");
    assert.throws(verify(change), refused(/rpc\.mjs is missing/));
  });
  it("a damaged archive", () => {
    const bytes = Buffer.from(readFileSync(path));
    bytes[200] ^= 1;
    assert.throws(() => verifyPackage(bytes), /not a package/);
  });
});

describe("the manifest", () => {
  const readJson = (path) =>
    JSON.parse(readFileSync(join(VOICE, path), "utf8"));
  /** That of 0.3.0, which shows more of the rules than the one after it. */
  const manifest = readJson("build/plugin-0.3.0.json");
  const manifest031 = readJson("build/plugin-0.3.1.json");
  const manifest040 = readJson("build/plugin-0.4.0.json");
  const manifest050 = readJson("build/plugin-0.5.0.json");
  const manifest062 = readJson("build/plugin-0.6.2.json");
  const last = readJson("plugin.json");
  const read = (value) => readManifest(Buffer.from(JSON.stringify(value)));
  const backend = (entry, kind = "node") => ({ backend: { kind, entry } });

  it("of 0.1.0 asks for what that version needs", () => {
    const { files } = pack({ outDir: join(temp, "first"), version: "0.1.0" });
    const { contributes, ...rest } = readManifest(files.get("plugin.json"));
    assert.deepEqual(rest, {
      id: "voice",
      version: "0.1.0",
      hostApi: "^1.0",
      minApp: "0.6.2",
      dataSchema: 1,
      backend: { kind: "node", entry: "backend/index.mjs" },
      permissions: [
        "ui",
        "chat.events:text",
        "chat.message:read",
        "device.audio",
        "process.spawn",
      ],
      activation: ["chat.enabled", "command"],
    });
    const ids = Object.entries(contributes).map(([kind, entries]) => [
      kind,
      entries.map(({ id }) => id),
    ]);
    assert.deepEqual(Object.fromEntries(ids), {
      "chat.toggle": ["speak-replies"],
      "message.action": ["speak", "stop"],
      "chat.status": ["speech"],
      "settings.schema": ["settings"],
    });
    const { fields } = contributes["settings.schema"][0];
    assert.deepEqual(
      fields.map(({ key }) => key),
      ["voice", "speed", "speakMode"],
    );
  });

  it("of an older version has no part of 0.2.0", () => {
    for (const version of ["0.1.0", "0.1.1"]) {
      const { files } = pack({ outDir: join(temp, "older"), version });
      const older = readManifest(files.get("plugin.json"));
      // A host of API 1.0 would refuse each of these.
      assert.ok(!older.permissions.includes("chat.input"), version);
      assert.ok(!Object.hasOwn(older, "name"), version);
      assert.ok(!Object.hasOwn(older, "description"), version);
      assert.ok(!Object.hasOwn(older.contributes, "command"), version);
    }
  });

  it("of 0.2.0 has two actions, the old engines, and no part of API 1.3", () => {
    const outDir = join(temp, "older");
    const { files } = pack({ outDir, version: "0.2.0" });
    const text = files.get("plugin.json").toString();
    const { hostApi, contributes } = readManifest(files.get("plugin.json"));
    assert.equal(hostApi, "^1.0");
    assert.deepEqual(
      contributes["message.action"].map(({ id }) => id),
      ["speak", "stop"],
    );
    const [{ fields }] = contributes["settings.schema"];
    const engine = fields.find(({ key }) => key === "engine");
    assert.equal(engine.default, "nano");
    assert.deepEqual(
      engine.options.map(({ value }) => value),
      ["voxcpm2", "chatterbox", "nano"],
    );
    assert.doesNotMatch(
      text,
      /silero|activeLabel|activeIcon|visibleWhen|requiresChatOn/i,
    );
  });

  it("of 0.3.0 asks for no more rights than 0.2.0", () => {
    const { contributes, version, dataSchema, permissions } = read(manifest);
    assert.deepEqual([version, dataSchema], ["0.3.0", 2]);
    const { files } = pack({ outDir: join(temp, "first"), version: "0.1.0" });
    const first = readManifest(files.get("plugin.json"));
    assert.deepEqual(
      permissions.filter((name) => !first.permissions.includes(name)),
      ["chat.input"],
    );
    assert.ok(first.permissions.every((name) => permissions.includes(name)));
    assert.equal(manifest.hostApi, "^1.3");
    assert.equal(manifest.minApp, "0.6.2");
    assert.equal(manifest.name, "Voice");
    // An app without commands still takes the plugin.
    assert.ok(contributes.command.every(({ optional }) => optional));
  });

  it("of 0.3.0 has one button that reads and stops", () => {
    assert.deepEqual(manifest.contributes["message.action"], [
      {
        id: "speak",
        label: "Read aloud",
        icon: "volume",
        activeLabel: "Stop reading aloud",
        activeIcon: "stop",
        roles: ["assistant"],
        readsMessage: true,
      },
    ]);
  });

  it("of 0.3.0 groups its settings and hides what has no effect", () => {
    const [{ fields }] = manifest.contributes["settings.schema"];
    assert.deepEqual(
      fields.map(({ key, group, visibleWhen, default: value }) => [
        group,
        key,
        value,
        visibleWhen,
      ]),
      [
        ["Reading aloud", "engine", "silero", undefined],
        [
          "Reading aloud",
          "sileroVoice",
          "ru_ekaterina",
          { key: "engine", is: "silero" },
        ],
        ["Reading aloud", "voice", "olga", { key: "engine", is: "nano" }],
        [
          "Reading aloud",
          "device",
          "cuda",
          { key: "engine", is: ["voxcpm2", "chatterbox"] },
        ],
        ["Reading aloud", "speed", 1, { key: "engine", is: "nano" }],
        ["Reading aloud", "speakMode", "live", undefined],
        ["Dictation", "dictation", false, undefined],
        ["Dictation", "recognizer", "gigaam", { key: "dictation", is: true }],
      ],
    );
  });

  it("of 0.3.0 offers the voices of both models, the personal ones by name", () => {
    const [{ fields }] = manifest.contributes["settings.schema"];
    const { options } = fields.find(({ key }) => key === "sileroVoice");
    const { open, personal } = MODELS;
    assert.deepEqual(
      options.map(({ value }) => value),
      [...open.voices, ...personal.voices],
    );
    for (const { value, label } of options)
      assert.equal(
        label.endsWith(" (personal use only)"),
        personal.voices.includes(value),
        value,
      );
  });

  it("of 0.3.0 says which commands need the chat", () => {
    const rules = manifest.contributes.command
      .filter(({ requiresChatOn }) => requiresChatOn !== undefined)
      .map(({ id, requiresChatOn }) => [id, requiresChatOn]);
    assert.deepEqual(Object.fromEntries(rules), {
      "speaker-bind": { key: "to", is: "chat" },
      "emotion-resolve": { key: "speaker", is: "" },
      "dictation-start": true,
      "dictation-stop": true,
    });
  });

  it("of 0.3.1 offers only what can be installed", () => {
    const { contributes, ...rest } = read(manifest031);
    assert.deepEqual(rest, {
      id: "voice",
      version: "0.3.1",
      name: "Voice",
      description: "Reads replies aloud.",
      hostApi: "^1.3",
      minApp: "0.6.2",
      dataSchema: 3,
      backend: { kind: "node", entry: "backend/index.mjs" },
      permissions: [
        "ui",
        "chat.events:text",
        "chat.message:read",
        "device.audio",
        "process.spawn",
      ],
      activation: ["chat.enabled", "command"],
    });
    const ids = Object.entries(contributes).map(([kind, entries]) => [
      kind,
      entries.map(({ id }) => id),
    ]);
    assert.deepEqual(Object.fromEntries(ids), {
      "chat.toggle": ["speak-replies"],
      "message.action": ["speak"],
      "chat.status": ["speech"],
      "settings.schema": ["settings"],
    });
    assert.doesNotMatch(
      JSON.stringify(manifest031),
      /voxcpm|chatterbox|clon|dictat|recogni|speaker|clip|record|microphone|cuda|"device"|chat\.input/i,
    );
  });

  it("of 0.3.1 has the settings of the two voice types and no other", () => {
    const [{ fields }] = manifest031.contributes["settings.schema"];
    const silero = { key: "engine", is: "silero" };
    const nano = { key: "engine", is: "nano" };
    assert.deepEqual(
      fields.map(({ key, visibleWhen, default: value }) => [
        key,
        value,
        visibleWhen,
      ]),
      [
        ["engine", "silero", undefined],
        ["sileroVoice", "ru_ekaterina", silero],
        ["voice", "olga", nano],
        ["speed", 1, nano],
        ["speakMode", "live", undefined],
      ],
    );
    const [engine, ...others] = fields;
    assert.deepEqual(engine.options, [
      { value: "silero", label: "Russian voices" },
      { value: "nano", label: "Compact" },
    ]);
    // What stays is as it was, so a choice made in 0.3.0 still fits.
    const [before] = manifest.contributes["settings.schema"];
    for (const field of others)
      assert.deepEqual(
        field,
        before.fields.find(({ key }) => key === field.key),
      );
    for (const kind of ["chat.toggle", "message.action"])
      assert.deepEqual(
        manifest031.contributes[kind],
        manifest.contributes[kind],
      );
  });

  it("of 0.4.0 asks for no more rights than 0.3.1, and says what binds", () => {
    const { contributes, description, ...rest } = read(manifest040);
    const { contributes: before, description: _, ...older } = manifest031;
    const changed = { version: "0.4.0", hostApi: "^1.4", dataSchema: 4 };
    assert.deepEqual(rest, { ...older, ...changed });
    assert.equal(
      description,
      "Reads replies aloud. Contains voice recordings under OpenRAIL: obtaining, installing or redistributing this package binds you to the use restrictions in Section 2 of its LICENSE.md.",
    );
    const { command, "settings.schema": settings, ...others } = contributes;
    const { "settings.schema": __, ...kept } = before;
    assert.deepEqual(others, kept);
    assert.deepEqual(
      command.map(({ id, label, fields }) => [id, label, fields]),
      [["voice-status", "Check voice types", undefined]],
    );
    assert.deepEqual(
      settings.map(({ id }) => id),
      ["settings"],
    );
  });

  it("of 0.4.0 adds the natural voices to the settings and changes no other", () => {
    const fieldsOf = ({ contributes }) =>
      contributes["settings.schema"][0].fields;
    const [engine, qwenVoice, ...others] = fieldsOf(manifest040);
    const [oldEngine, ...before] = fieldsOf(manifest031);
    assert.deepEqual(others, before);
    assert.deepEqual(engine.options, [
      { value: "qwen", label: "Natural voices" },
      ...oldEngine.options,
    ]);
    assert.equal(engine.default, "silero");
    assert.match(engine.description, /6\.5 GB of free memory/);
    assert.deepEqual(
      [qwenVoice.key, qwenVoice.default, qwenVoice.visibleWhen],
      ["qwenVoice", "masha-lively", { key: "engine", is: "qwen" }],
    );
    assert.deepEqual(
      qwenVoice.options.map(({ value }) => value),
      ["masha-lively", "dima-warm", "sveta", "dima-low"],
    );
  });

  it("of 0.5.0 asks for no more rights than 0.4.0, and says the same about what binds", () => {
    const { contributes, ...rest } = read(manifest050);
    const { contributes: before, ...older } = manifest040;
    assert.deepEqual(rest, { ...older, version: "0.5.0", dataSchema: 5 });
    assert.deepEqual(
      [rest.hostApi, rest.minApp, rest.permissions],
      [
        "^1.4",
        "0.6.2",
        [
          "ui",
          "chat.events:text",
          "chat.message:read",
          "device.audio",
          "process.spawn",
        ],
      ],
    );
    assert.ok(rest.description.length <= 200);
    for (const words of [
      "OpenRAIL",
      "binds you",
      "Section 2 of its LICENSE.md",
    ])
      assert.ok(rest.description.includes(words), words);
    const { command, "settings.schema": _, ...others } = contributes;
    const { command: oldCommands, "settings.schema": __, ...kept } = before;
    assert.deepEqual(others, kept);
    assert.deepEqual(command[0], oldCommands[0]);
    assert.doesNotMatch(
      JSON.stringify(manifest050),
      /voxcpm|chatterbox|dictat|recogni|microphone|cuda|"device"|chat\.input/i,
    );
  });

  it("of 0.5.0 adds the speaker from the library to the natural voices, and changes no other setting", () => {
    const fieldsOf = ({ contributes }) =>
      contributes["settings.schema"][0].fields;
    const [engine, qwenVoice, ...others] = fieldsOf(manifest050);
    const [oldEngine, oldVoice, ...before] = fieldsOf(manifest040);
    assert.deepEqual([engine, others], [oldEngine, before]);
    const { options, ...rest } = qwenVoice;
    const { options: oldOptions, ...oldRest } = oldVoice;
    assert.deepEqual(rest, oldRest);
    assert.equal(rest.default, "masha-lively");
    assert.deepEqual(options, [
      ...oldOptions,
      { value: "custom", label: "Speaker from library" },
    ]);
    assert.equal(options.length, 5);
  });

  it("of 0.5.0 has the commands of the speaker library as 0.3.0 had them, and the loudness of a recording", () => {
    const [status, ...commands] = manifest050.contributes.command;
    assert.equal(status.id, "voice-status");
    const before = manifest.contributes.command.filter(
      ({ id }) => !id.startsWith("dictation"),
    );
    const isGain = ({ key }) => key === "gainDb";
    assert.deepEqual(
      commands.map(({ fields, ...command }) => ({
        ...command,
        fields: fields.filter((field) => !isGain(field)),
      })),
      before,
    );
    const forms = commands.map(({ id, fields }) => [
      id,
      fields.map(({ key, required }) => (required ? `${key}!` : key)),
    ]);
    assert.deepEqual(forms, [
      ["speaker-add", ["name!"]],
      ["speaker-list", ["speaker"]],
      ["speaker-bind", ["speaker", "to"]],
      [
        "clip-import",
        ["speaker!", "emotion!", "transcript!", "path!", "gainDb"],
      ],
      ["clip-purge", ["clip!"]],
      ["emotion-resolve", ["emotion!", "speaker"]],
    ]);
    const fieldOf = (command, key) =>
      commands
        .find(({ id }) => id === command)
        .fields.find((field) => field.key === key);
    // A form sends a text, and an empty field keeps the recording as it is.
    assert.deepEqual(fieldOf("clip-import", "gainDb"), {
      key: "gainDb",
      label: "Loudness, dB",
      description:
        "From -12 to 12. Leave empty to keep the loudness of the recording.",
      type: "string",
    });
    for (const command of ["clip-import", "emotion-resolve"])
      assert.deepEqual(
        fieldOf(command, "emotion").options.map(({ value }) => value),
        [...EMOTIONS],
      );
    // An app without commands still takes the plugin, and only two of them
    // ever need the chat.
    assert.ok(commands.every(({ optional }) => optional === true));
    const rules = commands
      .filter(({ requiresChatOn }) => requiresChatOn !== undefined)
      .map(({ id, requiresChatOn }) => [id, requiresChatOn]);
    assert.deepEqual(Object.fromEntries(rules), {
      "speaker-bind": { key: "to", is: "chat" },
      "emotion-resolve": { key: "speaker", is: "" },
    });
  });

  it("of 0.6.0 adds an item section and recording editors on schema 5", () => {
    const { contributes, ...rest } = structuredClone(manifest060);
    const { contributes: before, ...older } = manifest050;
    assert.deepEqual(rest, { ...older, version: "0.6.0", hostApi: "^1.5" });
    const { "sidebar.itemSection": sections, command, ...kept } = contributes;
    assert.deepEqual(sections, [{
      id: "item-voice",
      title: "Voice",
      detailCommand: "item-voice-detail",
      commands: ["speaker-add", "speaker-bind", "clip-import", "clip-purge", "speaker-list"],
    }]);
    const detail = command.pop();
    assert.equal(detail.id, sections[0].detailCommand);
    assert.ok(!Object.hasOwn(detail, "requiresChatOn"));
    assert.deepEqual(
      detail.fields.map(({ key, type, required = false }) => [key, type, required]),
      [["itemId", "string", false], ["itemName", "string", false]],
    );
    const { fields } = command.find(({ id }) => id === "clip-import");
    const path = fields.find(({ key }) => key === "path");
    const transcript = fields.find(({ key }) => key === "transcript");
    assert.deepEqual(path.fileExtensions, ["wav"]);
    assert.equal(transcript.multiline, true);
    delete path.fileExtensions;
    delete transcript.multiline;
    assert.deepEqual({ ...kept, command }, before);
  });

  it("accepts one editor per command string within the API 1.5 limits", () => {
    const input = (options, hostApi = "^1.5", kind = "command") => {
      const fields = [{ key: "text", label: "Text", type: "string", ...options }];
      const contributes = { [kind]: [{ id: "edit", label: "Edit", fields }] };
      return () => read({ ...last, hostApi, contributes });
    };
    const max = Array.from({ length: 16 }, (_, i) => String(i).padStart(16, "a"));
    input({ fileExtensions: max })();
    input({ multiline: false })();
    for (const fileExtensions of [
      null, "wav", [], [1], [""], ["WAV"], [".wav"], ["ñ"], ["w-av"],
      ["wav", "wav"], ["w".repeat(17)], [...max, "wav"],
    ])
      assert.throws(input({ fileExtensions }), ManifestError);
    for (const multiline of ["true", 1, null])
      assert.throws(input({ multiline }), ManifestError);
    for (const multiline of [true, false])
      assert.throws(input({ multiline, fileExtensions: ["wav"] }), ManifestError);
    for (const editor of [{ multiline: true }, { fileExtensions: ["wav"] }]) {
      assert.throws(input({ ...editor, type: "number" }), ManifestError);
      assert.throws(input(editor, "^1.5", "settings.schema"), ManifestError);
      assert.throws(input(editor, "^1.4"), ManifestError);
    }
  });

  it("bounds item sections and resolves their commands inside the package", () => {
    const section = manifest062.contributes["sidebar.itemSection"][0];
    const withSections = (sections, hostApi = "^1.5") => () =>
      read({
        ...manifest050,
        hostApi,
        contributes: { "sidebar.itemSection": sections, ...manifest050.contributes },
      });
    const valid = { ...section, detailCommand: "speaker-list" };
    withSections([valid])();
    assert.throws(withSections([valid], "^1.4"), ManifestError);
    const many = Array.from({ length: 7 }, (_, i) => ({ ...valid, id: `tab-${i}` }));
    assert.throws(withSections(many), ManifestError);
    for (const change of [
      { title: "two\nlines" },
      { title: "x".repeat(61) },
      { commands: [] },
      { commands: Array(13).fill("speaker-add") },
      { commands: ["speak"] },
      { detailCommand: "missing" },
    ])
      assert.throws(withSections([{ ...valid, ...change }]), ManifestError);
    const other = structuredClone(last);
    other.contributes.command[0].fields = Array.from({ length: 13 }, (_, i) => ({
      key: `text${i}`, type: "string", label: "Text",
    }));
    assert.throws(() => read(other), ManifestError);
  });

  it("of 0.7.1 offers to listen to whatever speaks, beside its picker", () => {
    const [{ fields }] = last.contributes["settings.schema"];
    const heard = fields.filter(({ previewCommand }) => previewCommand !== undefined);
    assert.deepEqual(
      heard.map(({ key, previewCommand, previewArg }) => [key, previewCommand, previewArg]),
      [
        ["qwenVoice", "clip-preview", "qwenVoice"],
        ["defaultSpeaker", "clip-preview", "speaker"],
        ["sileroVoice", "clip-preview", "sileroVoice"],
        ["voice", "clip-preview", "voice"],
      ],
    );
    // All but the one that only leads to the speakers.
    for (const { key, options = [] } of heard)
      assert.deepEqual(
        options.filter(({ playable }) => playable !== true).map(({ value }) => value),
        key === "qwenVoice" ? ["custom"] : [],
        key,
      );
  });

  it("of 0.7.1 manages the speakers in lists and changes no stored setting", () => {
    const fieldsOf = ({ contributes }) => contributes["settings.schema"][0].fields;
    const fields = structuredClone(fieldsOf(last));
    for (const field of fields) {
      delete field.previewCommand;
      delete field.previewArg;
      for (const option of field.options ?? []) delete option.playable;
    }
    const at = fields.findIndex(({ key }) => key === "defaultSpeaker");
    const [chosen] = fields.splice(at, 1);
    assert.deepEqual(
      [chosen.optionsCommand, chosen.saveCommand, chosen.saveArgKey, chosen.saveFixedArgs, chosen.manageCollectionId],
      ["speaker-options", "speaker-bind", "speaker", { to: "default" }, "speakers"],
    );
    assert.deepEqual(chosen.visibleWhen, { key: "qwenVoice", is: "custom" });
    assert.ok(!Object.hasOwn(chosen, "default"));
    const speed = fields.find(({ key }) => key === "speed");
    assert.deepEqual([speed.control, speed.displayFormat], ["slider", "multiplier"]);
    delete speed.control;
    delete speed.displayFormat;
    const before = structuredClone(fieldsOf(manifest062));
    for (const list of [fields, before]) delete list.find(({ key }) => key === "qwenVoice").description;
    assert.deepEqual(fields, before);

    const commands = new Map(last.contributes.command.map((command) => [command.id, command]));
    const field = (id, key) => commands.get(id).fields.find((entry) => entry.key === key);
    // backend/index.mjs loads the commands of the library when it is there.
    assert.equal(commands.get("speaker-list").hidden, true);
    assert.equal(commands.get("voice-status").inlineResult, true);
    const { label: _, description: __, ...gain } = field("clip-import", "gainDb");
    assert.deepEqual(gain, {
      key: "gainDb", type: "number", default: 0, min: -12, max: 12, step: 0.5,
      control: "slider", displayFormat: "signed", unit: "dB",
    });
    const asked = field("emotion-resolve", "speaker");
    assert.deepEqual([asked.type, asked.optionsCommand, asked.allowEmpty], ["select", "speaker-options", true]);

    const [speakers] = last.contributes.collection;
    assert.equal(speakers.createPromptChild, true);
    assert.ok(speakers.deleteConfirm.description.includes("{count}"));
    // {title} of a recording is "Neutral recording" already.
    assert.equal(speakers.children.deleteConfirm.title, "Delete {title}?");
    const actions = Object.fromEntries(speakers.actions.map(({ id, ...action }) => [id, action]));
    assert.deepEqual([actions["set-default"].mode, actions["set-default"].fixedArgs], ["instant", { to: "default" }]);
    assert.equal(actions["assign-chat"].requiresChat, true);
    assert.equal(actions.rename.seedTitleArg, "name");
    const [section] = last.contributes["sidebar.itemSection"];
    assert.equal(section.commands, undefined);
    assert.deepEqual(section.binding.fixedArgs, { to: "chat" });
    const [record, create] = section.quickActions;
    assert.deepEqual([record.requiresSelection, record.bindArgKey], [true, "speaker"]);
    assert.deepEqual([create.selectCreated, create.createdIdKey], [true, "speaker"]);
    assert.equal(section.manageLink.collectionId, "speakers");
  });

  it("holds the parts of API 1.7 to the rules of the host", () => {
    const changed = (change) => () => {
      const other = structuredClone(last);
      const { contributes } = other;
      change({
        other,
        contributes,
        collection: contributes.collection[0],
        section: contributes["sidebar.itemSection"][0],
        setting: (key) => contributes["settings.schema"][0].fields.find((field) => field.key === key),
        command: (id) => contributes.command.find((command) => command.id === id),
      });
      return read(other);
    };
    changed(() => {})();
    const many = (count, make) => Array.from({ length: count }, (_, i) => make(i));
    for (const change of [
      // Everything new is refused in a package that an older host would take.
      ({ other }) => { other.hostApi = "^1.5"; },
      ({ other, contributes }) => { other.hostApi = "^1.5"; delete contributes.collection; },
      ({ contributes }) => { contributes.collection = many(5, (i) => ({ ...contributes.collection[0], id: `c${i}` })); },
      ({ collection }) => { collection.columns = []; },
      ({ collection }) => { collection.listCommand = "missing"; },
      ({ collection }) => { collection.listCommand = "clip-collection"; },
      ({ collection }) => { collection.label = "x".repeat(41); },
      ({ collection }) => { collection.itemArg = "a b"; },
      ({ collection }) => { collection.itemArg = "id"; },
      ({ collection }) => { delete collection.deleteConfirm; },
      ({ collection }) => { collection.deleteConfirm.title = "x".repeat(81); },
      ({ collection }) => { collection.deleteConfirm.html = "<b>"; },
      ({ collection }) => { delete collection.children.deleteConfirm; },
      ({ collection }) => { delete collection.children.previewArg; },
      ({ collection }) => { collection.children.deleteArg = "recording"; },
      ({ collection }) => { collection.children.actions = []; },
      ({ collection }) => { collection.actions = many(7, (i) => ({ ...collection.actions[0], id: `a${i}` })); },
      ({ collection }) => { collection.actions.push(collection.actions[0]); },
      ({ collection }) => { for (const action of collection.actions) action.placement = "inline"; },
      ({ collection }) => { collection.actions[0].destructive = true; },
      ({ collection }) => { collection.actions[0].whenFlag = "!!isDefault"; },
      ({ collection }) => { collection.actions[0].fixedArgs = { to: null }; },
      ({ collection }) => { collection.actions[0].fixedArgs = { where: "default" }; },
      // Nobody could fill in the name.
      ({ collection }) => { collection.actions[2].mode = "instant"; },
      ({ section }) => { section.binding.saveCommand = "missing"; },
      ({ section }) => { delete section.binding.valueKey; },
      ({ section }) => { delete section.binding; },
      ({ section }) => { section.quickActions = many(5, () => section.quickActions[0]); },
      ({ section }) => { section.quickActions[0].bindArgKey = "who"; },
      ({ section }) => { section.manageLink.collectionId = "speaker-add"; },
      ({ setting }) => { setting("defaultSpeaker").default = "x"; },
      ({ setting }) => { delete setting("defaultSpeaker").saveArgKey; },
      ({ setting }) => { setting("defaultSpeaker").saveArgKey = "who"; },
      ({ setting }) => { setting("defaultSpeaker").options = [{ value: "a", label: "A" }]; },
      ({ setting }) => { setting("defaultSpeaker").setupCommand = "voice-setup"; },
      ({ setting }) => { setting("defaultSpeaker").manageCollectionId = "recordings"; },
      ({ setting }) => { setting("sileroVoice").visibleWhen = { key: "defaultSpeaker", is: "x" }; },
      ({ setting }) => { setting("speed").max = 0.5; },
      ({ setting }) => { setting("speed").step = 0; },
      ({ setting }) => { setting("speed").displayFormat = "db"; },
      ({ setting }) => { setting("speakMode").control = "slider"; },
      ({ setting }) => { setting("speakMode").allowEmpty = true; },
      // Flock shows no button for a preview it cannot make out, and says nothing.
      ({ setting }) => { delete setting("voice").previewCommand; },
      ({ setting }) => { delete setting("voice").previewArg; },
      ({ setting }) => { setting("voice").previewCommand = "missing"; },
      ({ setting }) => { setting("voice").previewCommand = "speaker-rename"; },
      ({ setting }) => { setting("voice").previewArg = "who"; },
      ({ setting }) => { setting("voice").options[0].playable = "yes"; },
      ({ setting }) => { setting("speakMode").options[0].playable = true; },
      ({ setting }) => { Object.assign(setting("speed"), { previewCommand: "clip-preview", previewArg: "voice" }); },
      ({ command }) => {
        Object.assign(command("emotion-resolve").fields[1], { previewCommand: "clip-preview", previewArg: "speaker" });
      },
      ({ command }) => { command("speaker-list").hidden = "yes"; },
      ({ command }) => { command("speaker-list").inlineResult = true; },
      ({ command }) => { command("emotion-resolve").fields[1].saveCommand = "speaker-bind"; },
      ({ command }) => { command("emotion-resolve").fields[1].optionsCommand = "speaker"; },
    ])
      assert.throws(changed(change), ManifestError, String(change));
  });

  for (const [name, change] of Object.entries({
    "a group of two lines": (field) => ({ ...field, group: "a\nb" }),
    "a rule with another spelling": (field) => ({
      ...field,
      visibleWhen: { key: "engine", in: ["silero"] },
    }),
    "a rule about a later field": (field) => ({
      ...field,
      visibleWhen: { key: "recognizer", is: "whisper" },
    }),
    "a rule that is never met": (field) => ({
      ...field,
      visibleWhen: { key: "engine", is: "piper" },
    }),
    "a rule without a value": (field) => ({
      ...field,
      visibleWhen: { key: "engine", is: [] },
    }),
  }))
    it(`is refused with ${name}`, () => {
      const other = structuredClone(manifest);
      const [settings] = other.contributes["settings.schema"];
      settings.fields[1] = change(settings.fields[1]);
      assert.throws(() => read(other), ManifestError);
    });

  for (const [name, change] of Object.entries({
    "an icon it does not know": { activeIcon: "pause" },
    "an active icon alone": { activeLabel: undefined },
    "an active label of two lines": { activeLabel: "Stop\nit" },
    "a rule where only yes or no fits": { requiresChatOn: { key: "a", is: 1 } },
  }))
    it(`is refused with a button that has ${name}`, () => {
      const other = structuredClone(manifest);
      Object.assign(other.contributes["message.action"][0], change);
      assert.throws(() => read(other), ManifestError);
    });

  it("is refused with a command that waits for an impossible value", () => {
    for (const requiresChatOn of [
      false,
      "yes",
      { key: "to", is: "nowhere" },
      { key: "from", is: "chat" },
      { key: "to" },
    ]) {
      const other = structuredClone(manifest);
      const bind = other.contributes.command.find(
        ({ id }) => id === "speaker-bind",
      );
      bind.requiresChatOn = requiresChatOn;
      assert.throws(() => read(other), ManifestError);
    }
  });

  it("of 0.2.0 describes a form for every command", () => {
    const forms = manifest.contributes.command.map(
      ({ id, group, advanced, fields }) => [
        id,
        group,
        advanced,
        fields.map(({ key, required }) => (required ? `${key}!` : key)),
      ],
    );
    assert.deepEqual(forms, [
      ["speaker-add", "Speakers", false, ["name!"]],
      ["speaker-list", "Speakers", false, ["speaker"]],
      ["speaker-bind", "Speakers", false, ["speaker", "to"]],
      [
        "clip-import",
        "Recordings",
        false,
        ["speaker!", "emotion!", "transcript!", "path!"],
      ],
      ["clip-purge", "Recordings", true, ["clip!"]],
      ["emotion-resolve", "Recordings", true, ["emotion!", "speaker"]],
      ["dictation-start", "Dictation", false, ["mode", "send"]],
      ["dictation-stop", "Dictation", false, []],
    ]);
  });

  it("of 0.2.0 offers the emotions and modes the backend knows", () => {
    const options = (command, key) =>
      manifest.contributes.command
        .find(({ id }) => id === command)
        .fields.find((field) => field.key === key)
        .options.map(({ value }) => value);
    for (const command of ["clip-import", "emotion-resolve"])
      assert.deepEqual(options(command, "emotion"), [...EMOTIONS]);
    assert.deepEqual(options("dictation-start", "mode"), [...MODES]);
  });

  for (const [name, change] of Object.entries({
    "an unknown member": { title: "Voice" },
    "a name of two lines": { name: "Voice\nof Flock" },
    "an empty description": { description: " " },
    "a command without a label": { contributes: { command: [{ id: "a" }] } },
    "a field of an unknown type": {
      contributes: {
        command: [
          {
            id: "a",
            label: "A",
            fields: [{ key: "b", label: "B", type: "json" }],
          },
        ],
      },
    },
    "an id with capitals": { id: "Voice" },
    "a Windows device as id": { id: "con" },
    "an id that is too long": { id: "a".repeat(33) },
    "half a version": { version: "0.1" },
    "a version with a leading zero": { version: "01.0.0" },
    "a host API it was not made for": { hostApi: "^2.0" },
    "no app version": { minApp: undefined },
    "a data schema as text": { dataSchema: "1" },
    "a negative data schema": { dataSchema: -1 },
    "an unknown permission": { permissions: ["everything"] },
    "a permission of a later API": { permissions: ["chat.send"] },
    "an entry outside backend": backend("index.mjs"),
    "an entry that climbs out": backend("backend/../index.mjs"),
    "an entry with a stream": backend("backend/index.mjs:x.mjs"),
    "an entry named like a device": backend("backend/nul.mjs"),
    "an entry of the other kind": backend("backend/index.mjs", "exe"),
    "an unknown kind": backend("backend/index.mjs", "python"),
    "an unknown backend member": {
      backend: { kind: "node", entry: "backend/index.mjs", args: [] },
    },
    "a contribution without an id": { contributes: { "chat.toggle": [{}] } },
    "a contribution that is no list": { contributes: { "chat.toggle": {} } },
    "the same id twice": {
      contributes: {
        "chat.toggle": [{ id: "a" }],
        "chat.status": [{ id: "a" }],
      },
    },
    "optional as text": {
      contributes: { "chat.toggle": [{ id: "a", optional: "yes" }] },
    },
  }))
    it(`is refused with ${name}`, () => {
      assert.throws(() => read({ ...manifest, ...change }), ManifestError);
    });

  it("is refused when it is too big or no JSON object", () => {
    for (const text of ["", "[]", "null", "{", " ".repeat(65 * 1024)])
      assert.throws(() => readManifest(Buffer.from(text)), ManifestError);
  });
});
