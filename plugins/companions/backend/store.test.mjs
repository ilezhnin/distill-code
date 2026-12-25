// Run: node --test backend/store.test.mjs

import assert from "node:assert/strict";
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
import { after, beforeEach, describe, it } from "node:test";

import { addCompanion } from "../src/identity/identity.mjs";
import { CompanionStore } from "./store.mjs";

const TEMPORARY = mkdtempSync(join(tmpdir(), "companions-store-"));
after(() => rmSync(TEMPORARY, { recursive: true, force: true }));

const ID = "3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11";
const INDEX = {
  companions: addCompanion([], { id: ID }),
  profiles: [{ id: ID, name: "Mira" }],
  chats: [{ chat: "chat-1", companion: ID }],
};
const EXCHANGE = {
  lineage: "chat-1",
  turn: "turn-1",
  ordinal: 1,
  startedAt: 0,
  outcome: "completed",
  messages: [{ id: "m1", author: "operator", revision: 1, text: "Привет" }],
};

let dataDir;
beforeEach(() => {
  dataDir = mkdtempSync(join(TEMPORARY, "data-"));
});

/** Opens a store that has the companion and one turn. */
function filled() {
  const store = CompanionStore.open(dataDir);
  store.saveIndex(INDEX);
  store.saveHistory(ID, store.history(ID).record([EXCHANGE]));
  return store;
}

const plain = (value) => JSON.parse(JSON.stringify(value));

describe("the store", () => {
  it("reads back what it saved", () => {
    const store = filled();
    const again = CompanionStore.open(dataDir);
    assert.deepEqual(again.index, store.index);
    assert.deepEqual(plain(again.history(ID)), plain(store.history(ID)));
  });

  it("starts empty, and only the last folder may be new", () => {
    const store = CompanionStore.open(join(dataDir, "new"));
    assert.deepEqual(store.index.companions, []);
    const deep = join(dataDir, "no", "such");
    assert.throws(() => CompanionStore.open(deep), {
      code: "invalid_data_dir",
    });
    assert.equal(existsSync(join(dataDir, "no")), false);
  });

  it("keeps the old state when a file cannot be written", () => {
    const store = filled();
    const before = store.history(ID);
    const file = join(dataDir, "histories", `${ID}.json`);
    const saved = readFileSync(file, "utf8");
    // A folder in the place of the temporary file.
    mkdirSync(`${file}.tmp`);
    const next = before.record([
      { ...EXCHANGE, turn: "turn-2", ordinal: 2, messages: [] },
    ]);
    assert.throws(() => store.saveHistory(ID, next));
    assert.equal(store.history(ID), before);
    assert.equal(readFileSync(file, "utf8"), saved);
  });

  it("removes what an interrupted write left and keeps the old file", () => {
    const store = filled();
    const left = join(dataDir, "companions.json.tmp");
    writeFileSync(left, '{"version":1,"compan');
    assert.deepEqual(CompanionStore.open(dataDir).index, store.index);
    assert.equal(existsSync(left), false);
  });

  it("refuses a damaged file, says which, and leaves it alone", () => {
    for (const file of ["companions.json", `histories/${ID}.json`]) {
      const path = join(dataDir, file);
      for (const [text, code] of [
        ['{"private":"canary', "store_damaged"],
        ["null", "store_damaged"],
        ["{}", "store_damaged"],
        ['{"version":2}', "newer_version"],
      ]) {
        filled();
        writeFileSync(path, text);
        assert.throws(
          () => CompanionStore.open(dataDir),
          (error) => {
            assert.equal(error.code, code);
            assert.equal(error.details.file, file);
            assert.doesNotMatch(
              JSON.stringify([error.message, error]),
              /canary/,
            );
            return true;
          },
        );
        assert.equal(readFileSync(path, "utf8"), text);
        rmSync(path);
        rmSync(join(dataDir, "companions.json"), { force: true });
      }
    }
  });

  it("refuses a companion whose history is gone", () => {
    filled();
    rmSync(join(dataDir, "histories", `${ID}.json`));
    assert.throws(() => CompanionStore.open(dataDir), {
      code: "store_damaged",
    });
  });

  it("refuses an index that contradicts itself and saves nothing", () => {
    const store = filled();
    const other = "9b1d7c64-2f3a-4c55-8e0b-5a4f2c3d6e22";
    for (const wrong of [
      { profiles: [] },
      { profiles: [...INDEX.profiles, ...INDEX.profiles] },
      { chats: [...INDEX.chats, ...INDEX.chats] },
      { chats: [{ chat: "chat-2", companion: other }] },
      { extra: true },
    ]) {
      assert.throws(() => store.saveIndex(wrong), { code: "store_damaged" });
    }
    assert.deepEqual(CompanionStore.open(dataDir).index, store.index);
  });
});
