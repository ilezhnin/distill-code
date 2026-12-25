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

import { VoiceError } from "./errors.mjs";

const DEFAULT = "default";
/** 30 seconds of stereo at 48 kHz take less than 6 MB. */
const MAX_CLIP_BYTES = 16 * 1024 * 1024;
/** The host stops a backend that sends a line of 256 KiB. */
const MAX_ANSWER_BYTES = 240 * 1024;

const invalid = (message) => new VoiceError("invalid_params", message);

/**
 * An unknown argument is refused: a misspelt one would be ignored in silence.
 * An optional one that is empty is a form field nobody filled in.
 */
function readArgs(args, required, optional = []) {
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    throw invalid("args must be an object");
  }
  for (const [name, value] of Object.entries(args)) {
    if (!required.includes(name) && !optional.includes(name)) {
      throw invalid("args hold an unknown name");
    }
    if (typeof value !== "string") throw invalid(`${name} must be a text`);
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
export const speakerFor = (speakers, chat) =>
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
  const { clip, error, cause, requested, unknownLabel } = resolveClip({
    speaker,
    emotion,
    isIntact: (clip) => speakers.isIntact(clip),
  });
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
      },
      refTranscript: transcript,
      // An unknown label counts as neutral, and `clip` was chosen so.
      emotion: unknownLabel ? clip.emotion : requested,
    },
  };
}

/** What is known about a recording, without what is said in it. */
const describe = ({ transcript: _, ...clip }) => clip;

function list({ speakers }, args) {
  const { speaker: id } = readArgs(args, [], ["speaker"]);
  if (id !== undefined) return { speaker: findSpeaker(speakers, id) };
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

function importClip({ speakers }, args) {
  const names = ["speaker", "emotion", "transcript", "path"];
  const { speaker, emotion, transcript, path } = readArgs(args, names);
  findSpeaker(speakers, speaker);
  const wav = readRecording(path);
  const clip = speakers.addClip(speaker, { emotion, transcript, wav });
  return { clip: describe(clip) };
}

function purgeClip({ speakers }, args) {
  const { clip } = readArgs(args, ["clip"]);
  speakers.purgeClip(clip);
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
  const { clip, ...resolution } = resolveClip({
    speaker,
    emotion,
    isIntact: (clip) => speakers.isIntact(clip),
  });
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
});
