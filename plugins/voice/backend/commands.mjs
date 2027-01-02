// What the operator can do with the speaker library, and the choice of the
// recording a segment is spoken with. Every command comes from the operator,
// because only the app's own controls can invoke one.
//
// A command is `run({ speakers, chat }, args)`. It has saved before it answers,
// and one that is refused has saved nothing. No message names a path or quotes
// what is said in a recording. What Flock shows calls a speaker by its name and
// a recording by its emotion: an id is there for the next command only.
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
/** Flock shows no more entries of a list, or of a page of it. */
const MAX_ENTRIES = 200;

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
  none: "No speaker is chosen. Pick a Default speaker, or add one with a Neutral recording in the Speakers tab.",
  "absent-neutral":
    "The Default speaker has no Neutral recording. Add one in the Speakers tab, or pick another Default speaker.",
  "corrupt-neutral":
    "The Neutral recording of the Default speaker is damaged. Add it again in the Speakers tab.",
  nobody:
    "No chosen speaker has a usable Neutral recording. Add one in the Speakers tab, or pick a Default speaker.",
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

/** One line that shows something, whatever the operator has named a speaker. */
const nameOf = ({ name }) =>
  name.replace(/[\p{Cc}\s]+/gu, " ").trim() || "Unnamed speaker";
const labelOf = (emotion) => emotion[0].toUpperCase() + emotion.slice(1);
const counted = (count, what) => `${count} ${what}${count === 1 ? "" : "s"}`;

/** "0:06.4" */
function lengthOf({ durationMs }) {
  const tenths = Math.round(durationMs / 100);
  const seconds = String(Math.floor((tenths % 600) / 10)).padStart(2, "0");
  return `${Math.floor(tenths / 600)}:${seconds}.${tenths % 10}`;
}

/** "0:06.4 · WAV 24 kHz mono · +2 dB" */
function formatOf(clip) {
  const gain = Number((clip.gainDb ?? 0).toFixed(2));
  return [
    lengthOf(clip),
    `WAV ${clip.sampleRate / 1000} kHz ${clip.channels === 1 ? "mono" : "stereo"}`,
    `${gain > 0 ? "+" : ""}${gain || 0} dB`,
  ].join(" · ");
}

const READINESS = {
  ready: { badge: { label: "Ready", tone: "success" } },
  "absent-neutral": {
    badge: { label: "Needs neutral", tone: "warning" },
    advice: "Add a Neutral recording so this speaker can be used.",
  },
  "corrupt-neutral": {
    badge: { label: "Damaged recording", tone: "destructive" },
    advice: "The Neutral recording is damaged. Delete it and add it again.",
  },
};

/**
 * Whether a speaker could be used, as its badge and what to do about it, and
 * the neutral recording of one that could.
 */
function readinessOf({ speakers, resolveClip }, speaker) {
  const { clip, error } = eligibleClip(resolveClip, speakers, speaker, NEUTRAL);
  return { ready: !error, neutral: clip?.sha256, ...READINESS[error ?? "ready"] };
}

/** The recording a speaker is listened to by: the one that it cannot do without. */
export function neutralOf(resolveClip, speakers, id) {
  const { clip, error } = eligibleClip(resolveClip, speakers, findSpeaker(speakers, id), NEUTRAL);
  if (error) throw new VoiceError(error, READINESS[error].advice);
  return clip.sha256;
}

function rename({ speakers }, args) {
  const { speaker, name } = readArgs(args, ["speaker", "name"]);
  speakers.renameSpeaker(speaker, name);
  return { speaker };
}

function deleteSpeaker({ speakers, onPurge }, args) {
  const { speaker } = readArgs(args, ["speaker"]);
  speakers.deleteSpeaker(speaker, onPurge);
  return { deleted: speaker };
}

/**
 * The speakers to choose from, and who is the default one. When there are more
 * than can be shown, those in use here are not the ones that are left out.
 */
function options(context, args) {
  readArgs(args, []);
  const { speakers, chat } = context;
  const { bindings } = speakers;
  const selected = bindings[DEFAULT] ?? null;
  const inUse = [selected, bindings[`chat:${chat}`]];
  let shown = speakers.speakers;
  if (shown.length > MAX_ENTRIES) {
    const isInUse = ({ id }) => Number(inUse.includes(id));
    shown = shown.sort((a, b) => isInUse(b) - isInUse(a)).slice(0, MAX_ENTRIES);
  }
  const answer = { options: [], selected };
  let bytes = Buffer.byteLength(JSON.stringify(answer));
  for (const speaker of shown) {
    const { ready, badge, advice } = readinessOf(context, speaker);
    const count = counted(speaker.clips.length, "recording");
    const option = {
      value: speaker.id,
      label: nameOf(speaker),
      // Flock repeats it as the warning about a speaker that is not ready.
      description: advice ? `${count}. ${advice}` : count,
      badge,
      ...(ready && { playable: true }),
    };
    bytes += Buffer.byteLength(JSON.stringify(option)) + 1;
    if (bytes > MAX_ANSWER_BYTES) break;
    answer.options.push(option);
  }
  return answer;
}

function collectSpeakers(context, args) {
  readArgs(args, []);
  const { speakers, chat } = context;
  const { bindings } = speakers;
  const items = speakers.speakers.map((speaker) => {
    const { id, clips } = speaker;
    const { ready, neutral, badge, advice } = readinessOf(context, speaker);
    const isDefault = bindings[DEFAULT] === id;
    const isHere = chat !== undefined && bindings[`chat:${chat}`] === id;
    const emotions = [...new Set(clips.map(({ emotion }) => emotion))].sort(
      (a, b) => Number(b === NEUTRAL) - Number(a === NEUTRAL),
    );
    const chats = Object.entries(bindings).filter(
      ([key, bound]) => bound === id && key.startsWith("chat:"),
    ).length;
    return {
      id,
      title: nameOf(speaker),
      ...(advice && { subtitle: advice }),
      meta: [
        counted(clips.length, "recording"),
        ...(emotions.length ? [emotions.map(labelOf).join(", ")] : []),
        ...(chats ? [`Used in ${counted(chats, "chat")}`] : []),
      ].join(" · "),
      count: clips.length,
      badges: [
        badge,
        ...(isDefault ? [{ label: "Default", tone: "default" }] : []),
        ...(isHere ? [{ label: "This chat", tone: "info" }] : []),
      ],
      flags: { isDefault, ready },
      ...(ready && { previewChild: neutral }),
    };
  });
  return { items };
}

/** One page of the recordings of a speaker, oldest first. */
function collectClips({ speakers }, args) {
  const { speaker: id, afterClip } = readArgs(args, ["speaker"], ["afterClip"]);
  const speaker = findSpeaker(speakers, id);
  const { clips } = speaker;
  const start = afterClip === undefined ? 0 :
    clips.findIndex(({ sha256 }) => sha256 === afterClip) + 1;
  if (afterClip !== undefined && !start) throw invalid("Unknown recording cursor for this speaker");
  const usable = clips.filter((clip) => clip.emotion === NEUTRAL && speakers.isIntact(clip));
  const page = { items: [], more: false, next: null };
  // Reserve the longest cursor before adding whole records.
  let bytes = Buffer.byteLength(JSON.stringify({ ...page, next: "0".repeat(64) }));
  for (const clip of clips.slice(start)) {
    const isLast = clip.emotion === NEUTRAL && usable.every((other) => other === clip);
    const item = {
      id: clip.sha256,
      tag: { label: labelOf(clip.emotion) },
      text: clip.transcript,
      meta: formatOf(clip),
      playable: true,
      ...(isLast && {
        deleteWarning: `${nameOf(speaker)} will not be able to speak until you add another Neutral recording.`,
      }),
    };
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (page.items.length === MAX_ENTRIES || bytes > MAX_ANSWER_BYTES) {
      page.more = true;
      page.next = page.items.at(-1).id;
      break;
    }
    page.items.push(item);
  }
  return page;
}

const FALLBACK = {
  "absent-emotion": "has no recording for it",
  "corrupt-emotion": "has only a damaged recording for it",
};

/** What the operator reads about the recording that would be used. */
function explain(speaker, { clip, error, cause, requested, unknownLabel }) {
  const name = nameOf(speaker);
  const rows = [
    { label: "Speaker", value: name },
    { label: "Emotion", value: unknownLabel ? "Unknown, spoken as Neutral" : labelOf(requested) },
  ];
  if (error) {
    const value = `${SILENT[error]}. ${READINESS[error].advice}`;
    return [...rows, { label: "Result", value, tone: "destructive" }];
  }
  const words = [...clip.transcript.replace(/[\p{Cc}\s]+/gu, " ").trim()];
  const text = words.length > 120 ? `${words.slice(0, 120).join("")}...` : words.join("");
  return [
    ...rows,
    {
      label: "Result",
      value: cause ? `Fell back to Neutral: ${name} ${FALLBACK[cause]}` : "Exact match",
      tone: cause ? "warning" : "success",
    },
    { label: "Recording", value: `${labelOf(clip.emotion)}: "${text}"` },
    { label: "Format", value: formatOf(clip), mono: true },
  ];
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
  const found = eligibleClip(resolveClip, speakers, speaker, emotion);
  const { clip, ...resolution } = found;
  return {
    ...resolution,
    speaker: speaker.id,
    clip: clip?.sha256 ?? null,
    kind: "key-value",
    rows: explain(speaker, found),
  };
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
  // Begin API 1.7
  "speaker-rename": limited(rename),
  "speaker-delete": limited(deleteSpeaker),
  "speaker-options": limited(options),
  "speaker-collection": limited(collectSpeakers),
  "clip-collection": limited(collectClips),
  // End API 1.7
});
