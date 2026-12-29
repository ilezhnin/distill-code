// The installer without a network, uv or Python: the test hands over the files
// and plays the programs.
//
// Run: node --test install-silero-runtime.test.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import {
  MODELS,
  PINS,
  modelPathOf,
  runtimeOf,
} from "../backend/tts-silero-adapter.mjs";
import { InstallError, pinsOf, readLock } from "./install-nano-runtime.mjs";
import { install, termsOf, verify } from "./install-silero-runtime.mjs";

const temp = mkdtempSync(join(tmpdir(), "voice-install-silero-"));
after(() => rmSync(temp, { recursive: true }));
const refused = (code) => (error) => {
  assert.ok(error instanceof InstallError, String(error));
  assert.equal(error.code, code);
  return true;
};

/** Small stand-ins under the names of the real files. */
const models = Object.fromEntries(
  Object.entries(MODELS).map(([kind, model]) => {
    const data = Buffer.from(`model ${kind}`);
    const sha256 = createHash("sha256").update(data).digest("hex");
    return [kind, { ...model, data, bytes: data.length, sha256 }];
  }),
);
const PACKAGES = { torch: "2.16.0+cpu", "silero-stress": "1.5" };
const lock = join(temp, "lock.txt");
writeFileSync(
  lock,
  Object.entries(PACKAGES)
    .map(([name, version]) => `${name}==${version} \\\n    --hash=sha256:0\n`)
    .join(""),
);

/** An installer whose world the test controls. */
function world({ altered = false, packages = PACKAGES, agrees = true } = {}) {
  const cacheDir = mkdtempSync(join(temp, "cache-"));
  const test = { cacheDir, fetched: [], commands: [], asked: [] };
  test.dataDir = mkdtempSync(join(temp, "proof-"));
  const home = mkdtempSync(join(temp, "bootstrap-"));
  for (const name of ["python.exe", "python312.dll"]) writeFileSync(join(home, name), "trusted");
  const config = `home = ${home}\ninclude-system-site-packages = false\n`;
  const run = async (command, args) => {
    test.commands.push([command, ...args]);
    if (args.at(-1).includes("RECORD")) return JSON.stringify({ verified: [] });
    if (command !== "uv") return JSON.stringify({ python: "3.12", packages });
    if (args[0] === "venv") {
      const scripts = join(args.at(-1), "Scripts");
      mkdirSync(scripts, { recursive: true });
      writeFileSync(join(scripts, "python.exe"), "venv");
      writeFileSync(join(args.at(-1), "pyvenv.cfg"), config);
    }
    return "";
  };
  async function* fetchFile(url) {
    test.fetched.push(url);
    const { data } = Object.values(models).find((model) => model.url === url);
    yield altered ? Buffer.from("another one") : data;
  }
  const agree = async (terms) => {
    test.asked.push(terms);
    return agrees;
  };
  test.options = { dataDir: test.dataDir, cacheDir, models, lock, run, agree, fetchFile };
  test.has = (model) => existsSync(modelPathOf(cacheDir, model));
  return test;
}

describe("the lock", () => {
  it("gives every package a version and a hash", () => {
    const file = new URL("./silero-requirements.lock.txt", import.meta.url);
    assert.equal(PINS, pinsOf(file, MODELS));
    const text = readFileSync(file, "utf8");
    const pins = readLock(text);
    assert.equal(pins.torch, "2.16.0+cpu");
    assert.equal(pins["silero-stress"], "1.5");
    assert.equal(pins.numpy, "2.6.0");
    assert.equal(pins.setuptools, "84.2.1");
    for (const line of text.trim().split("\n")) {
      if (line.startsWith("#")) continue;
      assert.match(line, /^\S+==\S+ --hash=sha256:[0-9a-f]{64}$/);
    }
  });
});

describe("the installer of the Russian voices", () => {
  it("installs the voices under MIT and asks for nothing", async () => {
    const test = world();
    await install(test.options);
    assert.ok(test.has(models.open));
    assert.ok(!test.has(models.personal));
    assert.deepEqual(test.asked, []);
    assert.deepEqual(test.fetched, [MODELS.open.url]);
    assert.deepEqual(await verify(test.options), MODELS.open.voices);
    // Every package has to have the hash of the lock.
    const uv = test.commands.filter(([command]) => command === "uv");
    const packages = uv.find((args) => args.includes("--require-hashes"));
    assert.equal(packages[packages.indexOf("--only-binary") + 1], ":all:");
  });

  it("shows the licence of the personal voices before it downloads them", async () => {
    const test = world();
    await install({ ...test.options, personal: true });
    assert.equal(test.asked.length, 1);
    const [terms] = test.asked;
    assert.equal(terms, termsOf(models.personal));
    assert.match(terms, /xenia, kseniya, baya, aidar, eugene/);
    assert.match(terms, /CC BY-NC-SA 4\.0/);
    assert.match(terms, /personal, non-commercial use only/);
    assert.match(terms, /does not permit commercial use/);
    assert.deepEqual(await verify(test.options), [
      ...MODELS.open.voices,
      ...MODELS.personal.voices,
    ]);
  });

  it("changes nothing when the licence is not accepted", async () => {
    const test = world({ agrees: false });
    await assert.rejects(
      install({ ...test.options, personal: true }),
      refused("licence_refused"),
    );
    assert.deepEqual([test.fetched, test.commands], [[], []]);
    assert.ok(!test.has(models.open));
  });

  it("keeps what is there, and does not ask again", async () => {
    const test = world();
    await install({ ...test.options, personal: true });
    const { length } = test.fetched;
    await install({ ...test.options, personal: true });
    assert.equal(test.fetched.length, length);
    assert.equal(test.asked.length, 1);
  });

  it("refuses a file that is not the pinned one, and leaves none", async () => {
    const test = world({ altered: true });
    await assert.rejects(install(test.options), InstallError);
    assert.ok(!test.has(models.open));
    assert.ok(!existsSync(runtimeOf(test.cacheDir)));
  });

  it("does not touch what lies beside it", async () => {
    const test = world();
    const nano = join(test.cacheDir, "runtime", "Scripts");
    mkdirSync(nano, { recursive: true });
    writeFileSync(join(nano, "python.exe"), "nano");
    await install(test.options);
    assert.equal(readFileSync(join(nano, "python.exe"), "utf8"), "nano");
  });
});

describe("the check", () => {
  it("demands the personal voices only when it is asked to", async () => {
    const test = world();
    await install(test.options);
    await assert.rejects(
      verify({ ...test.options, personal: true }),
      InstallError,
    );
    await verify(test.options);
  });

  it("finds an altered model and a runtime with other packages", async () => {
    const test = world();
    await install(test.options);
    const packages = { ...PACKAGES, torch: "2.9.0+cpu" };
    const run = async () => JSON.stringify({ python: "3.12", packages });
    await assert.rejects(verify({ ...test.options, run }), InstallError);
    writeFileSync(modelPathOf(test.cacheDir, models.open), "altered");
    await assert.rejects(verify(test.options), InstallError);
  });

  it("refuses a folder that is not there", async () => {
    const cacheDir = join(temp, "none");
    await assert.rejects(
      verify({ ...world().options, cacheDir }),
      InstallError,
    );
  });
});
