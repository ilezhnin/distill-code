// The files of the plugin, all inside the folder that the host names:
//
//   companions.json        who the companions are, and which chat has which
//   histories/<id>.json    the ledger and the memories of one companion
//
// A file is replaced as a whole: the new text is written beside it, flushed and
// renamed over it. So a crash leaves the old state or the new one. What is in
// memory changes only after the file has, and a file that cannot be read is
// refused and never written over.

import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { CompanionHistory } from "../src/history/companion-history.mjs";
import { readCompanions } from "../src/identity/identity.mjs";

/**
 * @typedef {object} Index
 * @property {readonly object[]} companions As in identity.mjs.
 * @property {readonly { id: string, name: string }[]} profiles One for each.
 * @property {readonly { chat: string, companion: string }[]} chats
 */

const VERSION = 1;
const INDEX = "companions.json";
const HISTORIES = "histories";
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

export class CompanionStore {
  #folder;
  /** @type {Index} */
  #index = Object.freeze({ companions: [], profiles: [], chats: [] });
  /** @type {Map<string, CompanionHistory>} */
  #histories = new Map();

  /**
   * Opens the folder and reads all of it. An empty one is a new store.
   * @param {string} dataDir
   */
  static open(dataDir) {
    const store = new CompanionStore();
    store.#folder = prepare(dataDir);
    const saved = store.#read(INDEX);
    if (saved !== undefined) store.#index = check(INDEX, readIndex, saved);
    for (const { id } of store.#index.companions) {
      const file = historyFile(id);
      const open = (value) => {
        const history = CompanionHistory.open(value);
        if (history.toJSON().companion !== id) throw new TypeError();
        return history;
      };
      const history = check(file, open, store.#read(file));
      store.#histories.set(id, history);
    }
    return store;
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

  /** Saves the history of one companion, unless it is the one that is saved. */
  saveHistory(id, history) {
    if (this.#histories.get(id) === history) return;
    this.#write(historyFile(id), history);
    this.#histories.set(id, history);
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
    const path = join(this.#folder, file);
    const temporary = path + TEMPORARY;
    try {
      const handle = openSync(temporary, "w");
      try {
        writeFileSync(handle, `${JSON.stringify(value)}\n`);
        fsyncSync(handle);
      } finally {
        closeSync(handle);
      }
      replace(temporary, path);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw new StoreError("store_failed", { file, reason: error.code });
    }
  }
}

/** Checks the folder and removes what an interrupted write left in it. */
function prepare(dataDir) {
  if (typeof dataDir !== "string" || !isAbsolute(dataDir)) {
    throw new StoreError("invalid_data_dir");
  }
  try {
    // Only the last folder may be new, so a wrong path is not made real.
    try {
      mkdirSync(dataDir);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const folder = realpathSync.native(dataDir);
    const inside = relative(realpathSync.native(PACKAGE), folder);
    if (!inside.startsWith("..") && !isAbsolute(inside)) {
      throw new StoreError("data_dir_in_package");
    }
    mkdirSync(join(folder, HISTORIES), { recursive: true });
    for (const part of [folder, join(folder, HISTORIES)]) {
      for (const name of readdirSync(part)) {
        if (name.endsWith(`.json${TEMPORARY}`)) rmSync(join(part, name));
      }
    }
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
  if (Number.isSafeInteger(saved?.version) && saved.version > VERSION) {
    throw new StoreError("newer_version", { file });
  }
  try {
    return read(saved);
  } catch {
    throw new StoreError("store_damaged", { file });
  }
}

/** @returns {Index} */
function readIndex(value) {
  const { version, companions, profiles, chats, ...unknown } = value;
  const damaged = () => new StoreError("store_damaged", { file: INDEX });
  if (version !== VERSION || Object.keys(unknown).length > 0) throw damaged();
  const list = readCompanions(companions);
  const ids = new Set(list.map(({ id }) => id));
  const named = profiles.map(({ id, name }) => {
    if (!ids.has(id) || typeof name !== "string") throw damaged();
    return Object.freeze({ id, name });
  });
  const bound = chats.map(({ chat, companion }) => {
    if (typeof chat !== "string" || !ids.has(companion)) throw damaged();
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
    companions: list,
    profiles: Object.freeze(named),
    chats: Object.freeze(bound),
  });
}
