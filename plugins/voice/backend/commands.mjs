// What the operator can do with the speaker library, and the choice of the
// recording a segment is spoken with. Every command comes from the operator,
// because only the app's own controls can invoke one.
//
// A command is `run({ speakers, chat }, args)`. It has saved before it answers,
// and one that is refused has saved nothing. No message names a path or quotes
// what is said in a recording.
//
// Most commands need no chat. The two that mean "this chat" refuse without one.
//
// A speaker is bound to a chat, to a persona or to everything else:
//
//   chat:<id>   persona:<id>   default
//
// Provisional: the feed does not say yet which persona a chat has, so only the
// chat and the default decide who speaks.

import { closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { isAbsolute } from "node:path";

import { GAIN_DB, isGainDb } from "./library.mjs";
import { VoiceError } from "./errors.mjs";

const DEFAULT = "default";
const NEUTRAL = "neutral";
/** 30 seconds of stereo at 48 kHz take less than 6 MB. */
const MAX_CLIP_BYTES = 16 * 1024 * 1024;
/** The host stops a backend that sends a line of 256 KiB. */
const MAX_ANSWER_BYTES = 240 * 1024;

const invalid = (message) => new VoiceError("invalid_params", message);

/**
 * An unknown argument is refused: a misspelt one would be ignored in silence.
 * An optional one that is empty is a form field nobody filled in. A form sends
 * every value as a text, and only one of `numbers` may be a number as well.
 */
function readArgs(args, required, optional = [], numbers = []) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    throw invalid("args must be an object");
  }
  for (const [name, value] of Object.entries(args)) {
    if (!required.includes(name) && !optional.includes(name)) {
      throw invalid("args hold an unknown name");
    }
    const isNumber = numbers.includes(name) && typeof value === "number";
    if (typeof value !== "string" && !isNumber) {
      throw invalid(`${name} must be a text`);
    }
  }
  for (const name of required) {
    if (!Object.hasOwn(args, name)) throw invalid(`${name} is missing`);
  }
  return Object.fromEntries(
    Object.entries(args).filter(
      ([name, value]) => value !== "" || required.includes(name),
    ),
  );
}

/** Without it a speaker would be saved for a chat named "undefined". */
function needChat(chat) {
  if (chat === undefined) {
    const text = "Open a chat and turn on Voice there first";
    throw new VoiceError("chat_needed", text);
  }
}

/** The speaker of a chat, or else the default one, or null. */
const speakerFor = (speakers, chat) =>
  speakers.speakerOf(`chat:${chat}`) ?? speakers.speakerOf(DEFAULT);

function findSpeaker(speakers, id) {
  const speaker = speakers.speakers.find((entry) => entry.id === id);
  if (!speaker) {
    throw new VoiceError("unknown_speaker", "There is no such speaker");
  }
  return speaker;
}

const SILENT = {
  "absent-neutral": "The speaker has no recording for this emotion",
  "corrupt-neutral": "The recordings of the speaker are damaged",
};

/**
 * What a segment of `chat` is spoken with. Throws when it has to stay silent:
 * another emotion or another speaker is never used instead.
 *
 * @param {typeof import("../src/emotion/emotion.mjs").resolveClip} resolveClip
 */
export function resolveSpeech(resolveClip, speakers, chat, emotion) {
  const speaker = speakerFor(speakers, chat);
  if (!speaker) {
    const text = "No speaker is chosen for this chat";
    throw new VoiceError("no_speaker", text);
  }
  const { clip, error, cause, requested, unknownLabel } = eligibleClip(resolveClip, speakers, speaker, emotion);
  if (error) throw new VoiceError(error, SILENT[error]);
  const { sha256, transcript } = clip;
  return {
    cause,
    unknownLabel,
    request: {
      speakerClip: {
        path: speakers.pathOf(sha256),
        sha256,
        emotion: clip.emotion,
        // A clip that was given none is heard as it was recorded.
        gainDb: clip.gainDb ?? 0,
      },
      refTranscript: transcript,
      // An unknown label counts as neutral, and `clip` was chosen so.
      emotion: unknownLabel ? clip.emotion : requested,
    },
  };
}

// Ranking remains independent. A usable neutral is a condition of casting.
function eligibleClip(resolveClip, speakers, speaker, emotion) {
  const neutral = resolveClip({
    speaker, emotion: NEUTRAL, isIntact: (clip) => speakers.isIntact(clip),
  });
  if (emotion === NEUTRAL) return neutral;
  if (neutral.error) return {
    ...neutral, requested: emotion,
    cause: speaker.clips.some((clip) => clip.emotion === emotion) ? null : "absent-emotion",
  };
  return resolveClip({
    speaker, emotion,
    isIntact: (clip) => clip.emotion === NEUTRAL
      ? clip === neutral.clip
      : speakers.isIntact(clip),
  });
}

const UNREADY = {
  none: "No speaker is chosen. Use Add speaker, Add recording with a neutral one, then Choose who speaks.",
  "absent-neutral":
    "The speaker of the chats without their own has no neutral recording. Give it one with Add recording.",
  "corrupt-neutral":
    "The neutral recording of the speaker of the chats without their own is damaged. Add it again.",
  nobody:
    "No speaker that is chosen has a neutral recording that can be used. Give one of them such a recording.",
};

/**
 * Throws when a voice from the library could speak in no chat, before the
 * operator chooses it: nobody is chosen to speak, or whoever is has no neutral
 * recording that is intact. The speaker of the chats without their own decides.
 * Only without one any other speaker that is chosen is enough.
 *
 * @param {typeof import("../src/emotion/emotion.mjs").resolveClip} resolveClip
 */
export function checkSpeakers(resolveClip, speakers) {
  const bindings = speakers.bindings;
  const faultOf = (key) =>
    eligibleClip(resolveClip, speakers, speakers.speakerOf(key), NEUTRAL).error;
  if (Object.hasOwn(bindings, DEFAULT)) {
    const fault = faultOf(DEFAULT);
    if (fault) throw new VoiceError(fault, UNREADY[fault]);
    return;
  }
  const checked = new Set();
  let code = "corrupt-neutral";
  for (const [key, id] of Object.entries(bindings)) {
    if (!/^chat:.+/s.test(key) || checked.has(id)) continue;
    checked.add(id);
    const fault = faultOf(key);
    if (!fault) return;
    if (fault === "absent-neutral") code = fault;
  }
  if (!checked.size) throw new VoiceError("no_speaker", UNREADY.none);
  throw new VoiceError(code, UNREADY.nobody);
}

/** What is known about a recording, without what is said in it. */
const describe = ({ transcript: _, ...clip }) => clip;

function list({ speakers }, args) {
  const { speaker: id, afterClip } = readArgs(args, [], ["speaker", "afterClip"]);
  if (id !== undefined) {
    const { clips, ...speaker } = findSpeaker(speakers, id);
    const start = afterClip === undefined ? 0 :
      clips.findIndex(({ sha256 }) => sha256 === afterClip) + 1;
    if (afterClip && !start) throw invalid("Unknown recording cursor for this speaker");
    const page = { speaker: { ...speaker, clips: [] }, more: false, next: null };
    // Reserve the longest cursor before adding whole records, in import order.
    let bytes = Buffer.byteLength(JSON.stringify({ ...page, next: "0".repeat(64) }));
    for (let i = start; i < clips.length; i++) {
      bytes += Buffer.byteLength(JSON.stringify(clips[i])) + (i > start ? 1 : 0);
      if (bytes > MAX_ANSWER_BYTES) {
        if (i === start) throw new VoiceError("too_large", "One recording exceeds the reply limit");
        page.more = true;
        page.next = clips[i - 1].sha256;
        break;
      }
      page.speaker.clips.push(clips[i]);
    }
    return page;
  }
  if (afterClip) throw invalid("Choose a speaker for this recording cursor");
  return {
    speakers: speakers.speakers.map(({ clips, ...speaker }) => ({
      ...speaker,
      clips: clips.map(describe),
    })),
    bindings: speakers.bindings,
  };
}

function add({ speakers }, args) {
  const { name } = readArgs(args, ["name"]);
  return { speaker: speakers.addSpeaker(name) };
}

/** `to` is `chat`, `default` or `persona:<id>`. No speaker ends the binding. */
function bind({ speakers, chat }, args) {
  const { speaker, to = "chat" } = readArgs(args, [], ["speaker", "to"]);
  if (to !== "chat" && to !== DEFAULT && !/^persona:./s.test(to)) {
    throw invalid("to must be chat, default or persona:<id>");
  }
  if (to === "chat") needChat(chat);
  const key = to === "chat" ? `chat:${chat}` : to;
  if (speaker === undefined) speakers.unbind(key);
  else speakers.bind(key, speaker);
  return { to: key, speaker: speaker ?? null };
}

function readRecording(path) {
  // A path to another computer would hand it the operator's Windows sign-in.
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) {
    throw invalid("path must lead to a file on this computer");
  }
  let file;
  try {
    file = openSync(path, "r");
    const stat = fstatSync(file);
    if (!stat.isFile() || stat.size > MAX_CLIP_BYTES) {
      throw new VoiceError("invalid_audio", "The recording is too big");
    }
    return readFileSync(file);
  } catch (error) {
    if (error instanceof VoiceError) throw error;
    const text = `The recording cannot be read (${error.code})`;
    throw new VoiceError("recording_unreadable", text);
  } finally {
    if (file !== undefined) closeSync(file);
  }
}

/**
 * The loudness a form or a program names, in dB. A field that was left empty
 * names none, and the clip is heard as it was recorded.
 */
function readGain(value) {
  if (value === undefined) return undefined;
  const isNumeral =
    typeof value === "string" &&
    /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim());
  const gainDb = isNumeral ? Number(value) : value;
  const { min, max } = GAIN_DB;
  if (!isGainDb(gainDb)) {
    throw invalid(`The loudness must be a number from ${min} to ${max} dB`);
  }
  return gainDb;
}

function importClip({ speakers }, args) {
  const names = ["speaker", "emotion", "transcript", "path"];
  const read = readArgs(args, names, ["gainDb"], ["gainDb"]);
  const { speaker, emotion, transcript, path } = read;
  const gainDb = readGain(read.gainDb);
  findSpeaker(speakers, speaker);
  const wav = readRecording(path);
  const recording = { emotion, transcript, wav, gainDb };
  return { clip: describe(speakers.addClip(speaker, recording)) };
}

function purgeClip({ speakers, onPurge }, args) {
  const { clip } = readArgs(args, ["clip"]);
  speakers.purgeClip(clip, onPurge);
  return { purged: clip };
}

/** Tells what would be used, also when that is nothing. */
function resolve({ speakers, chat, resolveClip }, args) {
  const { emotion, speaker: id } = readArgs(args, ["emotion"], ["speaker"]);
  if (id === undefined) needChat(chat);
  const speaker =
    id === undefined ? speakerFor(speakers, chat) : findSpeaker(speakers, id);
  if (!speaker) {
    const text = "No speaker is chosen for this chat";
    throw new VoiceError("no_speaker", text);
  }
  const { clip, ...resolution } = eligibleClip(resolveClip, speakers, speaker, emotion);
  return { ...resolution, speaker: speaker.id, clip: clip?.sha256 ?? null };
}

function limited(run) {
  return (context, args = {}) => {
    const answer = run(context, args);
    if (Buffer.byteLength(JSON.stringify(answer)) > MAX_ANSWER_BYTES) {
      const text = "The library is too big to show. Ask for one speaker";
      throw new VoiceError("too_large", text);
    }
    return answer;
  };
}

/** Named after their contributions in plugin.json. */
export const LIBRARY_COMMANDS = Object.freeze({
  "speaker-add": limited(add),
  "speaker-list": limited(list),
  "speaker-bind": limited(bind),
  "clip-import": limited(importClip),
  "clip-purge": limited(purgeClip),
  "emotion-resolve": limited(resolve),
  // Begin API 1.5
  "item-voice-detail": limited(({ speakers, chat }, args) => {
    const { itemName: name = "" } = readArgs(args, [], ["itemId", "itemName"]);
    // The form edits only this chat's choice, even when playback uses the default.
    const bound = chat ? speakers.speakerOf(`chat:${chat}`) : null;
    return { values: { speaker: bound?.id ?? "", name, to: "chat" } };
  }),
  // End API 1.5
});
