// Builds the package into a temporary folder, checks it, and runs the backend
// from the unpacked copy, where nothing else of the repository is near.
//
// Run: node --test build/pack.test.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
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
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { build, checkNeutrality, collect, pack, verify } from "./pack.mjs";
import { TestHost } from "./test-host.mjs";
import { readZip, writeZip } from "./zip.mjs";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const TEMPORARY = mkdtempSync(join(tmpdir(), "companions-pack-"));
after(() => rmSync(TEMPORARY, { recursive: true, force: true }));

const manifest = JSON.parse(readFileSync(join(PLUGIN, "plugin.json"), "utf8"));

const legacy = JSON.parse(
  readFileSync(join(PLUGIN, "build/plugin-0.2.0.json")),
);

describe("the package", () => {
  it("keeps all fixtures, builders and legacy manifests neutral too", () => {
    for (const name of readdirSync(PLUGIN, { recursive: true })) {
      if (/\.(mjs|json)$/.test(name))
        checkNeutrality(name, readFileSync(join(PLUGIN, name), "utf8"));
    }
  });

  for (const [version, hash] of [
    [
      "0.1.0",
      "8aa7b3b6a19579651bf5f159b9b5ba813ecd48e7ee7cdb736cf354762bdd3ce9",
    ],
    [
      "0.2.0",
      "3d96932c10750174297aa4f7c25850874865c41d532279108d89cabf2804ca3d",
    ],
  ]) {
    it(`retains the exact ${version} manifest and writes schema 1`, async () => {
      const { path } = pack(TEMPORARY, { version });
      const files = new Map(readZip(readFileSync(path)));
      assert.equal(
        createHash("sha256").update(files.get("plugin.json")).digest("hex"),
        hash,
      );
      const root = join(TEMPORARY, version);
      for (const [file, bytes] of files) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), bytes);
      }
      const data = join(TEMPORARY, "data-" + version);
      const host = await TestHost.start(root, data);
      try {
        const { companion } = await host.command("companion-create", {
          name: "North",
        });
        await host.command("initiative-set", { companion, enabled: true });
        const index = JSON.parse(readFileSync(join(data, "companions.json")));
        assert.equal(index.version, 1);
        assert.equal("goals" in index.profiles[0], false);
        const state = JSON.parse(
          readFileSync(join(data, "autonomy", companion + ".json")),
        );
        assert.equal(state.version, 1);
        assert.equal("deliver" in state.initiative, false);
      } finally {
        await host.stop();
      }
    });
  }

  it("has the modules, the manifest and their sums, and nothing else", () => {
    const { path } = pack(TEMPORARY);
    assert.equal(path, join(TEMPORARY, "companions-0.5.0.flockplugin"));
    const zip = readFileSync(path);
    assert.deepEqual(verify(zip), manifest);
    assert.equal(
      verify(zip).contributes["sidebar.view"][0].id,
      "companions-directory",
    );
    assert.deepEqual(
      readZip(zip).map(([name]) => name),
      [
        "SHA256SUMS",
        "backend/commands.mjs",
        "backend/context-pack.mjs",
        "backend/forms.mjs",
        "backend/index.mjs",
        "backend/jobs.mjs",
        "backend/migrate.mjs",
        "backend/outreach.mjs",
        "backend/store.mjs",
        "plugin.json",
        "src/bond/bond.mjs",
        "src/budget/budget.mjs",
        "src/council/confidentiality.mjs",
        "src/council/control.mjs",
        "src/council/room.mjs",
        "src/council/sharing.mjs",
        "src/council/state.mjs",
        "src/history/companion-history.mjs",
        "src/identity/identity.mjs",
        "src/initiative/initiative.mjs",
        "src/ledger/ledger.mjs",
        "src/memory/memory-book.mjs",
        "src/memory/secrets.mjs",
        "src/refusal.mjs",
        "src/sleep/sleep.mjs",
        "src/traits/traits.mjs",
      ],
    );
  });

  it("packs the exact 0.4.0 manifest from the command line", () => {
    const script = join(PLUGIN, "build", "pack.mjs");
    const result = spawnSync(process.execPath, [script, TEMPORARY, "--version", "0.4.0"]);
    assert.equal(result.status, 0, String(result.stderr));
    const zip = readFileSync(join(TEMPORARY, "companions-0.4.0.flockplugin"));
    const bytes = new Map(readZip(zip)).get("plugin.json");
    assert.deepEqual(bytes, readFileSync(join(PLUGIN, "build/plugin-0.4.0.json")));
    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      "4cf1929269f29560ee8b1f005e5534d47c2927b55bf2f9cc7db4a9e9bca612c9",
    );
    const previous = verify(zip);
    assert.equal(previous.hostApi, "^1.4");
    assert.equal(previous.dataSchema, 3);
    assert.equal(manifest.hostApi, "^1.5");
    assert.equal(manifest.minApp, "0.6.2");
    assert.equal(manifest.dataSchema, 3);
  });

  it("takes another version when it is asked for one", () => {
    const { path } = pack(TEMPORARY, { version: "0.3.0" });
    assert.equal(path, join(TEMPORARY, "companions-0.3.0.flockplugin"));
    const packed = verify(readFileSync(path));
    const previous = JSON.parse(
      readFileSync(join(PLUGIN, "build/plugin-0.3.1.json")),
    );
    assert.equal(previous.dataSchema, 2);
    assert.deepEqual(packed, { ...previous, version: "0.3.0" });
    const script = join(PLUGIN, "build", "pack.mjs");
    const run = (...args) =>
      spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    const { status, stdout } = run(TEMPORARY, "--version", "0.1.0");
    assert.equal(status, 0);
    assert.match(stdout, /companions-0\.1\.0\.flockplugin/);
    assert.throws(() => pack(TEMPORARY, { version: "../1" }), /looks like/);
    assert.equal(run(TEMPORARY, "--version").status, 2);
    assert.equal(run(TEMPORARY, "--other").status, 2);
  });

  it("asks as 0.1.0 for no more than 0.1.0 did", () => {
    const { path } = pack(TEMPORARY, { version: "0.1.0" });
    const bytes = readFileSync(path);
    const old = verify(bytes);
    assert.equal(old.version, "0.1.0");
    assert.deepEqual(old.permissions, ["ui", "chat.events:text"]);
    // A host of API 1.0 refuses a member that it does not know.
    assert.deepEqual(Object.keys(old), [
      "id",
      "version",
      "hostApi",
      "minApp",
      "dataSchema",
      "backend",
      "permissions",
      "contributes",
      "activation",
    ]);
    assert.deepEqual(Object.keys(old.contributes), [
      "chat.toggle",
      "chat.status",
      "settings.schema",
      "command",
    ]);
    const commands = old.contributes.command;
    assert.equal(commands.length, legacy.contributes.command.length - 1);
    assert.doesNotMatch(JSON.stringify(old), /history-import|deliver/);
    assert.equal(old.dataSchema, 1);
    pack(TEMPORARY, { version: "0.1.0" });
    assert.deepEqual(readFileSync(path), bytes);
  });

  it("is the same every time", () => {
    assert.deepEqual(build(collect()).zip, build(collect()).zip);
  });

  it("is a zip that another program opens", () => {
    const { path } = pack(TEMPORARY);
    const tar = join(process.env.SystemRoot ?? "", "System32", "tar.exe");
    const program = existsSync(tar) ? tar : "bsdtar";
    const { status, stdout, error } = spawnSync(program, [
      "-xOf",
      path,
      "plugin.json",
    ]);
    assert.ifError(error);
    assert.equal(status, 0);
    assert.deepEqual(JSON.parse(stdout), manifest);
  });

  it("runs alone from the unpacked folder", async () => {
    const folder = join(TEMPORARY, "unpacked");
    for (const [name, content] of readZip(build(collect()).zip)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), content);
    }
    const dataDir = join(TEMPORARY, "data");
    let host = await TestHost.start(folder, dataDir);
    const { companion } = await host.command("companion-create", {
      name: "Mira",
    });
    await host.command("memory-remember", { companion, text: "Likes tea." });
    assert.equal(await host.stop(), 0);
    host = await TestHost.start(folder, dataDir);
    const { memories } = await host.command("memory-inspect", { companion });
    assert.equal(memories[0].text, "Likes tea.");
    assert.equal(await host.stop(), 0);
    // The host refuses a package folder with a file that the sums do not list.
    assert.equal(existsSync(join(folder, "data")), false);
  });

  it("goes to a named folder outside the plugin", () => {
    assert.throws(() => pack(join(PLUGIN, "out")), /outside the plugin/);
    const { status, stderr } = spawnSync(process.execPath, [
      join(PLUGIN, "build", "pack.mjs"),
    ]);
    assert.equal(status, 2);
    assert.match(String(stderr), /Usage/);
  });
});

describe("the builder", () => {
  /** Builds a copy of the plugin with one more file, or a changed one. */
  function buildWith(name, content) {
    const copy = mkdtempSync(join(TEMPORARY, "copy-"));
    for (const { 0: file } of collect()) {
      cpSync(join(PLUGIN, file), join(copy, file), { recursive: true });
    }
    mkdirSync(dirname(join(copy, name)), { recursive: true });
    writeFileSync(join(copy, name), content);
    return build(collect(copy));
  }

  it("leaves out tests and the logs that Git ignores", () => {
    const { zip } = buildWith("src/ledger/verification.log", "local");
    buildWith("src/ledger/more.test.mjs", "");
    assert.deepEqual(zip, build(collect()).zip);
  });

  it("stops at data, logs and anything else that is no module", () => {
    for (const name of [
      "backend/data/companions.json",
      "backend/data/notes.mjs",
      "src/histories/one.json",
      "backend/run.log",
      "backend/logs/run.mjs",
      "backend/.env",
      "src/key.pem",
      "backend/Store.mjs.bak",
    ]) {
      assert.throws(() => buildWith(name, "x"), /does not belong/, name);
    }
  });

  it("stops at a private path and at words of another plugin", () => {
    const home = ["C:", "Users", "somebody", "notes"].join("\\");
    assert.throws(
      () => buildWith("backend/more.mjs", `// ${home}`),
      /private folder/,
    );
    const name = "V" + "oice";
    for (const word of [
      name,
      "use" + name,
      "s" + "peech",
      "a" + "udio",
      "m" + "icrophone",
      "t" + "ts-engine",
      "s" + "tt",
      "a " + name.toLowerCase(),
    ]) {
      assert.throws(
        () => buildWith("backend/more.mjs", `// ${word}`),
        /another plugin/,
        word,
      );
    }
  });

  it("rejects brand and character names as words, including in comments", () => {
    buildWith("backend/more.mjs", "// companions, companion, animation");
    for (const term of [
      "G" + "rOk",
      "X" + "ai",
      "A" + "ni",
      "R" + "udi",
      "V" + "alentine",
      "M" + "ika",
      "C" + "laude",
      "C" + "odex",
    ]) {
      assert.throws(
        () => buildWith("backend/more.mjs", "// " + term + "."),
        /brand or character/,
      );
    }
  });

  it("stops when a module that is imported is not packed", () => {
    for (const target of ["./gone.mjs", "../../other/src/a.mjs", "left-pad"]) {
      assert.throws(
        () => buildWith("backend/more.mjs", `import "${target}";\n`),
        /not packed/,
        target,
      );
    }
  });
});

describe("the check of a finished package", () => {
  const files = () => readZip(build(collect()).zip);

  it("finds a changed, an added, a missing and a doubled file", () => {
    const changed = files().map(([name, content]) => [
      name,
      name === "backend/store.mjs" ? Buffer.from("// other\n") : content,
    ]);
    assert.throws(
      () => verify(writeZip(changed)),
      /store\.mjs is not the file/,
    );
    const added = [...files(), ["backend/more.mjs", Buffer.from("")]];
    assert.throws(() => verify(writeZip(added)), /more\.mjs is not the file/);
    const missing = files().filter(
      ([name]) => name !== "src/memory/secrets.mjs",
    );
    assert.throws(() => verify(writeZip(missing)), /secrets\.mjs/);
    assert.throws(
      () => verify(writeZip([...files(), files().at(-1)])),
      /there twice/,
    );
    const noSums = files().filter(([name]) => name !== "SHA256SUMS");
    assert.throws(() => verify(writeZip(noSums)), /SHA256SUMS is missing/);
  });
});
