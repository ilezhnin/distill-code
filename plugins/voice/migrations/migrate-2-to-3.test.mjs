// Run: node --test migrate-2-to-3.test.mjs

import assert from "node:assert/strict";
import {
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
import { migrate2to3, SETTINGS_FILE } from "./migrate-2-to-3.mjs";

const temp = mkdtempSync(join(tmpdir(), "voice-migrate-3-"));
after(() => rmSync(temp, { recursive: true }));

/** Data of schema 2 where the app has saved this text as the choices. */
function schema2(text) {
  const dataDir = mkdtempSync(join(temp, "data-"));
  if (text !== undefined) writeFileSync(join(dataDir, SETTINGS_FILE), text);
  return dataDir;
}
const textOf = (dataDir) => readFileSync(join(dataDir, SETTINGS_FILE), "utf8");
const migrated = (choices) => {
  const dataDir = schema2(JSON.stringify(choices));
  migrate2to3(dataDir);
  assert.deepEqual(readdirSync(dataDir), [SETTINGS_FILE]);
  return JSON.parse(textOf(dataDir));
};

describe("the migration from schema 2 to 3", () => {
  it("removes a voice type that is gone, so that the default one speaks", () => {
    for (const engine of ["voxcpm2", "chatterbox"])
      assert.deepEqual(migrated({ engine }), {});
  });

  it("removes the settings that are gone, whatever they say", () => {
    for (const choices of [
      { device: "cuda", dictation: true, recognizer: "whisper" },
      { device: "cpu", dictation: false, recognizer: "gigaam" },
    ])
      assert.deepEqual(migrated(choices), {});
  });

  it("keeps every other choice", () => {
    const kept = {
      sileroVoice: "xenia",
      voice: "sergei",
      speed: 1.3,
      speakMode: "answer",
    };
    const retired = { engine: "voxcpm2", device: "cpu", dictation: true };
    assert.deepEqual(migrated({ ...retired, ...kept }), kept);
    for (const engine of ["silero", "nano"])
      assert.deepEqual(migrated({ engine, dictation: true, ...kept }), {
        engine,
        ...kept,
      });
  });

  it("writes nothing when there is nothing to remove", () => {
    const text = '{"engine":"nano",  "voice":"olga"}';
    const dataDir = schema2(text);
    migrate2to3(dataDir);
    assert.equal(textOf(dataDir), text);
    const empty = schema2();
    migrate2to3(empty);
    assert.deepEqual(readdirSync(empty), []);
  });

  it("leaves the speaker library as it is", () => {
    const dataDir = schema2('{"engine":"voxcpm2"}');
    SpeakerLibrary.open(dataDir).addSpeaker("A");
    const before = readFileSync(join(dataDir, "state.json"));
    migrate2to3(dataDir);
    assert.deepEqual(readFileSync(join(dataDir, "state.json")), before);
    assert.equal(SpeakerLibrary.open(dataDir).speakers.length, 1);
  });

  it("refuses what is no set of choices, and changes nothing", () => {
    for (const text of ["", "{", "[]", "null", '"voxcpm2"']) {
      const dataDir = schema2(text);
      assert.throws(
        () => migrate2to3(dataDir),
        (error) =>
          error instanceof LibraryError && error.code === "state_damaged",
        text,
      );
      assert.equal(textOf(dataDir), text);
    }
  });

  it("leaves the choices as they were when they cannot be written", () => {
    const text = '{"engine":"voxcpm2"}';
    const dataDir = schema2(text);
    // Nothing can be written beside the file while a folder has that name.
    mkdirSync(join(dataDir, `${SETTINGS_FILE}.tmp`));
    assert.throws(() => migrate2to3(dataDir), { code: "storage_failed" });
    assert.equal(textOf(dataDir), text);
  });
});
