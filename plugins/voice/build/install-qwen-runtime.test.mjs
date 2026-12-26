// The installer without a network, uv or Python: the test hands over the files
// and plays the programs.
//
// Run: node --test install-qwen-runtime.test.mjs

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
import { dirname, join, relative } from "node:path";
import { after, describe, it } from "node:test";

import {
  ACCEPTED,
  entriesOf,
  MODELS,
  modelDirOf,
  PINS,
  QwenEngine,
  REQUIRED_FILES,
  receiptOf,
} from "../backend/tts-qwen-adapter.mjs";
import { InstallError, PYTHON, readLock } from "./install-nano-runtime.mjs";
import {
  install,
  pinsOf,
  receiptFiles,
  termsOf,
  verify,
} from "./install-qwen-runtime.mjs";

const temp = mkdtempSync(join(tmpdir(), "voice-install-qwen-"));
after(() => rmSync(temp, { recursive: true }));
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const refused = (code, text) => (error) => {
  assert.ok(error instanceof InstallError, String(error));
  assert.equal(error.code, code);
  if (text) assert.match(error.message, text);
  return true;
};
const local = (name) => readFileSync(new URL(name, import.meta.url));

/** Two files for each model, and the content that belongs to them. */
const contents = new Map();
const models = Object.fromEntries(
  Object.entries(MODELS).map(([part, model]) => {
    const names = Object.keys(model.files).slice(0, 2);
    const files = names.map((name) => {
      const data = Buffer.from(`${part} ${name}`);
      contents.set(`${part}/${name}`, data);
      return [name, [data.length, sha256(data)]];
    });
    return [part, { ...model, part, files: Object.fromEntries(files) }];
  }),
);
const RUNTIME = REQUIRED_FILES.filter(({ bytes }) => bytes === undefined);
const required = [
  ...Object.values(models).flatMap(({ folder, files }) =>
    Object.entries(files).map(([name, [bytes]]) => ({
      path: `${folder}/${name}`,
      bytes,
    })),
  ),
  ...RUNTIME,
];
const PACKAGES = { torch: "2.8.0+cu128", ruaccent: "1.5.8.3" };
const lock = join(temp, "lock.txt");
writeFileSync(
  lock,
  Object.entries(PACKAGES)
    .map(([name, version]) => `${name}==${version} \\\n    --hash=sha256:0\n`)
    .join(""),
);
const DLL = "qwen-runtime/Lib/site-packages/numpy.libs/openblas.dll";

/**
 * An installer whose world the test controls. `steps` counts what it does with
 * programs and files, and `breakAt` ends it there as if the power had failed.
 */
function world(cacheDir = mkdtempSync(join(temp, "cache-"))) {
  const test = { cacheDir, asked: [], fetched: [], commands: [], steps: 0 };
  const step = () => {
    test.steps += 1;
    if (test.steps === test.breakAt) throw new Error("broken off");
  };
  const put = (folder, paths) => {
    for (const path of paths) {
      const file = join(folder, path.replace(/^qwen-runtime\//, ""));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, path);
    }
  };
  const run = async (command, args) => {
    step();
    test.commands.push([command, ...args]);
    if (command === "uv") {
      if (args[0] === "venv") {
        test.folder = args.at(-1);
        put(test.folder, [
          "qwen-runtime/pyvenv.cfg",
          "qwen-runtime/Scripts/python.exe",
        ]);
      } else put(test.folder, [...RUNTIME.map(({ path }) => path), DLL]);
      step(); // The files are there, and the program has not come back.
      return "";
    }
    if (args.includes("--self-test")) {
      if (test.isDeaf) throw new InstallError("program_failed", "text 1");
      return "";
    }
    if (!args.at(-1).includes("RECORD"))
      return JSON.stringify({ python: PYTHON, packages: PACKAGES });
    const verified = [...RUNTIME.map(({ path }) => path), DLL, "x/plain.py"]
      .filter((path) => /site-packages|plain/.test(path))
      .map((path) => path.replace(/^(qwen-runtime|x)\//, ""));
    return JSON.stringify({ wrong: test.wrong ?? null, verified });
  };
  async function* fetchFile({ part }, name) {
    step();
    test.fetched.push(`${part}/${name}`);
    const data = contents.get(`${part}/${name}`);
    yield data.subarray(0, 3);
    step();
    yield test.isAltered ? Buffer.from("x") : data.subarray(3);
  }
  const agree = async (terms) => {
    test.asked.push(terms);
    return test.agrees ?? true;
  };
  test.options = { cacheDir, models, required, lock, run, agree, fetchFile };
  test.check = () =>
    new QwenEngine({ baseDir: cacheDir, required }).check({ name: "sveta" });
  test.files = () =>
    readdirSync(cacheDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        relative(cacheDir, join(entry.parentPath, entry.name)).replaceAll(
          "\\",
          "/",
        ),
      )
      .sort();
  return test;
}

describe("the pins", () => {
  it("of the adapter are over this Python, this lock file and these models", () => {
    assert.equal(PINS, pinsOf());
    assert.notEqual(PINS, pinsOf(lock));
    assert.notEqual(PINS, pinsOf(undefined, models));
  });

  it("name the licence and the notice that lie beside the recordings", () => {
    assert.deepEqual(ACCEPTED, {
      licence: sha256(local("../backend/presets/LICENSE.md")),
      notice: sha256(local("../backend/presets/NOTICE.md")),
    });
  });

  it("give every package a version and a hash", () => {
    const text = local("./qwen-requirements.lock.txt").toString();
    const pins = readLock(text);
    assert.equal(Object.keys(pins).length, 94);
    for (const [name, version] of Object.entries({
      torch: "2.8.0+cu128",
      transformers: "5.15.1",
      onnxruntime: "1.32.0",
      "faster-qwen3-tts": "0.5.4",
      ruaccent: "1.5.8.3",
      razdel: "0.5.0",
      sentencepiece: "0.2.3",
      "python-crfsuite": "0.9.12",
    }))
      assert.equal(pins[name], version, name);
    const entries = text.split(/\n(?=\S)/).filter((line) => /^\w/.test(line));
    for (const entry of entries)
      assert.match(entry, /--hash=sha256:[0-9a-f]{64}/);
  });
});

describe("the installer of the natural voices", () => {
  it("shows the notice in full and installs nothing without a yes", async () => {
    const test = world();
    test.agrees = false;
    await assert.rejects(install(test.options), refused("licence_refused"));
    const [terms] = test.asked;
    assert.equal(terms, termsOf());
    assert.ok(terms.includes(local("../backend/presets/NOTICE.md").toString()));
    assert.match(terms, /LICENSE\.md/);
    assert.match(terms, /asks to check this before commercial use/);
    assert.match(terms, /OpenRAIL, with use restrictions/);
    assert.deepEqual([test.files(), test.steps], [[], 0]);
    assert.throws(test.check, { code: "runtime_missing" });
  });

  it("leaves what Voice accepts, and downloads nothing twice", async () => {
    const test = world();
    await install(test.options);
    test.check();
    await verify(test.options);
    assert.deepEqual(test.fetched, [...contents.keys()]);
    const [venv, packages] = test.commands.filter(([name]) => name === "uv");
    assert.ok(venv.includes(PYTHON) || venv.join(" ").includes(PYTHON));
    assert.ok(packages.includes("--require-hashes"));
    assert.ok(packages.includes("https://download.pytorch.org/whl/cu128"));
    const before = test.commands.length;
    rmSync(receiptOf(test.cacheDir));
    await install(test.options);
    test.check();
    assert.equal(test.fetched.length, contents.size);
    const later = test.commands.slice(before);
    assert.ok(later.every(([command]) => command !== "uv"));
    assert.ok(test.files().every((name) => !name.endsWith(".part")));
  });

  it("takes model files from another folder, through the same check", async () => {
    const from = mkdtempSync(join(temp, "from-"));
    const folders = { tts: "qwen", ruaccent: "ruaccent" };
    for (const [key, data] of [...contents].slice(0, 3)) {
      const [, part, name] = /^([^/]+)\/(.+)$/.exec(key);
      const file = join(from, folders[part], name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data);
    }
    const test = world();
    await install({ ...test.options, from });
    test.check();
    assert.deepEqual(test.fetched, [[...contents.keys()][3]]);

    const [first] = Object.keys(models.tts.files);
    writeFileSync(join(from, "qwen", first), "another one");
    const other = world();
    await assert.rejects(
      install({ ...other.options, from }),
      refused("hash_mismatch"),
    );
    assert.throws(other.check, { code: "runtime_missing" });
  });

  it("never counts as installed when it is broken off, and repairs that", async () => {
    const whole = world();
    await install(whole.options);
    assert.ok(whole.steps > 10);
    const seen = new Set();
    for (let point = 1; point <= whole.steps; point += 1) {
      const test = world();
      test.breakAt = point;
      await assert.rejects(install(test.options), /broken off/);
      assert.throws(test.check, (error) => {
        seen.add(error.code);
        return ["runtime_missing", "runtime_damaged"].includes(error.code);
      });
      test.breakAt = undefined;
      await install(test.options);
      test.check();
      assert.deepEqual(test.files(), whole.files(), `after ${point}`);
    }
    assert.deepEqual([...seen].sort(), ["runtime_damaged", "runtime_missing"]);
  });

  it("takes the receipt away before it looks at anything again", async () => {
    const test = world();
    await install(test.options);
    test.wrong = "Lib/site-packages/torch/lib/c10.dll";
    await assert.rejects(
      install(test.options),
      refused("runtime_altered", /c10\.dll is missing or is not the published/),
    );
    assert.ok(!existsSync(receiptOf(test.cacheDir)));
    assert.throws(test.check, { code: "runtime_damaged" });
  });

  it("refuses a model that was altered, and leaves nothing of it", async () => {
    const test = world();
    test.isAltered = true;
    await assert.rejects(install(test.options), refused("hash_mismatch"));
    assert.deepEqual(test.files(), []);
  });

  it("refuses stress marks that are not the known ones", async () => {
    const test = world();
    test.isDeaf = true;
    await assert.rejects(install(test.options), refused("program_failed"));
    assert.throws(test.check, { code: "runtime_damaged" });
  });
});

describe("--verify", () => {
  it("changes nothing and names what is wrong", async () => {
    const test = world();
    await install(test.options);
    const before = test.files();
    const [first] = Object.keys(models.ruaccent.files);
    const path = join(modelDirOf(test.cacheDir, models.ruaccent), first);
    const data = readFileSync(path);
    const other = Buffer.from(data);
    other[0] ^= 1;
    writeFileSync(path, other);
    await assert.rejects(
      verify(test.options),
      refused("hash_mismatch", /accents\.json\.gz/),
    );
    rmSync(path);
    await assert.rejects(
      verify(test.options),
      refused("model_missing", /accents\.json\.gz/),
    );
    writeFileSync(path, data);
    // One changed byte of a package: only the hashes of its wheel show it.
    test.wrong = "Lib/site-packages/qwen_tts/__init__.py";
    await assert.rejects(
      verify(test.options),
      refused("runtime_altered", /qwen_tts/),
    );
    test.wrong = null;
    // The file was written again, so its time is not the one of the receipt.
    await assert.rejects(verify(test.options), { code: "runtime_damaged" });
    assert.deepEqual(test.files(), before);
  });
});

describe("the receipt of the installer", () => {
  it("passes the check of Voice, also for a longer list", async () => {
    const test = world();
    await install(test.options);
    const more = [...required, { path: DLL }];
    for (const list of [required, more]) {
      const files = receiptFiles(test.cacheDir, [], list);
      assert.ok(entriesOf(files, list));
      assert.equal(files.length, list.length);
    }
    assert.equal(
      entriesOf(receiptFiles(test.cacheDir, [], required), more),
      null,
    );
    const { files } = JSON.parse(readFileSync(receiptOf(test.cacheDir)));
    const paths = files.map(([path]) => path);
    // An antivirus takes libraries, not text: the plain .py is not listed.
    assert.ok(paths.includes(DLL));
    assert.ok(paths.every((path) => !path.includes("plain.py")));
    assert.equal(paths.length, required.length + 1);
  });

  it("is not written for a file that is not there", async () => {
    const test = world();
    await install(test.options);
    rmSync(join(test.cacheDir, RUNTIME[2].path));
    assert.throws(() => receiptFiles(test.cacheDir, [], required), {
      code: "ENOENT",
    });
  });
});
