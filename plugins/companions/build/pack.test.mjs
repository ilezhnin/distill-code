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

import { build, checkNeutrality, collect, fixtureFiles, pack, verify } from "./pack.mjs";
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
      const files = new Map(readZip(build(fixtureFiles(version)).zip));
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
    assert.equal(path, join(TEMPORARY, "companions-0.5.4.flockplugin"));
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

  it("retains the exact 0.4.0 descriptor for fixtures", () => {
    const { zip } = build(fixtureFiles("0.4.0"));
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
    assert.equal(manifest.minApp, "0.6.3");
    assert.equal(manifest.dataSchema, 4);
  });

  it("keeps historical versions out of release builds", () => {
    const packed = build(fixtureFiles("0.3.0")).manifest;
    const previous = JSON.parse(
      readFileSync(join(PLUGIN, "build/plugin-0.3.1.json")),
    );
    assert.equal(previous.dataSchema, 2);
    assert.deepEqual(packed, { ...previous, version: "0.3.0" });
    const script = join(PLUGIN, "build", "pack.mjs");
    const run = (...args) =>
      spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
    assert.notEqual(run(TEMPORARY, "--version", "0.1.0").status, 0);
    assert.throws(() => pack(TEMPORARY, { version: "../1" }), /looks like/);
    assert.equal(run(TEMPORARY, "--version").status, 2);
    assert.equal(run(TEMPORARY, "--other").status, 2);
  });

  it("asks as 0.1.0 for no more than 0.1.0 did", () => {
    const old = build(fixtureFiles("0.1.0")).manifest;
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
    const duplicate = files().map(([name, content]) =>
      [name, name === "SHA256SUMS" ? Buffer.concat([content, content]) : content]);
    assert.throws(() => verify(writeZip(duplicate)), /SHA256SUMS/);
    const noSums = files().filter(([name]) => name !== "SHA256SUMS");
    assert.throws(() => verify(writeZip(noSums)), /SHA256SUMS is missing/);
  });
});

// Literal bytes of the previous public descriptor, independent of the writer.
const previousManifest = String.raw`{
  "id": "companions",
  "version": "0.5.0",
  "name": "Companions",
  "description": "Companions with a character and a memory of their own, in your chats and in councils.",
  "hostApi": "^1.5",
  "minApp": "0.6.2",
  "dataSchema": 3,
  "backend": {
    "kind": "node",
    "entry": "backend/index.mjs"
  },
  "permissions": [
    "ui",
    "chat.events:text",
    "chat.history:read",
    "chat.send",
    "notify"
  ],
  "contributes": {
    "chat.toggle": [
      {
        "id": "enabled",
        "label": "Companion",
        "description": "Let the companion bound to this chat keep its history.",
        "icon": "sparkles"
      }
    ],
    "chat.status": [
      {
        "id": "status",
        "label": "Companion",
        "icon": "sparkles"
      }
    ],
    "settings.schema": [
      {
        "id": "settings",
        "fields": [
          {
            "key": "contextBytes",
            "label": "Context size",
            "description": "The most bytes of history and memories in one context.",
            "type": "number",
            "default": 96000,
            "min": 1000,
            "max": 192000,
            "step": 1000,
            "group": "Memory"
          },
          {
            "key": "initiativePollSeconds",
            "group": "Autonomy",
            "label": "Seconds between checks",
            "type": "number",
            "min": 15,
            "max": 3600,
            "step": 1,
            "default": 60
          },
          {
            "key": "autoSleepInQuietHours",
            "group": "Autonomy",
            "label": "Summarize new exchanges during quiet hours",
            "description": "Uses the companion chat and its daily spending limits.",
            "type": "boolean",
            "default": false
          }
        ]
      }
    ],
    "sidebar.view": [
      {
        "id": "companions-directory",
        "optional": true,
        "label": "Companions",
        "description": "Long-lived AI companions with sourced memory, traits, quiet hours, and councils.",
        "icon": "sparkles",
        "previewInSidebar": true,
        "emptyTitle": "No companions yet",
        "emptyDescription": "Create a companion with its own personality, sourced memory, and quiet hours.",
        "createLabel": "New companion",
        "primarySectionTitle": "Primary companion",
        "primarySectionDescription": "Your main companion for everyday chats and long-term memory.",
        "secondarySectionTitle": "More companions",
        "secondarySectionDescription": "Add companions with unique personalities or bring them together in a council.",
        "listCommand": "companion-list",
        "createCommand": "companion-create",
        "detailCommand": "companion-detail",
        "avatarCommand": "companion-avatar",
        "primaryCommand": "companion-primary",
        "deleteCommand": "companion-delete",
        "startChatCommand": "companion-bind",
        "itemArg": "companion",
        "configureSections": [
          {
            "title": "Profile",
            "commands": [
              "companion-overview",
              "companion-profile"
            ]
          },
          {
            "title": "Memories",
            "commands": [
              "memory-inspect",
              "memory-remember",
              "memory-correct",
              "memory-forget",
              "context-preview",
              "sleep-run",
              "sleep-show",
              "sleep-undo"
            ]
          },
          {
            "title": "Traits and limits",
            "commands": [
              "trait-show",
              "trait-set",
              "trait-reset",
              "budget-show",
              "budget-set",
              "initiative-show",
              "initiative-set",
              "initiative-stop",
              "initiative-claim"
            ]
          },
          {
            "title": "Accounts",
            "commands": [
              "account-allow",
              "account-withdraw"
            ]
          },
          {
            "title": "Councils",
            "commands": [
              "council-status",
              "council-create",
              "council-steer",
              "council-run",
              "council-grant",
              "council-revoke"
            ]
          },
          {
            "title": "Bond",
            "commands": [
              "bond-show",
              "bond-set",
              "bond-reset"
            ]
          }
        ]
      }
    ],
    "command": [
      {
        "id": "companion-create",
        "label": "Create companion",
        "description": "Add a companion with a memory of its own.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "name",
            "label": "Name",
            "description": "Up to 80 characters.",
            "type": "string",
            "required": true
          },
          {
            "key": "role",
            "label": "Role",
            "type": "string"
          },
          {
            "key": "style",
            "label": "Way of speaking",
            "type": "string",
            "description": "Up to 1500 characters.",
            "multiline": true
          },
          {
            "key": "prompt",
            "label": "Instructions",
            "description": "Up to 8000 characters.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "goalList",
            "label": "Goals",
            "description": "Up to 20 goals, separated by semicolons or new lines.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "boundaryList",
            "label": "Boundaries",
            "description": "Separate boundaries with semicolons or new lines.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "timeAware",
            "label": "Use local time and absence cues",
            "type": "boolean"
          },
          {
            "key": "returnAfterMinutes",
            "label": "Minutes before a welcome back (default 360)",
            "type": "number",
            "min": 15,
            "max": 43200,
            "step": 1
          },
          {
            "key": "starterList",
            "label": "First greetings",
            "type": "string",
            "description": "One per line, up to 20 lines of 200 characters. Enter off to clear.",
            "multiline": true
          },
          {
            "key": "returnerList",
            "label": "Welcome back greetings",
            "type": "string",
            "description": "One per line, up to 20 lines of 200 characters. Enter off to clear.",
            "multiline": true
          }
        ]
      },
      {
        "id": "companion-list",
        "label": "Show companions",
        "description": "List the companions with their chats, personas and allowed accounts.",
        "group": "Companion",
        "advanced": false,
        "optional": true
      },
      {
        "id": "companion-bind",
        "label": "Bind companion",
        "description": "Put a companion into this chat, link it to a persona, or both.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "bindChat",
            "label": "Use it in this chat",
            "description": "Turn this off to link a persona only, for example for a council member.",
            "type": "boolean",
            "default": true
          },
          {
            "key": "persona",
            "label": "Persona name",
            "description": "Leave empty to bind this chat only.",
            "type": "string"
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "The full text of the persona. Needed with a persona name.",
            "type": "string"
          }
        ],
        "requiresChatOn": {
          "key": "bindChat",
          "is": true
        }
      },
      {
        "id": "companion-unbind",
        "label": "Release companion",
        "description": "Take the companion out of this chat, or end its link to a persona.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "release",
            "label": "Release it from",
            "type": "select",
            "required": true,
            "default": "chat",
            "options": [
              {
                "value": "chat",
                "label": "This chat"
              },
              {
                "value": "persona",
                "label": "Its persona"
              }
            ]
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Only for a persona. Name or ID.",
            "type": "string"
          }
        ],
        "requiresChatOn": {
          "key": "release",
          "is": "chat"
        }
      },
      {
        "id": "account-allow",
        "label": "Allow an account",
        "description": "Let a provider account receive this companion's memories and history.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "provider",
            "label": "Provider",
            "description": "Short provider name or the full harness ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "account",
            "label": "Account",
            "description": "Account label, email or ID. Write default for the sign-in of the harness CLI.",
            "type": "string",
            "required": true
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "account-withdraw",
        "label": "Stop allowing an account",
        "description": "End what an account was allowed to receive.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "provider",
            "label": "Provider",
            "description": "Short provider name or the full harness ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "account",
            "label": "Account",
            "description": "Account label, email or ID. Write default for the sign-in of the harness CLI.",
            "type": "string",
            "required": true
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "memory-remember",
        "label": "Remember",
        "description": "Write down something the companion should know.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "text",
            "label": "What to remember",
            "type": "string",
            "required": true,
            "multiline": true
          },
          {
            "key": "kind",
            "label": "Kind",
            "type": "select",
            "default": "fact",
            "options": [
              {
                "value": "fact",
                "label": "Fact"
              },
              {
                "value": "preference",
                "label": "Preference"
              },
              {
                "value": "event",
                "label": "Event"
              },
              {
                "value": "promise",
                "label": "Promise"
              }
            ]
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "memory-correct",
        "label": "Correct memory",
        "description": "Replace a memory with a new wording.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "memory",
            "label": "Memory ID",
            "description": "Show memories lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "text",
            "label": "New wording",
            "type": "string",
            "required": true,
            "multiline": true
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "memory-forget",
        "label": "Forget",
        "description": "Take a memory out of use for good.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "memory",
            "label": "Memory ID",
            "description": "Show memories lists the IDs.",
            "type": "string"
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "memoryIds",
            "label": "More memory IDs",
            "type": "string",
            "description": "Separate with commas, semicolons or new lines.",
            "multiline": true
          },
          {
            "key": "pruneStale",
            "label": "Forget all stale memories",
            "type": "boolean"
          }
        ]
      },
      {
        "id": "memory-inspect",
        "label": "Show memories",
        "description": "List what the companion remembers.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "memory",
            "label": "Memory ID",
            "description": "Leave empty for all.",
            "type": "string"
          },
          {
            "key": "after",
            "label": "Continue after memory ID",
            "description": "For the next page of a long list.",
            "type": "string"
          },
          {
            "key": "query",
            "label": "Text contains",
            "type": "string"
          },
          {
            "key": "kind",
            "label": "Kind",
            "type": "select",
            "default": "all",
            "options": [
              {
                "value": "all",
                "label": "All"
              },
              {
                "value": "fact",
                "label": "Fact"
              },
              {
                "value": "preference",
                "label": "Preference"
              },
              {
                "value": "event",
                "label": "Event"
              },
              {
                "value": "promise",
                "label": "Promise"
              },
              {
                "value": "summary",
                "label": "Summary"
              }
            ]
          },
          {
            "key": "status",
            "label": "Status",
            "type": "select",
            "default": "all",
            "options": [
              {
                "value": "all",
                "label": "All"
              },
              {
                "value": "active",
                "label": "Active"
              },
              {
                "value": "stale",
                "label": "Stale"
              },
              {
                "value": "replaced",
                "label": "Replaced"
              },
              {
                "value": "revoked",
                "label": "Revoked"
              }
            ]
          }
        ]
      },
      {
        "id": "context-preview",
        "label": "Preview context",
        "description": "Show what Flock tells the model about this companion before each message.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "companion-overview",
        "label": "Overview",
        "description": "Review the profile, presence, traits, bond, limits, accounts and memory in one place.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "companion-profile",
        "label": "Edit profile",
        "description": "Edit the profile. Clear optional text to remove it.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "name",
            "label": "New name",
            "type": "string"
          },
          {
            "key": "role",
            "label": "Role",
            "type": "string"
          },
          {
            "key": "style",
            "label": "Way of speaking",
            "type": "string",
            "description": "Up to 1500 characters.",
            "multiline": true
          },
          {
            "key": "prompt",
            "label": "Instructions",
            "description": "Up to 8000 characters.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "goalList",
            "label": "Goals",
            "description": "Up to 20 goals, separated by semicolons or new lines.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "boundaryList",
            "label": "Boundaries",
            "description": "Separate boundaries with semicolons or new lines.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "timeAware",
            "label": "Use local time and absence cues",
            "type": "boolean"
          },
          {
            "key": "returnAfterMinutes",
            "label": "Minutes before a welcome back (default 360)",
            "type": "number",
            "min": 15,
            "max": 43200,
            "step": 1
          },
          {
            "key": "starterList",
            "label": "First greetings",
            "type": "string",
            "description": "One per line, up to 20 lines of 200 characters. Enter off to clear.",
            "multiline": true
          },
          {
            "key": "returnerList",
            "label": "Welcome back greetings",
            "type": "string",
            "description": "One per line, up to 20 lines of 200 characters. Enter off to clear.",
            "multiline": true
          }
        ]
      },
      {
        "id": "companion-detail",
        "label": "View settings",
        "description": "Read the current profile, bond, daily limits and initiative.",
        "group": "Companion",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "companion-avatar",
        "label": "Change picture",
        "description": "Use an imported picture for this companion.",
        "group": "Companion",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "avatar",
            "label": "Imported picture",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "companion-primary",
        "label": "Make primary",
        "description": "Show this companion first.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "companion-delete",
        "label": "Delete companion",
        "description": "Permanently remove this companion, its history and memories, and release its chats.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "trait-show",
        "label": "Show traits",
        "description": "Show each trait and the memories behind it.",
        "group": "Traits",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "trait-set",
        "label": "Set trait",
        "description": "Give a trait your own score.",
        "group": "Traits",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "trait",
            "label": "Trait",
            "type": "select",
            "required": true,
            "default": "warmth",
            "options": [
              {
                "value": "warmth",
                "label": "Warmth"
              },
              {
                "value": "playfulness",
                "label": "Playfulness"
              },
              {
                "value": "curiosity",
                "label": "Curiosity"
              },
              {
                "value": "directness",
                "label": "Directness"
              },
              {
                "value": "seriousness",
                "label": "Seriousness"
              }
            ]
          },
          {
            "key": "score",
            "label": "Score",
            "description": "From -100 to 100. 0 is no leaning.",
            "type": "number",
            "min": -100,
            "max": 100,
            "step": 1,
            "required": true
          },
          {
            "key": "pinned",
            "label": "Keep it fixed",
            "description": "Sleep does not move a fixed trait.",
            "type": "boolean",
            "default": false
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "trait-reset",
        "label": "Reset trait",
        "description": "Set a trait back to 0 and let it move freely.",
        "group": "Traits",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "trait",
            "label": "Trait",
            "type": "select",
            "required": true,
            "default": "warmth",
            "options": [
              {
                "value": "warmth",
                "label": "Warmth"
              },
              {
                "value": "playfulness",
                "label": "Playfulness"
              },
              {
                "value": "curiosity",
                "label": "Curiosity"
              },
              {
                "value": "directness",
                "label": "Directness"
              },
              {
                "value": "seriousness",
                "label": "Seriousness"
              }
            ]
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "intent-select",
        "label": "Check the emotion of the next reply",
        "description": "Show the emotion that the traits lead to, or check one by name.",
        "group": "Traits",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "intent",
            "label": "Emotion",
            "type": "select",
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
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "budget-show",
        "label": "Show spending",
        "description": "Show what the companion used today without being asked, and its limits.",
        "group": "Spending",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "budget-set",
        "label": "Limit spending",
        "description": "Set daily limits and quiet hours for what the companion does by itself.",
        "group": "Spending",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "turns",
            "label": "Turns a day",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "tokens",
            "label": "Tokens a day",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "clearTokens",
            "label": "Remove daily token limit",
            "type": "boolean",
            "default": false
          },
          {
            "key": "costUsd",
            "label": "Daily cost limit in USD",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "clearCost",
            "label": "Remove daily cost limit",
            "type": "boolean",
            "default": false
          },
          {
            "key": "quietTimes",
            "label": "Quiet hours",
            "description": "For example 22:00-08:00. Write off to end them.",
            "type": "string",
            "placeholder": "22:00-08:00"
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "budget-settle",
        "label": "Record what a turn used",
        "description": "Report the real use of a turn the companion started.",
        "group": "Spending",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "attempt",
            "label": "Attempt ID",
            "description": "The ID the earlier step gave.",
            "type": "string",
            "required": true
          },
          {
            "key": "usedTokens",
            "label": "Tokens used",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "usedCostUsd",
            "label": "Cost in USD",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-run",
        "label": "Run sleep",
        "description": "Summarize new messages in a bound chat. The request and reply stay in that chat.",
        "group": "Sleep",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "maxTokens",
            "label": "Most tokens it may use",
            "description": "Needed when the companion has a token limit.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Maximum cost in USD",
            "description": "Needed when the companion has a cost limit.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          }
        ]
      },
      {
        "id": "sleep-start",
        "label": "Start sleep",
        "description": "Begin to sum up what was said into memories.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-next",
        "label": "Take the next sleep batch",
        "description": "Reserve room in the budget and get the next part to sum up.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "provider",
            "label": "Provider",
            "description": "Short provider name or the full harness ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "account",
            "label": "Account",
            "description": "The account as the provider names it.",
            "type": "string",
            "required": true
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "The full current text of the linked persona. It has to match the linked one.",
            "type": "string",
            "required": true
          },
          {
            "key": "maxTokens",
            "label": "Most tokens it may use",
            "description": "Needed when the companion has a token limit.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Maximum cost in USD",
            "description": "Needed when the companion has a cost limit.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-finish",
        "label": "Save a sleep batch",
        "description": "Bring back the summary of a batch.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "attempt",
            "label": "Attempt ID",
            "description": "The ID the earlier step gave.",
            "type": "string",
            "required": true
          },
          {
            "key": "summary",
            "label": "Summary",
            "type": "string",
            "required": true
          },
          {
            "key": "usedTokens",
            "label": "Tokens used",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "usedCostUsd",
            "label": "Cost in USD",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "bondDelta",
            "label": "Bond change with summary evidence",
            "type": "number",
            "min": -25,
            "max": 25,
            "step": 1
          }
        ]
      },
      {
        "id": "sleep-commit",
        "label": "Keep what sleep wrote",
        "description": "Turn the finished summaries into memories.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-cancel",
        "label": "Cancel sleep",
        "description": "End the sleep and keep none of it.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-undo",
        "label": "Undo sleep",
        "description": "Archive the memories that one sleep wrote.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "run",
            "label": "Sleep ID",
            "description": "Show sleep reports lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-show",
        "label": "Show sleep reports",
        "description": "Show the sleep in progress and the latest reports.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "initiative-show",
        "label": "Show when it may speak first",
        "description": "Show whether the companion may start a conversation, and when.",
        "group": "Speaking first",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "initiative-set",
        "label": "Let it speak first",
        "description": "Allow the companion to start a conversation, or stop allowing it.",
        "group": "Speaking first",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "enabled",
            "label": "May speak first",
            "type": "boolean",
            "default": true
          },
          {
            "key": "deliver",
            "label": "How",
            "type": "select",
            "default": "chat",
            "options": [
              {
                "value": "chat",
                "label": "Write in its chat"
              },
              {
                "value": "notice",
                "label": "Show a notice"
              }
            ]
          },
          {
            "key": "everyMinutes",
            "label": "Minutes between two times",
            "description": "At least 15. Default 240.",
            "type": "number",
            "min": 15,
            "max": 10080,
            "step": 1
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "initiative-stop",
        "label": "Stop it from speaking first",
        "description": "The companion waits until your next message.",
        "group": "Speaking first",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "initiative-claim",
        "label": "Let it speak now",
        "description": "Use the next chance to speak first, if there is one now.",
        "group": "Speaking first",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "deliver",
            "label": "How",
            "type": "select",
            "default": "none",
            "options": [
              {
                "value": "none",
                "label": "Only reserve the turn"
              },
              {
                "value": "chat",
                "label": "Write in its chat"
              },
              {
                "value": "notice",
                "label": "Show a notice"
              }
            ]
          },
          {
            "key": "maxTokens",
            "label": "Most tokens it may use",
            "description": "Needed when the companion has a token limit.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Maximum cost in USD",
            "description": "Needed when the companion has a cost limit.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ],
        "requiresChatOn": {
          "key": "deliver",
          "is": "chat"
        }
      },
      {
        "id": "council-create",
        "label": "Start a council",
        "description": "Let several companions discuss a topic. The first member sums it up.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "topic",
            "label": "Topic",
            "type": "string",
            "required": true
          },
          {
            "key": "memberNames",
            "label": "Members",
            "description": "2 to 6 names, separated by commas. Each needs an allowed account.",
            "type": "string",
            "placeholder": "Mira, Otto"
          },
          {
            "key": "rounds",
            "label": "Rounds",
            "description": "Default 3.",
            "type": "number",
            "min": 1,
            "max": 6,
            "step": 1
          },
          {
            "key": "minutes",
            "label": "Time limit in minutes",
            "description": "Default 60.",
            "type": "number",
            "min": 1,
            "max": 1440,
            "step": 1
          },
          {
            "key": "autoRun",
            "label": "Run now in member chats",
            "type": "boolean",
            "default": false
          }
        ]
      },
      {
        "id": "council-run",
        "label": "Run council",
        "description": "Send each round to the member chats. Requests and replies stay in those chats.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "maxTokens",
            "label": "Most tokens it may use",
            "description": "Needed when the companion has a token limit.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Maximum cost in USD",
            "description": "Needed when the companion has a cost limit.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "To ask a member: the full current text of its linked persona.",
            "type": "string"
          }
        ]
      },
      {
        "id": "council-round",
        "label": "Take a council step",
        "description": "Ask the next member, bring in its answer, publish it or drop it.",
        "group": "Council",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "action",
            "label": "Step",
            "type": "select",
            "required": true,
            "default": "next",
            "options": [
              {
                "value": "next",
                "label": "Ask the next member"
              },
              {
                "value": "hold",
                "label": "Bring in an answer"
              },
              {
                "value": "publish",
                "label": "Publish an answer"
              },
              {
                "value": "discard",
                "label": "Drop a turn"
              }
            ]
          },
          {
            "key": "companion",
            "label": "Member",
            "description": "Name or ID. Leave empty for whoever is next.",
            "type": "string"
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "To ask a member: the full current text of its linked persona.",
            "type": "string"
          },
          {
            "key": "turn",
            "label": "Turn ID",
            "description": "To bring in, publish or drop an answer.",
            "type": "string"
          },
          {
            "key": "answerText",
            "label": "Answer",
            "description": "To bring in an answer.",
            "type": "string"
          },
          {
            "key": "dissent",
            "label": "Disagreement",
            "description": "Kept word for word beside the summary.",
            "type": "string"
          },
          {
            "key": "usedTokens",
            "label": "Tokens used",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "usedCostUsd",
            "label": "Cost in USD",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "maxTokens",
            "label": "Most tokens it may use",
            "description": "Needed when the companion has a token limit.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Maximum cost in USD",
            "description": "Needed when the companion has a cost limit.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "deliver",
            "label": "Also",
            "type": "select",
            "default": "none",
            "options": [
              {
                "value": "none",
                "label": "Nothing else"
              },
              {
                "value": "chat",
                "label": "Ask in the member's own chat"
              },
              {
                "value": "notice",
                "label": "Show a notice"
              }
            ]
          }
        ]
      },
      {
        "id": "council-steer",
        "label": "Guide a council",
        "description": "Say something to a council, or pause, resume or end it.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "action",
            "label": "What to do",
            "type": "select",
            "required": true,
            "default": "say",
            "options": [
              {
                "value": "say",
                "label": "Say something"
              },
              {
                "value": "topic",
                "label": "Change the topic"
              },
              {
                "value": "pause",
                "label": "Pause"
              },
              {
                "value": "resume",
                "label": "Resume"
              },
              {
                "value": "end",
                "label": "End"
              },
              {
                "value": "members",
                "label": "Change the members"
              }
            ]
          },
          {
            "key": "text",
            "label": "Your words",
            "description": "For a message or a new topic.",
            "type": "string"
          },
          {
            "key": "to",
            "label": "Only to",
            "description": "One member by name. Leave empty for all.",
            "type": "string"
          },
          {
            "key": "memberNames",
            "label": "New members",
            "description": "All names, separated by commas.",
            "type": "string"
          }
        ]
      },
      {
        "id": "council-grant",
        "label": "Share a memory",
        "description": "Let other members of one council use a memory.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "companion",
            "label": "Whose memory",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "memory",
            "label": "Memory ID",
            "description": "Show memories lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "sharedWith",
            "label": "Share with",
            "description": "Names, separated by commas. Leave empty for every member.",
            "type": "string"
          }
        ]
      },
      {
        "id": "council-revoke",
        "label": "Take a shared memory back",
        "description": "End a share, with all that was made of it.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "grant",
            "label": "Share ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "council-reauthorize",
        "label": "Use an excluded entry again",
        "description": "Let one excluded entry back into the council, or take that back.",
        "group": "Council",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "entry",
            "label": "Entry ID",
            "type": "string",
            "required": true
          },
          {
            "key": "hash",
            "label": "Fingerprint of the text",
            "description": "Show councils has it beside the text.",
            "type": "string"
          },
          {
            "key": "sharedWith",
            "label": "For",
            "description": "Names, separated by commas. Leave empty for every member.",
            "type": "string"
          },
          {
            "key": "withdraw",
            "label": "Take the permission back",
            "type": "boolean",
            "default": false
          }
        ]
      },
      {
        "id": "council-status",
        "label": "Show councils",
        "description": "List the councils, or show one with everything said in it.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Leave empty for all.",
            "type": "string"
          },
          {
            "key": "turn",
            "label": "Turn ID",
            "description": "To read an answer that is not published yet.",
            "type": "string"
          },
          {
            "key": "after",
            "label": "Continue after entry ID",
            "description": "For the next page of a long council.",
            "type": "string"
          }
        ]
      },
      {
        "id": "history-import",
        "label": "Read earlier turns of this chat",
        "description": "Let the companion know what was said here before it joined.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "requiresChatOn": true
      },
      {
        "id": "bond-show",
        "label": "Show bond",
        "description": "See the current stage, score, activity, levels and rules.",
        "group": "Bond",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "bond-set",
        "label": "Set bond",
        "description": "Choose a stage or score and a level or XP directly. A manual score replaces earlier evaluations.",
        "group": "Bond",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "bondEnabled",
            "label": "Enable bond",
            "type": "boolean"
          },
          {
            "key": "stage",
            "label": "Jump to stage by name",
            "type": "string"
          },
          {
            "key": "score",
            "label": "Set score",
            "type": "number",
            "min": 0,
            "max": 100,
            "step": 1
          },
          {
            "key": "xp",
            "label": "Set XP",
            "type": "number",
            "min": 0,
            "max": 9007199254740991,
            "step": 1
          },
          {
            "key": "level",
            "label": "Jump to level",
            "type": "number",
            "min": 0,
            "max": 9007199254740991,
            "step": 1
          },
          {
            "key": "autoProgress",
            "label": "Allow sleep evaluations",
            "type": "boolean"
          },
          {
            "key": "decayEnabled",
            "label": "Allow inactivity decay",
            "type": "boolean"
          },
          {
            "key": "rulesJson",
            "label": "Custom rules (JSON)",
            "type": "string",
            "description": "Optional stages (min, name, guidance, rubric), milestones (xp, level, label), dailyXp, graceDays and decayPerDay.",
            "multiline": true
          }
        ]
      },
      {
        "id": "bond-reset",
        "label": "Reset bond",
        "description": "Remove all bond progress and custom rules. Turn the bond off.",
        "group": "Bond",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      }
    ]
  },
  "activation": [
    "chat.enabled",
    "command"
  ]
}
`;

it("preserves the 0.5.0 contract independently of the current manifest", () => {
  assert.equal(createHash("sha256").update(previousManifest).digest("hex"), "e2eb32a521cdc2a805c33433f62cdfed44d55bd3a371708981173f6b354d2a5d");
  const previous = JSON.parse(previousManifest);
  assert.equal(previous.dataSchema, 3);
  assert.deepEqual([...previous.permissions, "chat.send:activity"], manifest.permissions);
  assert.equal(previous.hostApi, manifest.hostApi);
});

// Frozen alongside 0.5.0 so the release manifest can evolve independently.
const manifest051 = `{
  "id": "companions",
  "version": "0.5.1",
  "name": "Companions",
  "description": "Companions with a character and a memory of their own, in your chats and in councils.",
  "hostApi": "^1.5",
  "minApp": "0.6.2",
  "dataSchema": 4,
  "backend": {
    "kind": "node",
    "entry": "backend/index.mjs"
  },
  "permissions": [
    "ui",
    "chat.events:text",
    "chat.history:read",
    "chat.send",
    "notify"
  ],
  "contributes": {
    "chat.toggle": [
      {
        "id": "enabled",
        "label": "Companion",
        "description": "Let the companion bound to this chat keep its history.",
        "icon": "sparkles"
      }
    ],
    "chat.status": [
      {
        "id": "status",
        "label": "Companion",
        "icon": "sparkles"
      }
    ],
    "settings.schema": [
      {
        "id": "settings",
        "fields": [
          {
            "key": "contextBytes",
            "label": "Context size",
            "description": "The most bytes of history and memories in one context.",
            "type": "number",
            "default": 96000,
            "min": 1000,
            "max": 192000,
            "step": 1000,
            "group": "Memory"
          },
          {
            "key": "initiativePollSeconds",
            "group": "Autonomy",
            "label": "Seconds between checks",
            "type": "number",
            "min": 15,
            "max": 3600,
            "step": 1,
            "default": 60
          },
          {
            "key": "autoSleepInQuietHours",
            "group": "Autonomy",
            "label": "Summarize new exchanges during quiet hours",
            "description": "Uses the companion chat and its daily spending limits.",
            "type": "boolean",
            "default": false
          }
        ]
      }
    ],
    "sidebar.view": [
      {
        "id": "companions-directory",
        "optional": true,
        "label": "Companions",
        "description": "Long-lived AI companions with sourced memory, traits, quiet hours, and councils.",
        "icon": "sparkles",
        "previewInSidebar": true,
        "emptyTitle": "No companions yet",
        "emptyDescription": "Create a companion with its own personality, sourced memory, and quiet hours.",
        "createLabel": "New companion",
        "primarySectionTitle": "Primary companion",
        "primarySectionDescription": "Your main companion for everyday chats and long-term memory.",
        "secondarySectionTitle": "More companions",
        "secondarySectionDescription": "Add companions with unique personalities or bring them together in a council.",
        "listCommand": "companion-list",
        "createCommand": "companion-create",
        "detailCommand": "companion-detail",
        "avatarCommand": "companion-avatar",
        "primaryCommand": "companion-primary",
        "deleteCommand": "companion-delete",
        "startChatCommand": "companion-bind",
        "itemArg": "companion",
        "configureSections": [
          {
            "title": "Profile",
            "commands": [
              "companion-overview",
              "companion-profile"
            ]
          },
          {
            "title": "Memories",
            "commands": [
              "memory-inspect",
              "memory-remember",
              "memory-correct",
              "memory-forget",
              "context-preview",
              "sleep-run",
              "sleep-show",
              "sleep-undo"
            ]
          },
          {
            "title": "Traits and limits",
            "commands": [
              "trait-show",
              "trait-set",
              "trait-reset",
              "budget-show",
              "budget-set",
              "initiative-show",
              "initiative-set",
              "initiative-stop",
              "initiative-claim"
            ]
          },
          {
            "title": "Accounts",
            "commands": [
              "account-allow",
              "account-withdraw"
            ]
          },
          {
            "title": "Councils",
            "commands": [
              "council-status",
              "council-create",
              "council-steer",
              "council-run",
              "council-grant",
              "council-revoke"
            ]
          },
          {
            "title": "Bond",
            "commands": [
              "bond-show",
              "bond-set",
              "bond-reset"
            ]
          }
        ]
      }
    ],
    "command": [
      {
        "id": "companion-create",
        "label": "Create companion",
        "description": "Add a companion with a memory of its own.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "name",
            "label": "Name",
            "description": "Up to 80 characters.",
            "type": "string",
            "required": true
          },
          {
            "key": "role",
            "label": "Role",
            "type": "string"
          },
          {
            "key": "style",
            "label": "Way of speaking",
            "type": "string",
            "description": "Up to 1500 characters.",
            "multiline": true
          },
          {
            "key": "prompt",
            "label": "Instructions",
            "description": "Up to 8000 characters.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "goalList",
            "label": "Goals",
            "description": "Up to 20 goals, separated by semicolons or new lines.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "boundaryList",
            "label": "Boundaries",
            "description": "Separate boundaries with semicolons or new lines.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "timeAware",
            "label": "Use local time and absence cues",
            "type": "boolean"
          },
          {
            "key": "returnAfterMinutes",
            "label": "Minutes before a welcome back (default 360)",
            "type": "number",
            "min": 15,
            "max": 43200,
            "step": 1
          },
          {
            "key": "starterList",
            "label": "First greetings",
            "type": "string",
            "description": "One per line, up to 20 lines of 200 characters. Enter off to clear.",
            "multiline": true
          },
          {
            "key": "returnerList",
            "label": "Welcome back greetings",
            "type": "string",
            "description": "One per line, up to 20 lines of 200 characters. Enter off to clear.",
            "multiline": true
          }
        ]
      },
      {
        "id": "companion-list",
        "label": "Show companions",
        "description": "List the companions with their chats, personas and allowed accounts.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "after",
            "label": "Continue details after companion ID",
            "type": "string"
          }
        ]
      },
      {
        "id": "companion-bind",
        "label": "Bind companion",
        "description": "Put a companion into this chat, link it to a persona, or both.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "bindChat",
            "label": "Use it in this chat",
            "description": "Turn this off to link a persona only, for example for a council member.",
            "type": "boolean",
            "default": true
          },
          {
            "key": "persona",
            "label": "Persona name",
            "description": "Leave empty to bind this chat only.",
            "type": "string"
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "The full text of the persona. Needed with a persona name.",
            "type": "string"
          }
        ],
        "requiresChatOn": {
          "key": "bindChat",
          "is": true
        }
      },
      {
        "id": "companion-unbind",
        "label": "Release companion",
        "description": "Take the companion out of this chat, or end its link to a persona.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "release",
            "label": "Release it from",
            "type": "select",
            "required": true,
            "default": "chat",
            "options": [
              {
                "value": "chat",
                "label": "This chat"
              },
              {
                "value": "persona",
                "label": "Its persona"
              }
            ]
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Only for a persona. Name or ID.",
            "type": "string"
          }
        ],
        "requiresChatOn": {
          "key": "release",
          "is": "chat"
        }
      },
      {
        "id": "account-allow",
        "label": "Allow an account",
        "description": "Let a provider account receive this companion's memories and history.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "provider",
            "label": "Provider",
            "description": "Short provider name or the full harness ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "account",
            "label": "Account",
            "description": "Account label, email or ID. Write default for the sign-in of the harness CLI.",
            "type": "string",
            "required": true
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "account-withdraw",
        "label": "Stop allowing an account",
        "description": "End what an account was allowed to receive.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "provider",
            "label": "Provider",
            "description": "Short provider name or the full harness ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "account",
            "label": "Account",
            "description": "Account label, email or ID. Write default for the sign-in of the harness CLI.",
            "type": "string",
            "required": true
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "memory-remember",
        "label": "Remember",
        "description": "Write down something the companion should know.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "text",
            "label": "What to remember",
            "type": "string",
            "required": true,
            "multiline": true
          },
          {
            "key": "kind",
            "label": "Kind",
            "type": "select",
            "default": "fact",
            "options": [
              {
                "value": "fact",
                "label": "Fact"
              },
              {
                "value": "preference",
                "label": "Preference"
              },
              {
                "value": "event",
                "label": "Event"
              },
              {
                "value": "promise",
                "label": "Promise"
              }
            ]
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "memory-correct",
        "label": "Correct memory",
        "description": "Replace a memory with a new wording.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "memory",
            "label": "Memory ID",
            "description": "Show memories lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "text",
            "label": "New wording",
            "type": "string",
            "required": true,
            "multiline": true
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "memory-forget",
        "label": "Forget",
        "description": "Take a memory out of use for good.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "memory",
            "label": "Memory ID",
            "description": "Show memories lists the IDs.",
            "type": "string"
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "memoryIds",
            "label": "More memory IDs",
            "type": "string",
            "description": "Separate with commas, semicolons or new lines.",
            "multiline": true
          },
          {
            "key": "pruneStale",
            "label": "Forget all stale memories",
            "type": "boolean"
          }
        ]
      },
      {
        "id": "memory-inspect",
        "label": "Show memories",
        "description": "List what the companion remembers.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "memory",
            "label": "Memory ID",
            "description": "Leave empty for all.",
            "type": "string"
          },
          {
            "key": "after",
            "label": "Continue after memory ID",
            "description": "For the next page of a long list.",
            "type": "string"
          },
          {
            "key": "query",
            "label": "Text contains",
            "type": "string"
          },
          {
            "key": "kind",
            "label": "Kind",
            "type": "select",
            "default": "all",
            "options": [
              {
                "value": "all",
                "label": "All"
              },
              {
                "value": "fact",
                "label": "Fact"
              },
              {
                "value": "preference",
                "label": "Preference"
              },
              {
                "value": "event",
                "label": "Event"
              },
              {
                "value": "promise",
                "label": "Promise"
              },
              {
                "value": "summary",
                "label": "Summary"
              }
            ]
          },
          {
            "key": "status",
            "label": "Status",
            "type": "select",
            "default": "all",
            "options": [
              {
                "value": "all",
                "label": "All"
              },
              {
                "value": "active",
                "label": "Active"
              },
              {
                "value": "stale",
                "label": "Stale"
              },
              {
                "value": "replaced",
                "label": "Replaced"
              },
              {
                "value": "revoked",
                "label": "Revoked"
              },
              {
                "value": "archived",
                "label": "Archived"
              }
            ]
          }
        ]
      },
      {
        "id": "context-preview",
        "label": "Preview context",
        "description": "Show what Flock tells the model about this companion before each message.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "companion-overview",
        "label": "Overview",
        "description": "Review the profile, presence, traits, bond, limits, accounts and memory in one place.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "companion-profile",
        "label": "Edit profile",
        "description": "Edit the profile. Clear optional text to remove it.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "name",
            "label": "New name",
            "type": "string"
          },
          {
            "key": "role",
            "label": "Role",
            "type": "string"
          },
          {
            "key": "style",
            "label": "Way of speaking",
            "type": "string",
            "description": "Up to 1500 characters.",
            "multiline": true
          },
          {
            "key": "prompt",
            "label": "Instructions",
            "description": "Up to 8000 characters.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "goalList",
            "label": "Goals",
            "description": "Up to 20 goals, separated by semicolons or new lines.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "boundaryList",
            "label": "Boundaries",
            "description": "Separate boundaries with semicolons or new lines.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "timeAware",
            "label": "Use local time and absence cues",
            "type": "boolean"
          },
          {
            "key": "returnAfterMinutes",
            "label": "Minutes before a welcome back (default 360)",
            "type": "number",
            "min": 15,
            "max": 43200,
            "step": 1
          },
          {
            "key": "starterList",
            "label": "First greetings",
            "type": "string",
            "description": "One per line, up to 20 lines of 200 characters. Enter off to clear.",
            "multiline": true
          },
          {
            "key": "returnerList",
            "label": "Welcome back greetings",
            "type": "string",
            "description": "One per line, up to 20 lines of 200 characters. Enter off to clear.",
            "multiline": true
          }
        ]
      },
      {
        "id": "companion-detail",
        "label": "View settings",
        "description": "Read the current profile, bond, daily limits and initiative.",
        "group": "Companion",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "companion-avatar",
        "label": "Change picture",
        "description": "Use an imported picture for this companion.",
        "group": "Companion",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "avatar",
            "label": "Imported picture",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "companion-primary",
        "label": "Make primary",
        "description": "Show this companion first.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "companion-delete",
        "label": "Delete companion",
        "description": "Remove this companion and release its chats. Retry pending file cleanup with the same ID.",
        "group": "Companion",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "trait-show",
        "label": "Show traits",
        "description": "Show each trait and the memories behind it.",
        "group": "Traits",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "trait-set",
        "label": "Set trait",
        "description": "Give a trait your own score.",
        "group": "Traits",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "trait",
            "label": "Trait",
            "type": "select",
            "required": true,
            "default": "warmth",
            "options": [
              {
                "value": "warmth",
                "label": "Warmth"
              },
              {
                "value": "playfulness",
                "label": "Playfulness"
              },
              {
                "value": "curiosity",
                "label": "Curiosity"
              },
              {
                "value": "directness",
                "label": "Directness"
              },
              {
                "value": "seriousness",
                "label": "Seriousness"
              }
            ]
          },
          {
            "key": "score",
            "label": "Score",
            "description": "From -100 to 100. 0 is no leaning.",
            "type": "number",
            "min": -100,
            "max": 100,
            "step": 1,
            "required": true
          },
          {
            "key": "pinned",
            "label": "Keep it fixed",
            "description": "Sleep does not move a fixed trait.",
            "type": "boolean",
            "default": false
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "trait-reset",
        "label": "Reset trait",
        "description": "Set a trait back to 0 and let it move freely.",
        "group": "Traits",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "trait",
            "label": "Trait",
            "type": "select",
            "required": true,
            "default": "warmth",
            "options": [
              {
                "value": "warmth",
                "label": "Warmth"
              },
              {
                "value": "playfulness",
                "label": "Playfulness"
              },
              {
                "value": "curiosity",
                "label": "Curiosity"
              },
              {
                "value": "directness",
                "label": "Directness"
              },
              {
                "value": "seriousness",
                "label": "Seriousness"
              }
            ]
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "intent-select",
        "label": "Check the emotion of the next reply",
        "description": "Show the emotion that the traits lead to, or check one by name.",
        "group": "Traits",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "intent",
            "label": "Emotion",
            "type": "select",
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
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "budget-show",
        "label": "Show spending",
        "description": "Show what the companion used today without being asked, and its limits.",
        "group": "Spending",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "budget-set",
        "label": "Limit spending",
        "description": "Set daily limits and quiet hours for what the companion does by itself.",
        "group": "Spending",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "turns",
            "label": "Turns a day",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "tokens",
            "label": "Tokens a day",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "clearTokens",
            "label": "Remove daily token limit",
            "type": "boolean",
            "default": false
          },
          {
            "key": "costUsd",
            "label": "Daily cost limit in USD",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "clearCost",
            "label": "Remove daily cost limit",
            "type": "boolean",
            "default": false
          },
          {
            "key": "quietTimes",
            "label": "Quiet hours",
            "description": "For example 22:00-08:00. Write off to end them.",
            "type": "string",
            "placeholder": "22:00-08:00"
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "budget-settle",
        "label": "Record what a turn used",
        "description": "Report the real use of a turn the companion started.",
        "group": "Spending",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "attempt",
            "label": "Attempt ID",
            "description": "The ID the earlier step gave.",
            "type": "string",
            "required": true
          },
          {
            "key": "usedTokens",
            "label": "Tokens used",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "usedCostUsd",
            "label": "Cost in USD",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-run",
        "label": "Run sleep",
        "description": "Summarize new messages in a visible chat. Review the result in Show sleep reports before keeping it.",
        "group": "Sleep",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "maxTokens",
            "label": "Estimated tokens",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 1,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Estimated cost in USD",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 0.000001,
            "step": 0.000001
          }
        ]
      },
      {
        "id": "sleep-start",
        "label": "Start sleep",
        "description": "Begin to sum up what was said into memories.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-next",
        "label": "Take the next sleep batch",
        "description": "Reserve room in the budget and get the next part to sum up.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "provider",
            "label": "Provider",
            "description": "Short provider name or the full harness ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "account",
            "label": "Account",
            "description": "The account as the provider names it.",
            "type": "string",
            "required": true
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "The full current text of the linked persona. It has to match the linked one.",
            "type": "string",
            "required": true
          },
          {
            "key": "maxTokens",
            "label": "Estimated tokens",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 1,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Estimated cost in USD",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 0.000001,
            "step": 0.000001
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-finish",
        "label": "Save a sleep batch",
        "description": "Bring back the summary of a batch.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "attempt",
            "label": "Attempt ID",
            "description": "The ID the earlier step gave.",
            "type": "string",
            "required": true
          },
          {
            "key": "summary",
            "label": "Summary",
            "type": "string",
            "required": true
          },
          {
            "key": "usedTokens",
            "label": "Tokens used",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "usedCostUsd",
            "label": "Cost in USD",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 0.000001
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "bondDelta",
            "label": "Bond change with summary evidence",
            "type": "number",
            "min": -25,
            "max": 25,
            "step": 1
          }
        ]
      },
      {
        "id": "sleep-commit",
        "label": "Keep what sleep wrote",
        "description": "Turn the finished summaries into memories.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "run",
            "label": "Reviewed run ID",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "sleep-cancel",
        "label": "Cancel sleep",
        "description": "End the sleep and keep none of it.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-undo",
        "label": "Undo sleep",
        "description": "Archive the memories that one sleep wrote.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "run",
            "label": "Sleep ID",
            "description": "Show sleep reports lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "sleep-show",
        "label": "Show sleep reports",
        "description": "Review each generated summary, its sources and proposed changes before keeping the run.",
        "group": "Sleep",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "batch",
            "label": "Batch to review",
            "type": "number",
            "min": 1,
            "step": 1
          }
        ]
      },
      {
        "id": "initiative-show",
        "label": "Show when it may speak first",
        "description": "Show whether the companion may start a conversation, and when.",
        "group": "Speaking first",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "initiative-set",
        "label": "Let it speak first",
        "description": "Scheduled chat turns have no cost or token estimate. Clear those caps or start manually with estimates.",
        "group": "Speaking first",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "enabled",
            "label": "May speak first",
            "type": "boolean",
            "default": true
          },
          {
            "key": "deliver",
            "label": "How",
            "type": "select",
            "default": "chat",
            "options": [
              {
                "value": "chat",
                "label": "Write in its chat"
              },
              {
                "value": "notice",
                "label": "Show a notice"
              }
            ]
          },
          {
            "key": "everyMinutes",
            "label": "Minutes between two times",
            "description": "At least 15. Default 240.",
            "type": "number",
            "min": 15,
            "max": 10080,
            "step": 1
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "initiative-stop",
        "label": "Stop it from speaking first",
        "description": "The companion waits until your next message.",
        "group": "Speaking first",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "initiative-claim",
        "label": "Let it speak now",
        "description": "Use the next chance to speak first, if there is one now.",
        "group": "Speaking first",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "deliver",
            "label": "How",
            "type": "select",
            "default": "none",
            "options": [
              {
                "value": "none",
                "label": "Only reserve the turn"
              },
              {
                "value": "chat",
                "label": "Write in its chat"
              },
              {
                "value": "notice",
                "label": "Show a notice"
              }
            ]
          },
          {
            "key": "maxTokens",
            "label": "Estimated tokens",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 1,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Estimated cost in USD",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 0.000001,
            "step": 0.000001
          },
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ],
        "requiresChatOn": {
          "key": "deliver",
          "is": "chat"
        }
      },
      {
        "id": "council-create",
        "label": "Start a council",
        "description": "Let several companions discuss a topic. The first member sums it up.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "topic",
            "label": "Topic",
            "type": "string",
            "required": true
          },
          {
            "key": "memberNames",
            "label": "Members",
            "description": "2 to 6 names, separated by commas. Each needs an allowed account.",
            "type": "string",
            "placeholder": "Mira, Otto"
          },
          {
            "key": "rounds",
            "label": "Rounds",
            "description": "Default 3.",
            "type": "number",
            "min": 1,
            "max": 6,
            "step": 1
          },
          {
            "key": "minutes",
            "label": "Time limit in minutes",
            "description": "Default 60.",
            "type": "number",
            "min": 1,
            "max": 1440,
            "step": 1
          },
          {
            "key": "autoRun",
            "label": "Run now in member chats",
            "type": "boolean",
            "default": false
          },
          {
            "key": "maxTokens",
            "label": "Estimated tokens",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 1,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Estimated cost in USD",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 0.000001,
            "step": 0.000001
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "For each linked persona supply a JSON array of locator, name and instructions. For one, enter its current instructions.",
            "type": "string",
            "multiline": true
          }
        ]
      },
      {
        "id": "council-run",
        "label": "Run council",
        "description": "Send each round to the member chats. Requests and replies stay in those chats.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "maxTokens",
            "label": "Estimated tokens",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 1,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Estimated cost in USD",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 0.000001,
            "step": 0.000001
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "For each linked persona supply a JSON array of locator, name and instructions. For one, enter its current instructions.",
            "type": "string",
            "multiline": true
          }
        ]
      },
      {
        "id": "council-round",
        "label": "Take a council step",
        "description": "Ask a member, hold, publish or drop an answer. Report actual costs separately with the turn ID in budget settlement.",
        "group": "Council",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "action",
            "label": "Step",
            "type": "select",
            "required": true,
            "default": "next",
            "options": [
              {
                "value": "next",
                "label": "Ask the next member"
              },
              {
                "value": "hold",
                "label": "Bring in an answer"
              },
              {
                "value": "publish",
                "label": "Publish an answer"
              },
              {
                "value": "discard",
                "label": "Drop a turn"
              }
            ]
          },
          {
            "key": "companion",
            "label": "Member",
            "description": "Name or ID. Leave empty for whoever is next.",
            "type": "string"
          },
          {
            "key": "personaInstructions",
            "label": "Persona instructions",
            "description": "For each linked persona supply a JSON array of locator, name and instructions. For one, enter its current instructions.",
            "type": "string",
            "multiline": true
          },
          {
            "key": "turn",
            "label": "Turn ID",
            "description": "To bring in, publish or drop an answer.",
            "type": "string"
          },
          {
            "key": "answerText",
            "label": "Answer",
            "description": "To bring in an answer.",
            "type": "string"
          },
          {
            "key": "dissent",
            "label": "Disagreement",
            "description": "Kept word for word beside the summary.",
            "type": "string"
          },
          {
            "key": "usedTokens",
            "label": "Tokens used",
            "description": "Leave empty if unknown.",
            "type": "number",
            "min": 0,
            "step": 1
          },
          {
            "key": "maxTokens",
            "label": "Estimated tokens",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 1,
            "step": 1
          },
          {
            "key": "maxCostUsd",
            "label": "Estimated cost in USD",
            "description": "Positive reservation estimate for a capped metric. Actual use can exceed it.",
            "type": "number",
            "min": 0.000001,
            "step": 0.000001
          },
          {
            "key": "deliver",
            "label": "Also",
            "type": "select",
            "default": "none",
            "options": [
              {
                "value": "none",
                "label": "Nothing else"
              },
              {
                "value": "chat",
                "label": "Ask in the member's own chat"
              },
              {
                "value": "notice",
                "label": "Show a notice"
              }
            ]
          },
          {
            "key": "sources",
            "label": "Synthesis source entry IDs",
            "type": "string",
            "description": "Separate member entry IDs with commas or new lines.",
            "multiline": true
          }
        ]
      },
      {
        "id": "council-steer",
        "label": "Guide a council",
        "description": "Say something to a council, or pause, resume or end it.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "action",
            "label": "What to do",
            "type": "select",
            "required": true,
            "default": "say",
            "options": [
              {
                "value": "say",
                "label": "Say something"
              },
              {
                "value": "topic",
                "label": "Change the topic"
              },
              {
                "value": "pause",
                "label": "Pause"
              },
              {
                "value": "resume",
                "label": "Resume"
              },
              {
                "value": "end",
                "label": "End"
              },
              {
                "value": "members",
                "label": "Change the members"
              }
            ]
          },
          {
            "key": "text",
            "label": "Your words",
            "description": "For a message or a new topic.",
            "type": "string"
          },
          {
            "key": "to",
            "label": "Only to",
            "description": "One member by name. Leave empty for all.",
            "type": "string"
          },
          {
            "key": "memberNames",
            "label": "New members",
            "description": "All names, separated by commas.",
            "type": "string"
          }
        ]
      },
      {
        "id": "council-grant",
        "label": "Share a memory",
        "description": "Let other members of one council use a memory.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "companion",
            "label": "Whose memory",
            "description": "Name or ID.",
            "type": "string",
            "required": true
          },
          {
            "key": "memory",
            "label": "Memory ID",
            "description": "Show memories lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "sharedWith",
            "label": "Share with",
            "description": "Names, separated by commas. Leave empty for every member.",
            "type": "string"
          }
        ]
      },
      {
        "id": "council-revoke",
        "label": "Take a shared memory back",
        "description": "End a share, with all that was made of it.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "grant",
            "label": "Share ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          }
        ]
      },
      {
        "id": "council-reauthorize",
        "label": "Use an excluded entry again",
        "description": "Let one excluded entry back into the council, or take that back.",
        "group": "Council",
        "advanced": true,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Show councils lists the IDs.",
            "type": "string",
            "required": true
          },
          {
            "key": "entry",
            "label": "Entry ID",
            "type": "string",
            "required": true
          },
          {
            "key": "hash",
            "label": "Fingerprint of the text",
            "description": "Show councils has it beside the text.",
            "type": "string"
          },
          {
            "key": "sharedWith",
            "label": "For",
            "description": "Names, separated by commas. Leave empty for every member.",
            "type": "string"
          },
          {
            "key": "withdraw",
            "label": "Take the permission back",
            "type": "boolean",
            "default": false
          }
        ]
      },
      {
        "id": "council-status",
        "label": "Show councils",
        "description": "List the councils, or show one with everything said in it.",
        "group": "Council",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "council",
            "label": "Council ID",
            "description": "Leave empty for all.",
            "type": "string"
          },
          {
            "key": "turn",
            "label": "Turn ID",
            "description": "To read an answer that is not published yet.",
            "type": "string"
          },
          {
            "key": "after",
            "label": "Continue after council or entry ID",
            "description": "Use the council ID for a list, or entry ID inside one council.",
            "type": "string"
          }
        ]
      },
      {
        "id": "history-import",
        "label": "Read earlier turns of this chat",
        "description": "Let the companion know what was said here before it joined.",
        "group": "Memory",
        "advanced": false,
        "optional": true,
        "requiresChatOn": true,
        "fields": [
          {
            "key": "before",
            "label": "Continue before turn ID",
            "type": "string"
          }
        ]
      },
      {
        "id": "bond-show",
        "label": "Show bond",
        "description": "See the current stage, score, activity, levels and rules.",
        "group": "Bond",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      },
      {
        "id": "bond-set",
        "label": "Set bond",
        "description": "Choose a stage or score and a level or XP directly. A manual score replaces earlier evaluations.",
        "group": "Bond",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          },
          {
            "key": "bondEnabled",
            "label": "Enable bond",
            "type": "boolean"
          },
          {
            "key": "stage",
            "label": "Jump to stage by name",
            "type": "string"
          },
          {
            "key": "score",
            "label": "Set score",
            "type": "number",
            "min": 0,
            "max": 100,
            "step": 1
          },
          {
            "key": "xp",
            "label": "Set XP",
            "type": "number",
            "min": 0,
            "max": 9007199254740991,
            "step": 1
          },
          {
            "key": "level",
            "label": "Jump to level",
            "type": "number",
            "min": 0,
            "max": 9007199254740991,
            "step": 1
          },
          {
            "key": "autoProgress",
            "label": "Allow sleep evaluations",
            "type": "boolean"
          },
          {
            "key": "decayEnabled",
            "label": "Allow inactivity decay",
            "type": "boolean"
          },
          {
            "key": "rulesJson",
            "label": "Custom rules (JSON)",
            "type": "string",
            "description": "Optional stages (min, name, guidance, rubric), milestones (xp, level, label), dailyXp, graceDays and decayPerDay.",
            "multiline": true
          }
        ]
      },
      {
        "id": "bond-reset",
        "label": "Reset bond",
        "description": "Remove all bond progress and custom rules. Turn the bond off.",
        "group": "Bond",
        "advanced": false,
        "optional": true,
        "fields": [
          {
            "key": "companion",
            "label": "Companion",
            "description": "Name or ID. Leave empty for the companion of this chat.",
            "type": "string"
          }
        ]
      }
    ]
  },
  "activation": [
    "chat.enabled",
    "command"
  ]
}
`;

// The published patch differs from the frozen 0.5.1 bytes only in this field.
const manifest052 = manifest051.replace(
  '"version": "0.5.1"',
  '"version": "0.5.2"',
);
const frozenVersions = ["0.5.0", "0.5.1", "0.5.2", "0.5.3"];

it("keeps older descriptors frozen and requires activity delivery for 0.5.4", () => {
  assert.equal(
    createHash("sha256").update(manifest051).digest("hex"),
    "0dd79c5e94f21f18ebf25d705b1f38cf002954068139c58a375852591596ed38",
  );
  assert.equal(
    createHash("sha256").update(manifest052).digest("hex"),
    "2eb2fe92ca47ddd9ecb5148f023da3fe4132c413e27a995fce52a1530ef2728b",
  );
  assert.equal(JSON.parse(manifest051).version, "0.5.1");
  const previous = JSON.parse(manifest052);
  assert.equal(previous.version, "0.5.2");
  assert.deepEqual(manifest, {
    ...previous,
    version: "0.5.4",
    minApp: "0.6.3",
    permissions: [...previous.permissions, "chat.send:activity"],
  });
  for (const version of frozenVersions) {
    assert.throws(() => pack(TEMPORARY, { version }), /Only the current/);
    assert.equal(
      existsSync(join(TEMPORARY, `companions-${version}.flockplugin`)),
      false,
    );
  }
});

it("audit_c12_regression", () => {
  for (const version of ["0.2.0", ...frozenVersions, manifest.version]) {
    const dir = mkdtempSync(join(TEMPORARY, "collision-"));
    const path = join(dir, "companions-" + version + ".flockplugin");
    writeFileSync(path, "sentinel");
    assert.throws(() => pack(dir, { version }));
    assert.equal(readFileSync(path, "utf8"), "sentinel");
  }
});

it("audit_c12_control", () => {
  const first = pack(TEMPORARY);
  assert.deepEqual(pack(TEMPORARY, { version: manifest.version }), first);
  assert.throws(() => pack(TEMPORARY, { version: "9.9.9" }));
});

it("audit_c30_regression", () => {
  for (const line of ["import './absent.mjs'", "export * from './absent.mjs'", "import { x }\nfrom './absent.mjs'", "import 'node:missing'", "import '../../backend/index.mjs'", "const ="]) {
    const files = collect();
    files.find(([name]) => name === manifest.backend.entry)[1] = Buffer.from(line);
    assert.throws(() => build(files));
  }
});

it("audit_c30_control", () => {
  const files = collect();
  files.find(([name]) => name === manifest.backend.entry)[1] = Buffer.from("// import './missing.mjs'\nthrow Error('never run')");
  assert.equal(build(files).manifest.id, "companions");
});
