// The files of the plugin, all inside the folder that the host names:
//
//   companions.json        who the companions are, and which chat has which
//   histories/<id>.json    the ledger and the memories of one companion
//   autonomy/<id>.json     its traits, budget, sleep and initiative, once one of
//                          them is not as it was at the start
//   councils/<id>.json     one council: its room, turns, shares and marks. One
//                          file, so a publication and a revocation are each
//                          saved whole and one of them is first
//
// A file is replaced as a whole: the new text is written beside it, flushed and
// renamed over it. So a crash leaves the old state or the new one. What is in
// memory changes only after the file has, and a file that cannot be read is
// refused and never written over.

import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { readId, readList, readObject, readOneOf } from "../src/refusal.mjs";
import { readBond } from "../src/bond/bond.mjs";
import { createBudget, readBudget } from "../src/budget/budget.mjs";
import { pauseAfterRestart } from "../src/council/control.mjs";
import { readCouncil } from "../src/council/state.mjs";
import { CompanionHistory } from "../src/history/companion-history.mjs";
import { readCompanions } from "../src/identity/identity.mjs";
import {
  createInitiative,
  readInitiative,
} from "../src/initiative/initiative.mjs";
import { createSleep, readSleep } from "../src/sleep/sleep.mjs";
import {
  createTraits,
  readProfile,
  readTraits,
} from "../src/traits/traits.mjs";

/**
 * @typedef {object} Index
 * @property {readonly object[]} companions As in identity.mjs.
 * @property {readonly ({ id: string } & ReturnType<typeof readProfile>)[]} profiles One for each.
 * @property {readonly { chat: string, companion: string }[]} chats
 */

const { dataSchema: VERSION } = JSON.parse(
  readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
);
const INDEX = "companions.json";
const HISTORIES = "histories";
const AUTONOMY = "autonomy";
const COUNCILS = "councils";
const TEMPORARY = ".tmp";
const PACKAGE = fileURLToPath(new URL("..", import.meta.url));

const MESSAGES = {
  invalid_data_dir: "The data folder must be an existing or new absolute path.",
  data_dir_in_package: "The data folder must be outside the plugin's package.",
  store_damaged: "A saved file cannot be read. It was left as it is.",
  newer_version: "A saved file has a newer version than this code knows.",
  store_failed: "The data folder cannot be read or written.",
};

/** A refusal. It names the file and the system's code, never what is saved. */
export class StoreError extends Error {
  constructor(code, details = {}) {
    super(MESSAGES[code]);
    this.name = "StoreError";
    this.code = code;
    this.details = details;
  }
}

const historyFile = (id) => `${HISTORIES}/${id}.json`;
const autonomyFile = (id) => `${AUTONOMY}/${id}.json`;
const councilFile = (id) => `${COUNCILS}/${id}.json`;

const UNTOUCHED = Object.freeze({
  review: null,
  attempts: Object.freeze([]),
  excluded: Object.freeze([]),
  bond: null,
  traits: createTraits(),
  budget: createBudget(),
  sleep: createSleep(),
  initiative: createInitiative(),
});

export class CompanionStore {
  #folder;
  /** @type {Index} */
  #index = Object.freeze({ companions: [], profiles: [], chats: [], pendingDeletes: [] });
  /** @type {Map<string, CompanionHistory>} */
  #histories = new Map();
  /** @type {Map<string, typeof UNTOUCHED>} */
  #autonomy = new Map();
  /** @type {Map<string, ReturnType<typeof readCouncil>>} */
  #councils = new Map();

  /**
   * Opens the folder and reads all of it. An empty one is a new store.
   * @param {string} dataDir
   */
  static open(dataDir) {
    const store = CompanionStore.#load(dataDir);
    store.#cleanTemporary();
    for (const id of store.index.pendingDeletes) {
      try {
        store.deleteCompanion(id);
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
        // The durable tombstone is still listed for operator retry.
      }
    }
    return store;
  }

  static #load(dataDir, from) {
    const store = new CompanionStore();
    store.#folder = prepare(dataDir, from === undefined);
    const saved = store.#read(INDEX);
    if (saved !== undefined) {
      store.#index = check(INDEX, readIndex, saved);
      if (from && saved.version !== from && saved.version !== VERSION)
        throw new StoreError("store_damaged", { file: INDEX });
    }
    for (const { id } of store.#index.companions) {
      const file = historyFile(id);
      const open = (value) => {
        const history = CompanionHistory.open(value);
        if (history.toJSON().companion !== id) throw new TypeError();
        return history;
      };
      const history = check(file, open, store.#read(file));
      store.#histories.set(id, history);
      const own = store.#read(autonomyFile(id));
      if (own !== undefined) {
        const state = check(autonomyFile(id), readAutonomy, own);
        store.#autonomy.set(id, state);
      }
    }
    for (const id of store.#savedCouncils()) {
      const file = councilFile(id);
      const open = (value) => {
        const council = readCouncil(value);
        const isKnown = ({ companion }) => store.#histories.has(companion);
        if (
          council.id !== id ||
          (council.control.status !== "ended" &&
            !council.members.every(isKnown))
        ) {
          throw new TypeError();
        }
        return council;
      };
      // Nothing was running while the plugin was not.
      const room = check(file, open, store.#read(file));
      const council = from ? room : pauseAfterRestart(room);
      store.#councils.set(id, council);
    }
    return store;
  }

  // Validate every input before replacing any file in the host's staging generation.
  static upgrade(dataDir, from = 0) {
    const store = CompanionStore.#load(dataDir, from);
    const folder = join(store.#folder, AUTONOMY);
    const files = existsSync(folder) ? readdirSync(folder) : [];
    const changes = new Map();
    for (const name of files.filter((one) => one.endsWith(".json"))) {
      const file = join(AUTONOMY, name).replaceAll(sep, "/");
      const value = store.#read(file);
      const state = check(file, readAutonomy, value);
      if (!store.history(name.slice(0, -5))) throw new StoreError("store_damaged", { file });
      if (value.version < VERSION) changes.set(file, state);
    }
    if (store.#read(INDEX)?.version < VERSION) changes.set(INDEX, store.index);
    store.#cleanTemporary();
    for (const [file, state] of changes) {
      store.#write(file, { version: VERSION, ...state });
    }
    CompanionStore.#load(dataDir, VERSION);
  }

  #cleanTemporary() {
    for (const part of ["", HISTORIES, AUTONOMY, COUNCILS]) {
      const folder = join(this.#folder, part);
      if (!existsSync(folder)) continue;
      for (const name of readdirSync(folder)) {
        if (name.endsWith(".json" + TEMPORARY)) rmSync(join(folder, name));
      }
    }
  }

  get index() {
    return this.#index;
  }

  /** @param {string} id A companion of the index. */
  history(id) {
    return this.#histories.get(id);
  }

  /** Saves the companions, their names and their chats. */
  saveIndex(changes) {
    const next = readIndex({ version: VERSION, ...this.#index, ...changes });
    // The history comes first: a companion without one would be damage.
    for (const { id } of next.companions) {
      if (!this.#histories.has(id)) {
        this.saveHistory(id, new CompanionHistory(id));
      }
    }
    this.#write(INDEX, { version: VERSION, ...next });
    this.#index = next;
  }

  deleteCompanion(id) {
    const { companions, profiles, chats, pendingDeletes } = this.#index;
    if (!pendingDeletes.includes(id)) {
      if (!this.#histories.has(id)) throw new StoreError("store_damaged");
      this.saveIndex({
        companions: companions.filter((one) => one.id !== id),
        profiles: profiles.filter((one) => one.id !== id),
        chats: chats.filter((one) => one.companion !== id),
        pendingDeletes: [...pendingDeletes, id],
      });
      this.#histories.delete(id);
      this.#autonomy.delete(id);
    }
    for (const file of [historyFile(id), autonomyFile(id)]) {
      try {
        rmSync(join(this.#folder, file));
      } catch (error) {
        if (error.code !== "ENOENT")
          throw new StoreError("store_failed", { file, reason: error.code });
      }
    }
    this.saveIndex({ pendingDeletes: this.#index.pendingDeletes.filter((one) => one !== id) });
  }

  /** Saves the history of one companion, unless it is the one that is saved. */
  saveHistory(id, history) {
    if (this.#histories.get(id) === history) return;
    this.#write(historyFile(id), history);
    this.#histories.set(id, history);
  }

  /** The traits, budget, sleep and initiative of one companion. */
  autonomy(id) {
    return this.#autonomy.get(id) ?? UNTOUCHED;
  }

  /** Saves the parts that are named. */
  saveAutonomy(id, changes) {
    const known = this.autonomy(id);
    if (Object.keys(changes).every((part) => changes[part] === known[part])) {
      return;
    }
    const value = { version: VERSION, ...known, ...changes };
    const next = readAutonomy(value);
    this.#write(autonomyFile(id), value);
    this.#autonomy.set(id, next);
  }

  /** Every council, oldest first. */
  get councils() {
    return [...this.#councils.values()].sort(
      (one, other) => one.createdAt - other.createdAt,
    );
  }

  council(id) {
    return this.#councils.get(id);
  }

  /** Saves one council, unless it is the one that is saved. */
  saveCouncil(council) {
    if (this.#councils.get(council.id) === council) return;
    this.#write(councilFile(council.id), council);
    this.#councils.set(council.id, council);
  }

  #savedCouncils() {
    const folder = join(this.#folder, COUNCILS);
    if (!existsSync(folder)) return [];
    return readdirSync(folder)
      .filter((name) => name.endsWith(".json"))
      .map((name) => name.slice(0, -".json".length));
  }

  #read(file) {
    let text;
    try {
      text = readFileSync(join(this.#folder, file), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return undefined;
      throw new StoreError("store_failed", { file, reason: error.code });
    }
    return check(file, () => JSON.parse(text));
  }

  #write(file, value) {
    // Older packs use the same readers, but must write only their own fields.
    if (VERSION < 4) {
      if (file === INDEX) delete value.pendingDeletes;
      if (file.startsWith(AUTONOMY + "/")) {
        delete value.review;
        delete value.attempts;
        delete value.excluded;
      }
    }
    if (VERSION < 3 && file === INDEX) {
      value.profiles = value.profiles.map(
        ({
          timeAware,
          returnAfterMinutes,
          starters,
          returners,
          prompt,
          goals,
          ...profile
        }) => (VERSION === 1 ? profile : { ...profile, prompt, goals }),
      );
    }
    if (VERSION < 3 && file.startsWith(AUTONOMY + "/")) {
      delete value.bond;
      if (VERSION === 1) {
        const { deliver, ...legacy } = value.initiative;
        value.initiative = legacy;
      }
    }
    const path = join(this.#folder, file);
    const temporary = path + TEMPORARY;
    try {
      // The first state of autonomy and the first council make their folders.
      if (file !== INDEX) makeFolder(dirname(path));
      const handle = openSync(temporary, "wx");
      try {
        writeFileSync(handle, `${JSON.stringify(value)}\n`);
        fsyncSync(handle);
      } finally {
        closeSync(handle);
      }
      replace(temporary, path);
    } catch (error) {
      if (error.code !== "EEXIST") rmSync(temporary, { force: true });
      throw new StoreError("store_failed", { file, reason: error.code });
    }
  }
}

/** Its parent has to exist. */
function makeFolder(path) {
  try {
    mkdirSync(path);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}

/** Check the nearest existing parent before creating the last component. */
function prepare(dataDir, create) {
  if (typeof dataDir !== "string" || !isAbsolute(dataDir))
    throw new StoreError("invalid_data_dir");
  const root = realpathSync.native(PACKAGE);
  function outside(path) {
    const rel = relative(root, path);
    if (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel))
      throw new StoreError("data_dir_in_package");
  }
  try {
    outside(dataDir);
    const parent = realpathSync.native(dirname(dataDir));
    outside(join(parent, basename(dataDir)));
    if (!existsSync(dataDir)) {
      if (!create) return join(parent, basename(dataDir));
      makeFolder(dataDir);
    }
    const folder = realpathSync.native(dataDir);
    outside(folder);
    for (const name of [INDEX, HISTORIES, AUTONOMY, COUNCILS]) {
      const path = join(folder, name);
      if (!existsSync(path)) continue;
      if (lstatSync(path).isSymbolicLink()) throw new StoreError("invalid_data_dir");
      if (name !== INDEX && readdirSync(path, { withFileTypes: true }).some((file) =>
        file.isSymbolicLink() && file.name.endsWith(".json")))
        throw new StoreError("invalid_data_dir");
    }
    if (create) makeFolder(join(folder, HISTORIES));
    return folder;
  } catch (error) {
    if (error instanceof StoreError) throw error;
    throw new StoreError("invalid_data_dir", { reason: error.code });
  }
}

/** On Windows a scanner can hold a new file for a moment. */
function replace(from, to) {
  for (let wait = 10; ; wait *= 2) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (!["EPERM", "EACCES", "EBUSY"].includes(error.code) || wait > 200) {
        throw error;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
}

/** Runs a reader. Its own error could quote the file, so it goes no further. */
function check(file, read, saved) {
  const schema =
    file === INDEX || file.startsWith(AUTONOMY + "/") ? VERSION : 1;
  if (Number.isSafeInteger(saved?.version) && saved.version > schema) {
    throw new StoreError("newer_version", { file });
  }
  try {
    return read(saved);
  } catch {
    throw new StoreError("store_damaged", { file });
  }
}

const supported = (version) =>
  Number.isInteger(version) && version >= 1 && version <= VERSION;

/** @returns {typeof UNTOUCHED} */
function readAutonomy(value) {
  const {
    version,
    traits,
    budget,
    sleep,
    initiative,
    bond = null,
    review = null,
    attempts = version < 4 ? [] : undefined,
    excluded = version < 4 ? [] : undefined,
    ...unknown
  } = value;
  if (!supported(version) || Object.keys(unknown).length > 0 ||
      (VERSION === 4 && version < 4 &&
        ["attempts", "excluded", "review"].some((key) => Object.hasOwn(value, key)))) {
    throw new TypeError();
  }
  return Object.freeze({
    review: readReview(review, sleep),
    attempts: readTracking(attempts, "attempts", ["attempt", "kind", "chat", "state"]),
    excluded: readTracking(excluded, "excluded", ["lineage", "turn", "chat", "kind"]),
    bond: readBond(bond),
    traits: readTraits(traits),
    budget: readBudget(budget),
    sleep: readSleep(sleep),
    initiative: readInitiative(initiative),
  });
}

/** @returns {Index} */
function readIndex(value) {
  const { version, companions, profiles, chats, pendingDeletes = version < 4 ? [] : undefined, ...unknown } = value;
  const damaged = () => new StoreError("store_damaged", { file: INDEX });
  if (!supported(version) || Object.keys(unknown).length > 0 ||
      (VERSION === 4 && version < 4 && Object.hasOwn(value, "pendingDeletes"))) throw damaged();
  const list = readCompanions(companions);
  const ids = new Set(list.map(({ id }) => id));
  const deleted = readList(pendingDeletes, "pendingDeletes", (id) => {
    readCompanions([{ id, persona: null, disclosures: [] }]);
    if (ids.has(id)) throw damaged();
    return id;
  });
  if (new Set(deleted).size !== deleted.length) throw damaged();
  const named = profiles.map(({ id, ...profile }) => {
    if (!ids.has(id)) throw damaged();
    return Object.freeze({ id, ...readProfile(profile) });
  });
  const bound = chats.map((one) => {
    const { chat, companion } = readObject(one, "chat", ["chat", "companion"]);
    readLabel(chat);
    if (!ids.has(companion)) throw damaged();
    return Object.freeze({ chat, companion });
  });
  if (
    named.length !== ids.size ||
    new Set(named.map(({ id }) => id)).size !== ids.size ||
    new Set(bound.map(({ chat }) => chat)).size !== bound.length
  ) {
    throw damaged();
  }
  return Object.freeze({
    pendingDeletes: deleted,
    companions: list,
    profiles: Object.freeze(named),
    chats: Object.freeze(bound),
  });
}

// Host identifiers and account labels may contain spaces or non-ASCII text.
function readLabel(value) {
  if (typeof value !== "string" || !value || !value.isWellFormed() ||
      value !== value.trim() || /\p{Cc}/u.test(value)) throw new TypeError();
}

function readTracking(values, name, fields) {
  const keys = new Set();
  return readList(values, name, (value) => {
    const row = readObject(value, name, fields);
    for (const field of fields) readLabel(row[field]);
    readOneOf(row.kind, "kind", ["sleep", "initiative", "council"]);
    if (name === "attempts") {
      readId(row.attempt, "attempt");
      readOneOf(row.state, "state", ["pending", "unresolved"]);
    }
    const key = row.attempt ?? JSON.stringify([row.lineage, row.turn]);
    if (keys.has(key)) throw new TypeError();
    keys.add(key);
    return Object.freeze({ ...row });
  });
}

function readReview(value, sleep) {
  if (value === null) return null;
  const fields = ["run", "provider", "account", "allowedProvider", "allowedAccount", "chat"];
  readObject(value, "review", fields);
  for (const field of fields) readLabel(value[field]);
  if (sleep.run?.id !== value.run) throw new TypeError();
  return Object.freeze({ ...value });
}
