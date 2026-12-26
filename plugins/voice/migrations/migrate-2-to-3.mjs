// Takes the data of Voice from schema 2 to schema 3, which knows neither cloned
// voices nor dictation. The state and the speaker library stay as they are. Only
// the choices the operator made in the app lose what is no setting any more.
//
// The app keeps those choices in a file of its own in the data folder. It calls
// the migration on a copy, before it reads the choices for the new version, and
// checks none of them against the new form. A retired one that is left there
// would be shown, and would keep Voice from starting.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  isObject,
  LibraryError,
  onDisk,
  replaceFile,
} from "../src/library/state.mjs";

export const SETTINGS_FILE = "flock-settings.json";

/** Settings of 0.2.0 and 0.3.0 that are gone. */
const RETIRED_KEYS = ["device", "dictation", "recognizer"];
/** Voice types that are gone. Without a choice the default one speaks. */
const RETIRED_ENGINES = ["voxcpm2", "chatterbox"];

const isRetired = ([key, value]) =>
  RETIRED_KEYS.includes(key) ||
  (key === "engine" && RETIRED_ENGINES.includes(value));

function readChoices(path) {
  const bytes = onDisk(() => readFileSync(path));
  let choices;
  try {
    choices = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
  } catch {
    throw new LibraryError("state_damaged");
  }
  if (!isObject(choices)) throw new LibraryError("state_damaged");
  return choices;
}

/** Who has chosen nothing has no file, and none is made. */
export function migrate2to3(dataDir) {
  const path = join(dataDir, SETTINGS_FILE);
  if (!existsSync(path)) return;
  const choices = Object.entries(readChoices(path));
  const kept = choices.filter((choice) => !isRetired(choice));
  if (kept.length === choices.length) return;
  replaceFile(path, JSON.stringify(Object.fromEntries(kept), null, 2));
}
