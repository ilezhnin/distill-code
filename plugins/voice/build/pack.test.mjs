// Builds packages into a temporary folder and starts one of them.
//
// Run: node --test pack.test.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { startBackend } from "../backend/testing/host.mjs";
import { MODELS } from "../backend/tts-silero-adapter.mjs";
import { MODES } from "../src/capture/capture.mjs";
import { EMOTIONS } from "../src/emotion/emotion.mjs";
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
function copy(name) {
  const root = join(temp, name);
  for (const [path, source = path] of FILES) {
    mkdirSync(dirname(join(root, source)), { recursive: true });
    cpSync(join(VOICE, source), join(root, source));
  }
  return root;
}

describe("the package", () => {
  const { path, files, sha256 } = pack({ outDir: join(temp, "out") });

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
    const again = pack({ outDir: join(temp, "again") });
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
    const first = pack({ outDir });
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
    const first = JSON.parse(pack({ outDir }).files.get("plugin.json"));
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

  it("has the plugin.json of this folder, and the same bytes each time", () => {
    const source = readFileSync(join(VOICE, "plugin.json"));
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

describe("the builder refuses", () => {
  const outDir = join(temp, "refused");
  after(() => assert.ok(!existsSync(outDir), "a refused package was written"));

  it("a missing file", () => {
    const root = copy("missing");
    rmSync(join(root, "src/turn/turn.mjs"));
    assert.throws(
      () => pack({ outDir, root }),
      refused(/turn\.mjs is missing/),
    );
  });

  it("a backend file that is not in the list", () => {
    for (const name of ["extra.mjs", "verification.log"]) {
      const root = copy(`extra-${name}`);
      writeFileSync(join(root, "backend", name), "");
      assert.throws(() => pack({ outDir, root }), refused(/not in the list/));
    }
    const root = copy("extra-data");
    mkdirSync(join(root, "backend/data"));
    assert.throws(() => pack({ outDir, root }), refused(/not in the list/));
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
        () => pack({ outDir, root }),
        refused(/private text/),
        index,
      );
    }
  });

  it("a version that is not planned", () => {
    for (const version of ["0.1.2", "0.3.1", "", "toString"])
      assert.throws(
        () => pack({ outDir, version }),
        refused(/There is no version/),
      );
  });

  it("a manifest that is not the one of the last version", () => {
    const root = copy("other-manifest");
    const text = readFileSync(join(VOICE, "plugin.json"), "utf8");
    const other = text.replace('"dataSchema": 2', '"dataSchema": 1');
    writeFileSync(join(root, "plugin.json"), other);
    assert.throws(() => pack({ outDir, root }), refused(/does not describe/));
  });

  it("a manifest the host would refuse", () => {
    const root = copy("manifest");
    writeFileSync(join(root, "plugin.json"), "{}");
    assert.throws(() => pack({ outDir, root }), ManifestError);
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
  const manifest = JSON.parse(readFileSync(join(VOICE, "plugin.json"), "utf8"));
  const read = (value) => readManifest(Buffer.from(JSON.stringify(value)));
  const backend = (entry, kind = "node") => ({ backend: { kind, entry } });

  it("of 0.1.0 asks for what that version needs", () => {
    const { files } = pack({ outDir: join(temp, "first") });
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
    const { files } = pack({ outDir: join(temp, "first") });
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
