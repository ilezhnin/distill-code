// Run: node --test migrate-1-to-2.test.mjs

import assert from "node:assert/strict";
import {
  cpSync,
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

import { LibraryError, SpeakerLibrary } from "../src/library/library.mjs";
import { migrate1to2 } from "./migrate-1-to-2.mjs";

const temp = mkdtempSync(join(tmpdir(), "voice-migrate-"));
after(() => rmSync(temp, { recursive: true }));
const folder = () => mkdtempSync(join(temp, "data-"));

/** Every file below a folder with its bytes. */
const contentOf = (dir) =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((path) => [
        path.slice(dir.length),
        readFileSync(path).toString("hex"),
      ]),
  );

const SETTINGS = { voice: "alexei", speed: 0.8, speakMode: "answer" };

/** Data of schema 1 with a file beside it that Voice does not know. */
function schema1(state = { schemaVersion: 1, settings: SETTINGS, seen: [3] }) {
  const dataDir = folder();
  writeFileSync(join(dataDir, "state.json"), JSON.stringify(state));
  mkdirSync(join(dataDir, "other"));
  writeFileSync(join(dataDir, "other", "note.bin"), Buffer.of(0, 255));
  return dataDir;
}
const stateOf = (dataDir) =>
  JSON.parse(readFileSync(join(dataDir, "state.json"), "utf8"));

describe("the migration from schema 1 to 2", () => {
  it("keeps the settings and adds an empty library", () => {
    const dataDir = schema1();
    migrate1to2(dataDir);
    assert.deepEqual(stateOf(dataDir), {
      schemaVersion: 2,
      settings: SETTINGS,
      librarySchemaVersion: 1,
      speakers: [],
      speakerBindings: {},
      seen: [3],
    });
    assert.deepEqual(Object.keys(contentOf(dataDir)), [
      join("\\", "other", "note.bin"),
      join("\\", "state.json"),
    ]);
    const library = SpeakerLibrary.open(dataDir);
    library.bind("p1", library.addSpeaker("A"));
    assert.deepEqual(library.settings, SETTINGS);
  });

  it("audit_v09_control: initializes missing data and preserves unknown saved fields", () => {
    const dataDir = folder();
    migrate1to2(dataDir);
    assert.deepEqual(stateOf(dataDir).settings, {});
    assert.deepEqual(stateOf(dataDir).speakerBindings, {});
    const saved = schema1({ schemaVersion: 1, seen: [3] });
    migrate1to2(saved);
    assert.deepEqual(stateOf(saved).settings, {});
    assert.deepEqual(stateOf(saved).seen, [3]);
  });

  it("does not touch the original, which a rollback goes back to", () => {
    // Like the host does it: the new version only gets a copy.
    const original = schema1();
    const before = contentOf(original);
    const copy = folder();
    cpSync(original, copy, { recursive: true });
    migrate1to2(copy);
    SpeakerLibrary.open(copy).addSpeaker("A");
    assert.deepEqual(contentOf(original), before);
  });

  it("leaves schema 1 as it was when the new state cannot be written", () => {
    const dataDir = schema1();
    // Nothing can be written beside the state while a folder has that name.
    mkdirSync(join(dataDir, "state.json.tmp"));
    const before = contentOf(dataDir);
    assert.throws(
      () => migrate1to2(dataDir),
      (error) =>
        error instanceof LibraryError && error.code === "storage_failed",
    );
    assert.deepEqual(contentOf(dataDir), before);
  });

  for (const [name, state, code] of [
    ["schema 2", { schemaVersion: 2, settings: {} }, "state_version"],
    ["no schema", { settings: {} }, "state_version"],
    ["a list", [], "state_damaged"],
    [
      "settings that are none",
      { schemaVersion: 1, settings: 7 },
      "state_damaged",
    ],
    [
      "no settings but null",
      { schemaVersion: 1, settings: null },
      "state_damaged",
    ],
  ])
    it(`refuses ${name} and changes nothing`, () => {
      const dataDir = schema1(state);
      const before = contentOf(dataDir);
      assert.throws(
        () => migrate1to2(dataDir),
        (error) => error instanceof LibraryError && error.code === code,
      );
      assert.deepEqual(contentOf(dataDir), before);
    });
});

it("audit_v09_regression: refuses a null root or null settings without rewriting the file", () => {
  for (const text of ["null", '{"schemaVersion":1,"settings":null}']) {
    const dir = folder();
    writeFileSync(join(dir, "state.json"), text);
    assert.throws(() => migrate1to2(dir), LibraryError);
    assert.equal(readFileSync(join(dir, "state.json"), "utf8"), text);
  }
});
