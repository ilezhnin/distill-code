// The installer without a network, uv or Python: the test hands over the files
// and plays the programs.
//
// Run: node --test install-nano-runtime.test.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { MODEL, NanoEngine, PINS, pythonOf } from "../backend/tts-nano-adapter.mjs";
import {
  InstallError,
  install,
  pinsOf,
  readLock,
  verify,
} from "./install-nano-runtime.mjs";

const temp = mkdtempSync(join(tmpdir(), "voice-install-"));
after(() => rmSync(temp, { recursive: true }));
const folder = () => mkdtempSync(join(temp, "cache-"));
const refused =
  (code, pattern = /./) =>
  (error) => {
    assert.ok(error instanceof InstallError, String(error));
    assert.equal(error.code, code);
    assert.match(error.message, pattern);
    return true;
  };

/** Small stand-ins under the names of the real files. */
const CONTENT = Object.fromEntries(
  Object.keys(MODEL.files).map((name) => [name, Buffer.from(`file ${name}`)]),
);
const model = {
  ...MODEL,
  files: Object.fromEntries(
    Object.entries(CONTENT).map(([name, data]) => [
      name,
      {
        bytes: data.length,
        sha256: createHash("sha256").update(data).digest("hex"),
      },
    ]),
  ),
};
const NAMES = Object.keys(CONTENT);
const PACKAGES = { kittenml: "0.9.9", numpy: "2.5.5" };
const lock = join(temp, "lock.txt");
writeFileSync(
  lock,
  Object.entries(PACKAGES)
    .map(([name, version]) => `${name}==${version} \\\n    --hash=sha256:0\n`)
    .join(""),
);

/** An installer whose world the test controls. */
function world({
  content = {},
  python = "3.12",
  packages = PACKAGES,
  fail,
} = {}) {
  const test = { cacheDir: folder(), fetched: [], commands: [] };
  test.dataDir = mkdtempSync(join(temp, "proof-"));
  const home = mkdtempSync(join(temp, "bootstrap-"));
  for (const name of ["python.exe", "python312.dll"]) writeFileSync(join(home, name), "trusted");
  const config = `home = ${home}\ninclude-system-site-packages = false\n`;
  const run = async (command, args) => {
    test.commands.push([command, ...args]);
    if (args.at(-1).includes("RECORD")) return JSON.stringify({ verified: [] });
    if (command === "uv") {
      if (fail === args[0]) throw new InstallError("program_failed", "uv");
      if (args[0] === "venv") {
        const scripts = join(args.at(-1), "Scripts");
        mkdirSync(scripts, { recursive: true });
        writeFileSync(join(scripts, "python.exe"), "venv");
        writeFileSync(join(args.at(-1), "pyvenv.cfg"), config);
      }
      return "";
    }
    return JSON.stringify({ python, packages });
  };
  async function* fetchFile({ revision }, name) {
    assert.equal(revision, MODEL.revision);
    test.fetched.push(name);
    const data = content[name] ?? CONTENT[name];
    // In two pieces, like a download.
    yield data.subarray(0, 3);
    yield data.subarray(3);
  }
  test.options = { dataDir: test.dataDir, cacheDir: test.cacheDir, model, lock, run, fetchFile };
  test.pathOf = (name) =>
    join(test.cacheDir, "models", "kitten-tts-2-nano", name);
  test.left = () =>
    readdirSync(test.cacheDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort();
  return test;
}

describe("the pins", () => {
  it("are the four published files of the revision that was tried", () => {
    assert.equal(MODEL.revision, "0843ae614780b04e4260c91b601e374c4b81250d");
    assert.deepEqual(MODEL.files, {
      "kitten_tts_2_nano_ru.onnx": {
        bytes: 17364795,
        sha256:
          "b65aebabab795be6b1ee59ac351136ae880075807760b3eebc15ce6ce99c48cf",
      },
      "voices_ru.npz": {
        bytes: 2089956,
        sha256:
          "833bb1d28a719c0ce4fd969bf1377ea03099fa1e6714949e0df5b0fd5c1bebe7",
      },
      "config.json": {
        bytes: 21108,
        sha256:
          "165db76ea801f743b41ab922bdb50d0fcd40ea2b03db1dd0c9c3ce240cf73db7",
      },
      "vocab.json": {
        bytes: 1313,
        sha256:
          "f96ba7baac25095152c28d9d23bca33685cd7411aad802f9fb1c9a3d2b06d046",
      },
    });
  });

  const nanoLock = fileURLToPath(new URL("./nano-requirements.lock.txt", import.meta.url));

  it("audit_f_07_regression: verifies the reviewed 32-wheel offline ONNX and eSpeak subset", async () => {
    const text = readFileSync(nanoLock, "utf8").replaceAll("\r\n", "\n");
    // The 2026-12-29 advisory scan applies only to this exact set of pins and wheel hashes.
    const reviewedAdvisories = new Map([
      ["d07d9cf6753adbc0752feae720a4fd541cb1e8d410c2e678a23a11d4b91b2da9", 0],
    ]);
    const digest = createHash("sha256").update(text).digest("hex");
    assert.equal(reviewedAdvisories.get(digest), 0, "Recheck Nano security advisories for this lock");
    assert.equal(pinsOf(nanoLock, MODEL), PINS);
    const pins = readLock(text);
    assert.equal(Object.keys(pins).length, 32);
    assert.equal(pins.kittenml, "0.9.9");
    assert.equal(pins.onnxruntime, "1.22.0");
    assert.equal(pins.numpy, "2.5.5");
    assert.equal(pins.phonemizer, "3.6.0");
    assert.equal(pins["espeakng-loader"], "0.2.4");
    for (const entry of text.split(/^(?=[a-z])/m))
      assert.match(
        entry,
        /^\S+==\S+ \\\n( {4}--hash=sha256:[0-9a-f]{64}.*\n)+$/,
      );
    assert.throws(() => readLock("# nothing"), refused("lock_damaged"));
    // uv pip check reports these declared kittenml requirements. The offline
    // worker uses KittenTTS2Tiny without the CLI, UI or training paths.
    const omitted = [
      "torch", "torchaudio", "transformers", "safetensors", "scipy", "soundfile",
      "librosa", "brotli", "einops", "diffusers", "omegaconf", "hydra-core",
      "s3tokenizer", "resemble-perth", "pyloudnorm", "kitten-text-processing",
      "misaki", "spacy", "num2words",
    ];
    assert.equal(new Set(omitted).size, 19);
    for (const name of omitted) assert.equal(Object.hasOwn(pins, name), false, name);

    const test = world({ packages: pins });
    const options = { ...test.options, lock: nanoLock };
    await install(options);
    const [, pip] = test.commands;
    assert.ok(pip.includes("--no-deps") && pip.includes("--require-hashes"));
    assert.equal(pip[pip.indexOf("--only-binary") + 1], ":all:");
    assert.equal(pip.at(-1), nanoLock);
    await verify(options);
    await new NanoEngine({ baseDir: test.cacheDir, dataDir: test.dataDir }).verify();
  });

  it("audit_f_07_control: rejects missing inference wheels and changed wheel records", async () => {
    const packages = readLock(readFileSync(nanoLock, "utf8"));
    for (const name of ["onnxruntime", "espeakng-loader"]) {
      const test = world({ packages: { ...packages, [name]: null } });
      await assert.rejects(install({ ...test.options, lock: nanoLock }),
        refused("runtime_altered", new RegExp(name + " not at all")));
    }
    const test = world({ packages });
    const options = { ...test.options, lock: nanoLock };
    await install(options);
    const run = (command, args) => args.at(-1).includes("RECORD")
      ? JSON.stringify({ wrong: "onnxruntime.dll" })
      : options.run(command, args);
    await assert.rejects(verify({ ...options, run }), refused("runtime_altered", /onnxruntime\.dll/));
  });
});

describe("the installer", () => {
  it("lays out what the engine looks for, and finds it complete", async () => {
    const test = world();
    const reports = [];
    await install({ ...test.options, report: (text) => reports.push(text) });
    assert.deepEqual(test.left(), [...NAMES, "python.exe", "pyvenv.cfg"].sort());
    for (const name of NAMES)
      assert.ok(readFileSync(test.pathOf(name)).equals(CONTENT[name]));
    new NanoEngine({ baseDir: test.cacheDir }).check();
    assert.equal(reports.length, NAMES.length + 1);
    const [venv, pip] = test.commands;
    assert.deepEqual(venv.slice(0, 2), ["uv", "venv"]);
    assert.equal(venv[venv.indexOf("--python") + 1], "3.12");
    assert.ok(pip.includes("--require-hashes") && pip.includes("--no-deps"));
    assert.equal(pip.at(-1), lock);
    await verify(test.options);
  });

  it("fetches nothing twice", async () => {
    const test = world();
    await install(test.options);
    test.fetched.length = 0;
    test.commands.length = 0;
    await install(test.options);
    assert.deepEqual(test.fetched, []);
    assert.ok(test.commands.every(([command]) => command !== "uv"));
  });

  for (const [name, change, pattern] of [
    ["one changed byte", (data) => data.with(4, 0), /SHA-256/],
    ["a missing end", (data) => data.subarray(0, -1), /fewer/],
    ["more bytes", (data) => Buffer.concat([data, data]), /more/],
    ["no bytes", () => Buffer.alloc(0), /fewer/],
  ])
    for (const file of NAMES)
      it(`refuses ${file} with ${name}`, async () => {
        const test = world({
          content: { [file]: Buffer.from(change(CONTENT[file])) },
        });
        await assert.rejects(
          install(test.options),
          refused("hash_mismatch", pattern),
        );
        // Neither the file nor a part of it, and no runtime after it.
        assert.deepEqual(
          test.left(),
          NAMES.slice(0, NAMES.indexOf(file)).sort(),
        );
        assert.deepEqual(test.commands, []);
      });

  it("refuses a wrong file that is there already, and leaves it", async () => {
    const test = world();
    await install(test.options);
    const path = test.pathOf("vocab.json");
    writeFileSync(path, "mine");
    test.fetched.length = 0;
    await assert.rejects(
      install(test.options),
      refused("hash_mismatch", /vocab\.json/),
    );
    assert.deepEqual(test.fetched, []);
    assert.equal(readFileSync(path, "utf8"), "mine");
  });

  for (const [name, options, code, pattern] of [
    ["uv makes no environment", { fail: "venv" }, "program_failed"],
    ["a package has another hash", { fail: "pip" }, "program_failed"],
    ["Python is another one", { python: "3.13" }, "runtime_altered", /3\.13/],
    [
      "a package is missing",
      { packages: { ...PACKAGES, numpy: null } },
      "runtime_altered",
      /numpy not at all/,
    ],
    [
      "a package has another version",
      { packages: { ...PACKAGES, kittenml: "1.0.0" } },
      "runtime_altered",
      /kittenml 1\.0\.0, not 0\.9\.9/,
    ],
  ])
    it(`leaves no runtime when ${name}`, async () => {
      const test = world(options);
      await assert.rejects(install(test.options), refused(code, pattern));
      assert.deepEqual(readdirSync(test.cacheDir), ["models"]);
    });

  it("does not repair a runtime by itself", async () => {
    const test = world();
    mkdirSync(join(test.cacheDir, "runtime-v2"));
    writeFileSync(join(test.cacheDir, "runtime-v2", "mine"), "");
    await assert.rejects(install(test.options), refused("runtime_missing"));
    assert.ok(existsSync(join(test.cacheDir, "runtime-v2", "mine")));
  });

  it("needs an absolute folder", async () => {
    for (const cacheDir of ["cache", "", undefined]) {
      const options = { ...world().options, cacheDir };
      await assert.rejects(install(options), refused("invalid_folder"));
      await assert.rejects(verify(options), refused("invalid_folder"));
    }
  });
});

describe("the check", () => {
  it("finds a missing file, a changed one and a missing runtime", async () => {
    const test = world();
    await install(test.options);
    const path = test.pathOf("config.json");
    writeFileSync(path, Buffer.from(CONTENT["config.json"].with(0, 1)));
    await assert.rejects(verify(test.options), refused("hash_mismatch"));
    rmSync(path);
    await assert.rejects(verify(test.options), refused("model_missing"));
    assert.ok(!existsSync(path));
    writeFileSync(path, CONTENT["config.json"]);
    rmSync(pythonOf(test.cacheDir));
    await assert.rejects(verify(test.options), refused("runtime_missing"));
  });
});
