// Run: node --test backend/store.test.mjs

import assert from "node:assert/strict";
import {
  existsSync,
  symlinkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";

import { setLimits } from "../src/budget/budget.mjs";
import { addCompanion } from "../src/identity/identity.mjs";
import { setTrait } from "../src/traits/traits.mjs";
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
        ['{"version":5}', "newer_version"],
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

  it("keeps the state of autonomy in a file of its own, once there is one", () => {
    const store = filled();
    const file = join(dataDir, "autonomy", `${ID}.json`);
    assert.equal(store.autonomy(ID).initiative.enabled, false);
    store.saveAutonomy(ID, { budget: store.autonomy(ID).budget });
    assert.equal(existsSync(join(dataDir, "autonomy")), false);
    const { traits, budget } = store.autonomy(ID);
    store.saveAutonomy(ID, {
      traits: setTrait(traits, { trait: "warmth", score: 40 }),
    });
    store.saveAutonomy(ID, { budget: setLimits(budget, { tokens: 5 }) });
    writeFileSync(`${file}.tmp`, "{");
    const again = CompanionStore.open(dataDir);
    assert.deepEqual(again.autonomy(ID), store.autonomy(ID));
    assert.equal(again.autonomy(ID).budget.limits.tokens, 5);
    assert.equal(existsSync(`${file}.tmp`), false);
    for (const [text, code] of [
      ['{"version":1}', "store_damaged"],
      ['{"version":5}', "newer_version"],
    ]) {
      writeFileSync(file, text);
      assert.throws(() => CompanionStore.open(dataDir), { code });
      assert.equal(readFileSync(file, "utf8"), text);
    }
  });

  it("opens an index whose profiles have only a name", () => {
    filled();
    const path = join(dataDir, "companions.json");
    const saved = JSON.parse(readFileSync(path, "utf8"));
    saved.profiles = [{ id: ID, name: "Mira" }];
    writeFileSync(path, JSON.stringify(saved));
    assert.deepEqual(CompanionStore.open(dataDir).index.profiles, [
      {
        id: ID,
        name: "Mira",
        role: "",
        style: "",
        prompt: "",
        timeAware: false,
        returnAfterMinutes: 360,
        starters: [],
        returners: [],
        goals: [],
        boundaries: [],
      },
    ]);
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

// Frozen, invented files. No production serializer participates in these snapshots.
const historical = {
  1: ['{"version":1,"companions":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","persona":null,"disclosures":[{"provider":"provider-a","account":"account-1"}]}],"profiles":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","name":"North","role":"","style":"","boundaries":[]}],"chats":[{"chat":"chat-1","companion":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11"}]}',
    '{"version":1,"traits":{"version":1,"set":{"warmth":{"score":53,"pinned":true}},"drift":[]},"budget":{"version":1,"limits":{"turns":10,"tokens":null,"costMicroUsd":235},"quietHours":null,"entries":[]},"sleep":{"version":1,"run":null,"reports":[]},"initiative":{"version":1,"enabled":false,"everyMinutes":240,"enabledAt":null,"stoppedAt":null,"lastAt":null}}'],
  2: ['{"version":2,"companions":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","persona":null,"disclosures":[{"provider":"provider-a","account":"account-1"}]}],"profiles":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","name":"North","role":"","style":"","boundaries":[],"prompt":"Keep this.","goals":["Grow"]}],"chats":[{"chat":"chat-1","companion":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11"}]}',
    '{"version":2,"traits":{"version":1,"set":{"warmth":{"score":53,"pinned":true}},"drift":[]},"budget":{"version":1,"limits":{"turns":10,"tokens":null,"costMicroUsd":235},"quietHours":null,"entries":[]},"sleep":{"version":1,"run":{"id":"checkpoint","startedAt":12,"skipped":{"secret":0,"tooLong":0,"later":0},"attempt":null,"batches":[{"basis":[{"session":"chat-1","turn":"old/q","start":0,"end":4}],"result":null}]},"reports":[]},"initiative":{"version":1,"enabled":false,"everyMinutes":240,"enabledAt":null,"stoppedAt":null,"lastAt":null,"deliver":"notice"}}'],
  3: ['{"version":3,"companions":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","persona":null,"disclosures":[{"provider":"provider-a","account":"account-1"}]}],"profiles":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","name":"North","role":"","style":"","boundaries":[],"prompt":"Keep this.","goals":["Grow"],"timeAware":true,"returnAfterMinutes":360,"starters":["Hello"],"returners":[]}],"chats":[{"chat":"chat-1","companion":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11"}]}',
    '{"version":3,"traits":{"version":1,"set":{"warmth":{"score":53,"pinned":true}},"drift":[]},"budget":{"version":1,"limits":{"turns":10,"tokens":null,"costMicroUsd":235},"quietHours":null,"entries":[]},"sleep":{"version":1,"run":null,"reports":[]},"initiative":{"version":1,"enabled":false,"everyMinutes":240,"enabledAt":null,"stoppedAt":null,"lastAt":null,"deliver":"notice"},"bond":{"enabled":true,"since":1,"baseScore":0,"baseXp":54,"stages":[{"min":0,"name":"New"}],"milestones":[],"dailyXp":10,"graceDays":7,"decayPerDay":1,"evaluations":[]}}'],
};
function installSnapshot(version) {
  const id = '3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11';
  const [index, state] = historical[version];
  mkdirSync(join(dataDir, "histories"), { recursive: true });
  mkdirSync(join(dataDir, "autonomy"));
  writeFileSync(join(dataDir, "companions.json"), index);
  writeFileSync(join(dataDir, "autonomy", id + ".json"), state);
  writeFileSync(join(dataDir, "histories", id + ".json"), '{"version":1,"companion":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","ledger":{"version":1,"exchanges":[{"lineage":"chat-1","turn":"old","ordinal":1,"startedAt":10,"outcome":"completed","messages":[{"id":"q","author":"operator","revision":2,"text":"Test"}]}]},"memories":{"version":1,"memories":[],"revoked":[]}}');
  return id;
}

it("audit_c32_regression", () => {
  for (const version of [1, 2, 3]) {
    dataDir = mkdtempSync(join(TEMPORARY, "legacy-"));
    installSnapshot(version);
    const store = CompanionStore.open(dataDir);
    assert.equal(store.history(ID).toJSON().ledger.exchanges[0].messages[0].revision, 2);
    assert.equal(store.index.companions[0].disclosures[0].account, "account-1");
    assert.equal(store.index.profiles[0].prompt, version === 1 ? "" : "Keep this.");
    assert.equal(store.autonomy(ID).initiative.deliver, version === 1 ? "chat" : "notice");
    if (version === 3) assert.equal(store.autonomy(ID).bond.baseXp, 54);
  }
});

it("audit_c32_control", () => {
  installSnapshot(2);
  writeFileSync(join(dataDir, "companions.json"), historical[2][0].replace('"North"', "null"));
  assert.throws(() => CompanionStore.upgrade(dataDir), { code: "store_damaged" });
});

it("audit_c13_regression", () => {
  installSnapshot(2);
  const index = join(dataDir, "companions.json");
  const history = join(dataDir, "histories", ID + ".json");
  const original = readFileSync(history, "utf8");
  for (const damaged of ["null", "{", original.replace(ID, "other")]) {
    writeFileSync(history, damaged);
    assert.throws(() => CompanionStore.upgrade(dataDir), { code: "store_damaged" });
    assert.equal(readFileSync(index, "utf8"), historical[2][0]);
  }
  writeFileSync(history, original);
  mkdirSync(join(dataDir, "councils"));
  writeFileSync(join(dataDir, "councils", "room.json"), "null");
  assert.throws(() => CompanionStore.upgrade(dataDir), { code: "store_damaged" });
  assert.equal(readFileSync(index, "utf8"), historical[2][0]);
});

it("audit_c13_control", () => {
  installSnapshot(3);
  CompanionStore.upgrade(dataDir);
  const store = CompanionStore.open(dataDir);
  assert.deepEqual(store.autonomy(ID).attempts, []);
  assert.deepEqual(store.index.pendingDeletes, []);
  assert.equal(store.autonomy(ID).bond.baseXp, 54);
});

it("audit_c11_regression", () => {
  const store = filled();
  const path = join(dataDir, "autonomy", ID + ".json");
  mkdirSync(path, { recursive: true });
  assert.throws(() => store.deleteCompanion(ID), { code: "store_failed" });
  assert.deepEqual(CompanionStore.open(dataDir).index.pendingDeletes, [ID]);
  assert.equal(store.history(ID), undefined);
  assert.throws(() => store.saveIndex(INDEX));
  rmSync(path, { recursive: true });
  assert.deepEqual(CompanionStore.open(dataDir).index.pendingDeletes, []);
});

it("audit_c11_control", () => {
  const store = filled();
  mkdirSync(join(dataDir, "companions.json.tmp"));
  assert.throws(() => store.deleteCompanion(ID));
  assert.ok(store.history(ID));
  assert.equal(store.index.chats.length, 1);
});

it("audit_c29_regression", () => {
  const alias = join(dataDir, "alias");
  symlinkSync(join(import.meta.dirname, ".."), alias, "junction");
  const target = join(alias, "absent-" + Date.now());
  try {
    assert.throws(() => CompanionStore.open(target), { code: "data_dir_in_package" });
    assert.equal(existsSync(target), false);
  } finally {
    if (existsSync(target)) rmSync(target, { recursive: true });
  }
});

it("audit_c29_control", () => {
  const sibling = join(dataDir, "companions-other");
  assert.deepEqual(CompanionStore.open(sibling).index.chats, []);
});
