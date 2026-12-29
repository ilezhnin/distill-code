// The state of Voice since dataSchema 2: one file, `state.json` in the folder
// the host names.
//
//   { schemaVersion: 2, settings: {},
//     librarySchemaVersion: 1,
//     speakers: [{ id, name, clips: [Clip] }],   a Clip may have a gainDb
//     speakerBindings: { [persona id]: speaker id } }
//
// The file is replaced as a whole: the new text is written beside it, flushed
// and renamed over it, so a crash leaves the old state or the new one. A file
// that cannot be understood is refused and never written over. Members this
// code does not know are kept.

import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { EMOTIONS } from "../emotion/emotion.mjs";

export const STATE_FILE = "state.json";
export const SCHEMA_VERSION = 2;
export const LIBRARY_SCHEMA_VERSION = 1;

const MESSAGES = {
  state_damaged: "The saved state of Voice cannot be read. It was left as is",
  state_version: "The saved state of Voice belongs to another version of it",
  storage_failed: "The data folder of Voice cannot be read or written",
  invalid_speaker: "A speaker needs a name of at most 100 characters",
  unknown_speaker: "There is no such speaker",
  invalid_persona: "This is not the id of a persona",
  invalid_emotion: "A clip cannot have this emotion",
  invalid_transcript: "A clip needs the exact text that is said in it",
  invalid_audio: "The clip is not a sound file that can be used",
  invalid_gain: "The loudness of a clip is a number from -12 to 12 dB",
  duplicate_clip: "This recording is in the library already",
  unknown_clip: "There is no such clip",
};

/**
 * A refusal. The message may be shown and logged: it names no path and quotes
 * nothing that is saved. `reason` says more about an `invalid_audio`.
 */
export class LibraryError extends Error {
  constructor(code, reason) {
    super(reason ? `${MESSAGES[code]}: ${reason}` : MESSAGES[code]);
    this.name = "LibraryError";
    this.code = code;
  }
}

/** Runs a file operation. An error of the system would name the path. */
export function onDisk(operation) {
  try {
    return operation();
  } catch (error) {
    if (typeof error.code !== "string") throw error;
    throw new LibraryError("storage_failed", error.code);
  }
}

export const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
/** A text that comes back from the file as it was, and shows something. */
const isText = (value, limit) =>
  typeof value === "string" &&
  value.length <= limit &&
  value.isWellFormed() &&
  value.trim() !== "";
const isCount = (value) => Number.isSafeInteger(value) && value > 0;

export const isName = (value) => isText(value, 100);
export const isTranscript = (value) => isText(value, 2000);
/** How much louder or quieter than its recording a speaker is heard, in dB. */
export const GAIN_DB = Object.freeze({ min: -12, max: 12 });
export const isGainDb = (value) =>
  Number.isFinite(value) && value >= GAIN_DB.min && value <= GAIN_DB.max;
/** A persona is known by whatever id the app gives it. */
export const isPersonaId = (value) =>
  isText(value, 200) && !/\p{Cc}/u.test(value);

const isClip = (clip) =>
  isObject(clip) &&
  /^[0-9a-f]{64}$/.test(clip.sha256) &&
  EMOTIONS.includes(clip.emotion) &&
  isTranscript(clip.transcript) &&
  // A clip of an older version has none, and is heard as it was recorded.
  (clip.gainDb === undefined || isGainDb(clip.gainDb)) &&
  ["bytes", "sampleRate", "channels", "bitsPerSample", "durationMs"].every(
    (name) => isCount(clip[name]),
  );
const isSpeaker = (speaker) =>
  isObject(speaker) &&
  isText(speaker.id, 100) &&
  isName(speaker.name) &&
  Array.isArray(speaker.clips) &&
  speaker.clips.every(isClip);
const isUnique = (values) => new Set(values).size === values.length;

/** Returns `state` when it is a whole and consistent state of schema 2. */
export function checkState(state) {
  const check = (valid, code = "state_damaged") => {
    if (!valid) throw new LibraryError(code);
  };
  check(isObject(state) && Number.isSafeInteger(state.schemaVersion));
  check(state.schemaVersion === SCHEMA_VERSION, "state_version");
  check(Number.isSafeInteger(state.librarySchemaVersion));
  check(state.librarySchemaVersion === LIBRARY_SCHEMA_VERSION, "state_version");
  const { settings, speakers, speakerBindings } = state;
  check(isObject(settings) && isObject(speakerBindings));
  check(settings.engine !== null);
  check(Array.isArray(speakers) && speakers.every(isSpeaker));
  const ids = speakers.map(({ id }) => id);
  check(isUnique(ids));
  const clips = speakers.flatMap((speaker) => speaker.clips);
  check(isUnique(clips.map(({ sha256 }) => sha256)));
  for (const [persona, speaker] of Object.entries(speakerBindings)) {
    check(isPersonaId(persona) && ids.includes(speaker));
  }
  return state;
}

export const emptyState = () => ({
  schemaVersion: SCHEMA_VERSION,
  settings: {},
  librarySchemaVersion: LIBRARY_SCHEMA_VERSION,
  speakers: [],
  speakerBindings: {},
});

/** The content of the state file, not checked, or undefined without one. */
export function readStateFile(dataDir) {
  const path = join(dataDir, STATE_FILE);
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw new LibraryError("storage_failed", error.code);
  }
  try {
    const root = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!isObject(root)) throw new LibraryError("state_damaged");
    return root;
  } catch {
    throw new LibraryError("state_damaged");
  }
}

/** Puts `data` at `path` as a whole, or leaves what was there. */
export function replaceFile(path, data) {
  const temporary = `${path}.tmp`;
  onDisk(() => {
    try {
      const file = openSync(temporary, "w");
      try {
        writeFileSync(file, data);
        fsyncSync(file);
      } finally {
        closeSync(file);
      }
      renameSync(temporary, path);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  });
}

export function writeState(dataDir, state) {
  const text = `${JSON.stringify(checkState(state), null, 2)}\n`;
  replaceFile(join(dataDir, STATE_FILE), text);
}
