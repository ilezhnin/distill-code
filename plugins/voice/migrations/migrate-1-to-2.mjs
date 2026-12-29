// Takes the data of Voice from schema 1 to schema 2, which adds the speaker
// library. The host calls it on a copy and keeps the original for a rollback.
// Even so the one change is a single replacement of `state.json`: a migration
// that fails leaves the folder as it was.

import {
  emptyState,
  isObject,
  LibraryError,
  readStateFile,
  writeState,
} from "../src/library/state.mjs";

/** Voice 0.1.0 has no settings of its own to save, so a file may be missing. */
export function migrate1to2(dataDir) {
  const saved = readStateFile(dataDir);
  const old = saved === undefined ? { schemaVersion: 1 } : saved;
  if (!isObject(old) || (Object.hasOwn(old, "settings") && !isObject(old.settings))) {
    throw new LibraryError("state_damaged");
  }
  if (old.schemaVersion !== 1) throw new LibraryError("state_version");
  const { schemaVersion, ...added } = emptyState();
  // What schema 1 kept is kept, but it cannot stand for a part of the library.
  const { settings = added.settings, ...rest } = old;
  writeState(dataDir, { ...rest, ...added, settings, schemaVersion });
}
