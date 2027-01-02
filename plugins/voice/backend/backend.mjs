// Turns what the host says into speech: the chat feed goes to the turns, the
// operator's commands to the queue. The engine, the device and the pipe are
// injected.
//
// One chat has the floor. A chat gets it when a reply of it begins while nobody
// is speaking, and the Speak action always gets it. A reply that begins
// meanwhile in another chat stays silent, and the status of that chat says so.
//
// Each message that is read aloud is a run with a number from the host: that of
// the click, or that of the answer when Voice starts by itself. Nothing sounds
// before the host shows a Stop for the run, and a Stop ends the run with its
// number and no other.
//
// How a segment is spoken is decided when it opens, before there is any text of
// it: a built-in voice needs no more than the settings, and a cloned one the
// recording for the emotion that the segment is annotated with. Without a
// recording that may be used the segment is not spoken.
//
// The operator can listen to a recording of the library and to a built-in voice.
// That has a player of its own beside the queue, and the two are never heard
// together: whatever speaks or silences Voice ends it first.

import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { VoiceError } from "./errors.mjs";
import { GRAMMAR } from "./grammar.mjs";
import { connect } from "./rpc.mjs";
import { builtInVoice, readSettings } from "./settings.mjs";
import { SpeechQueue, startTurn } from "./speech.mjs";

/** KittenTTS takes any length, but a stop waits for no longer text than this. */
const MAX_SENTENCE = 300;

const HIDDEN = { visible: false, text: "", tone: "neutral" };
const SPEAKING = { visible: true, text: "Speaking", tone: "neutral" };
const LOADING = {
  visible: true,
  text: "Preparing the voice. Wait for loading to finish or press Stop.",
  tone: "neutral",
};
const BUSY = {
  visible: true,
  text: "Another chat is being spoken",
  tone: "neutral",
};
const LISTENING = { visible: true, text: "Listening", tone: "neutral" };
const WRITING = { visible: true, text: "Writing it down", tone: "neutral" };
/** What the status of dictation shows. A failure shows its error. */
const DICTATION = {
  listening: LISTENING,
  hearing: LISTENING,
  writing: WRITING,
  idle: HIDDEN,
};

/** What `voice-status` says of a voice type that cannot speak now. */
const NOT_SET_UP = { status: "muted", statusLabel: "Not set up" };
const NEEDS_SPEAKER = { status: "warning", statusLabel: "Needs a speaker" };
const CHECKING = { status: "info", statusLabel: "Checking" };
const TROUBLES = {
  runtime_missing: NOT_SET_UP,
  model_missing: NOT_SET_UP,
  no_speaker: NEEDS_SPEAKER,
  "absent-neutral": NEEDS_SPEAKER,
  "corrupt-neutral": NEEDS_SPEAKER,
  loading: CHECKING,
  verifying: CHECKING,
};
const UNAVAILABLE = { status: "error", statusLabel: "Unavailable" };

/** A piece of a recording. The player answers once less than 0.5 s is left. */
const PREVIEW_CHUNK_S = 0.25;
/** A recording is never played for longer than it takes and this. */
const PREVIEW_SLACK_MS = 2000;
const PREVIEW_LIMIT_MS = 32_000;
/** What a voice without a recording says to be heard. All of them are Russian. */
const SAMPLE = "Привет! Так звучит этот голос, когда он читает ответы вслух.";
/**
 * Whose Python may play it, the smallest runtime first. The package has none of
 * its own, and `audio_sink_worker.py` asks for no more than the interpreter and
 * its standard library: no model and no graphics card. Every runtime is read
 * whole before it is started, which for the natural voices is 9 GB.
 */
const LENDERS = ["nano", "silero", "qwen"];

/** The host takes no longer text for a status. */
const MAX_STATUS = 120;

/** From the first absolute path to the end, with what leads up to it. */
const PATH = /[\s:("']*(?:(?<![a-z])[a-z]:[\\/]|\\\\|(?<![\w.:/])\/\w).*$/is;

/**
 * What the operator reads. The answer to `activate` tells the host where a part
 * is missing. On the screen the path would show the name of their account.
 */
const withoutPath = (message) => message.replace(PATH, "") || "Speech failed";

/**
 * Whether the host speaks at least API 1.`minor`. It names the version both
 * sides agreed on in `initialize`, and one that names none has only 1.0.
 */
function servesApi(version, minor) {
  const [, major, served] = /^(\d+)\.(\d+)$/.exec(version ?? "1.0") ?? [];
  return major === "1" && Number(served) >= minor;
}

const isId = (value) => typeof value === "string" && value !== "";
const isGeneration = (value) => Number.isSafeInteger(value) && value >= 0;

function check(valid, message) {
  if (!valid) throw new VoiceError("invalid_params", message);
}

function readIds(params, ...names) {
  for (const name of names) check(isId(params[name]), `${name} must be an id`);
}

function checkSegment({ segment }) {
  check(
    Number.isSafeInteger(segment) && segment >= 0,
    "segment must be a number",
  );
}

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Whether the engine clones this voice from a recording of the speaker library.
 * An engine that only clones says nothing about a voice: each of its is one.
 */
const isCloned = (engine, voice) =>
  Boolean(engine.capabilities?.clones) && (engine.usesSpeaker?.(voice) ?? true);

/** The emotion a segment is annotated with. Other annotations are not for Voice. */
function readEmotion({ annotations = [] }) {
  check(
    Array.isArray(annotations) && annotations.every(isObject),
    "annotations must be a list of keys and values",
  );
  const emotions = annotations.filter(({ key }) => key === "emotion");
  check(emotions.length <= 1, "a segment has one emotion at most");
  if (emotions.length === 0) return "neutral";
  const [{ value }] = emotions;
  check(typeof value === "string", "an emotion must be a text");
  return value;
}

function readFolder(path, name) {
  check(typeof path === "string" && isAbsolute(path), `${name} must be a path`);
  const isFolder = statSync(path, { throwIfNoEntry: false })?.isDirectory();
  check(isFolder, `${name} is not a folder`);
  return path;
}

/**
 * @param {object} options
 * @param {object} options.manifest The content of plugin.json.
 * @param {Function} [options.loadPlayback] Loads the engine and sink factories and setup on activation.
 * @param {(options: { baseDir: string, engine?: string, device?: string, log: (code: string) => void }) => object} [options.createEngine]
 *   Makes `QwenEngine`, `SileroEngine`, `NanoEngine`, `CloneEngine` or one like
 *   them, as the settings `engine` and `device` say. `check` gets the built-in
 *   voice that is chosen, and throws a `VoiceError` when it cannot speak with it.
 *   One that has to load a model first also has `probe`, `prepare` and `isWarm`.
 *   One with `capabilities.clones` speaks with a recording of the library and
 *   has `forget`. When only some of its voices do, `usesSpeaker` says which.
 * @param {(options: { command: string, verify?: Function }) => { close(): Promise<void> } & import("../src/playback/playback.mjs").Sink} [options.createSink]
 * @param {typeof import("./library.mjs")} [options.library] Keeps the data
 *   since dataSchema 2. Voice of schema 1 saves nothing and has none.
 * @param {typeof import("./upgrade.mjs")} [options.upgrade] Brings older data to
 *   dataSchema 3. Voice of an older schema has none.
 * @param {typeof import("./expressive.mjs")} [options.expressive] Dictation,
 *   which 0.2.0 and 0.3.0 have.
 * @param {typeof import("./casting.mjs")} [options.casting] The commands of
 *   the speaker library and the choice of a recording, for a voice that is
 *   cloned from one. It needs `library`. In 0.2.0 and 0.3.0 `expressive` is it.
 * @param {(options: { baseDir: string, recognizer: string }) => { close(): Promise<void> } & import("../src/capture/capture.mjs").Input} [options.createInput]
 *   Goes with `expressive`.
 * @param {(code: string) => void} options.log
 * @param {(code: number) => void} options.exit Called when all is released.
 */
export function runBackend({
  input,
  output,
  manifest,
  loadPlayback,
  createEngine,
  setup,
  createSink,
  library,
  upgrade,
  expressive,
  casting,
  createInput,
  log,
  exit,
}) {
  /** What exists between `activate` and `deactivate`. */
  let active = null;
  let ending = null;
  /** What `initialize` named: the API, and what `activate` may leave out. */
  let named = {};
  /**
   * Since host API 1.3 one action starts and stops, and the host numbers its
   * runs. The packages of older versions have two actions and know no number.
   */
  const isNumbered = manifest.contributes["message.action"].some(
    ({ activeLabel }) => activeLabel !== undefined,
  );

  /** Whether the message of an error is made for the operator. */
  const isKnown = (error) =>
    error instanceof VoiceError ||
    (expressive !== undefined && error instanceof expressive.CaptureError);

  // --- status -----------------------------------------------------------------

  /** A contribution to the status of each chat. */
  function createPill(contribution) {
    /** What each chat shows, and what it still has to be told. */
    const shown = new Map();
    const untold = new Map();
    let telling = false;

    /** One call at a time, and only the newest state of a chat. */
    async function tell() {
      if (telling) return;
      telling = true;
      for (const [chat, state] of untold) {
        untold.delete(chat);
        try {
          await host.call("ui.setState", { contribution, chat, ...state });
        } catch (error) {
          log(`ui.setState ${error.code}`);
        }
      }
      telling = false;
    }

    return {
      get: (chat) => shown.get(chat) ?? HIDDEN,
      show(chat, state) {
        if (isDeepStrictEqual(shown.get(chat) ?? HIDDEN, state)) return;
        shown.set(chat, state);
        untold.set(chat, state);
        void tell();
      },
      /** The host clears the status itself, and refuses calls for this chat. */
      forget(chat) {
        shown.delete(chat);
        untold.delete(chat);
      },
    };
  }

  const speechPill = createPill("speech");
  const dictationPill = createPill("dictation");
  /** A message can be read in a chat that is off, which has no status. */
  function show(chat, state) {
    if (active.chats.has(chat)) speechPill.show(chat, state);
  }

  /** What the operator reads about an error. The log gets its code only. */
  function describe(error, what) {
    const known = isKnown(error);
    log(`${what} ${known ? error.code : (error?.name ?? "failed")}`);
    const text = known ? withoutPath(error.message) : "Speech failed";
    return { text: text.slice(0, MAX_STATUS), tone: "error" };
  }

  const showError = (chat, error) =>
    show(chat, { visible: true, ...describe(error, "speech") });

  function onChange({ chat, message, state, error }) {
    if (!active) return;
    // One that is replaced ends before the next one of its message begins, so
    // what the queue still says of the message is about this one.
    const reading = [...active.readings.values()].find(
      (other) =>
        other.released && other.chat === chat && other.message === message,
    );
    if (error) {
      const failure = describe(error, "speech");
      show(chat, { visible: true, ...failure });
      if (state === "failed" && reading) quietly(endReading(reading, failure));
    } else if (state === "playing") show(chat, SPEAKING);
    else if (state === "synthesizing") {
      // Behind one that plays, nobody waits for the model.
      const isWaiting = active.engine.isWarm === false;
      if (isWaiting && speechPill.get(chat) !== SPEAKING) show(chat, LOADING);
    } else if (["spoken", "interrupted", "cancelled"].includes(state)) {
      const { utterances } = active.queue.snapshot();
      const goesOn = utterances.some((utterance) => utterance.chat === chat);
      const isOurs = [SPEAKING, LOADING].includes(speechPill.get(chat));
      if (!goesOn && isOurs) show(chat, HIDDEN);
      if (reading) checkOver(reading);
    }
  }

  // --- readings ---------------------------------------------------------------

  /** `interrupted` reports a stop that failed, so nobody waits for this one. */
  const quietly = (silence) => void silence.catch(() => {});

  /** Every reading, also one that the host has not numbered yet. */
  const allReadings = () => [...active.readings.values(), ...active.starting];

  /**
   * @param {object} parts `speech` is null while the message is being fetched,
   *   and `turn` when no live turn writes it. `complete`: no more text comes.
   */
  const createReading = (parts) => ({
    generation: undefined,
    speech: null,
    turn: null,
    complete: false,
    /** Handed over to the queue. Until then nothing of it sounds. */
    released: false,
    ended: false,
    /** Does the host know of it? Then it is told when it ends. */
    told: false,
    ...parts,
  });

  /** The last call about each message. The states of one go out one by one. */
  const calls = new Map();

  /** Tells the host that a reading runs or has ended. */
  function tellRun(reading, state, onResult) {
    const { chat, message } = reading;
    const key = JSON.stringify([chat, message]);
    const send = async () => {
      // It may have ended while this waited. Then it never starts for the host.
      if (state.active ? reading.ended : !reading.told) return;
      reading.told = true;
      const { generation } = reading;
      const run = generation === undefined ? {} : { generation };
      const params = { contribution: "speak", chat, message, ...run, ...state };
      await host.call("ui.setState", params, { onResult });
    };
    const last = calls.get(key);
    const call = last ? last.then(send) : send();
    const settled = call.then(
      () => {},
      (error) => log(`ui.setState ${error.code}`),
    );
    calls.set(key, settled);
    void settled.then(() => {
      if (calls.get(key) === settled) calls.delete(key);
    });
    return call;
  }

  /** Takes a reading off the list and tells the host, once. */
  function closeReading(reading, failure) {
    if (reading.ended) return false;
    reading.ended = true;
    active.starting.delete(reading);
    active.readings.delete(reading.generation);
    // One without a number is told as soon as the host has given it.
    if (isNumbered && reading.generation !== undefined) {
      tellRun(reading, { active: false, ...failure }).catch(() => {});
    }
    return true;
  }

  /**
   * Silences a reading and what still comes of its message. Another message of
   * the same live turn is a run of its own and speaks on. Resolves when the
   * device is silent.
   */
  async function endReading(reading, failure, options) {
    if (!closeReading(reading, failure)) return;
    const { message, speech, turn } = reading;
    if (!speech) return;
    turn?.silenced.add(message);
    if (turn?.answer?.message === message) turn.answer = null;
    await speech.stopMessage(message, options);
  }

  /** Ends everything that is or would be spoken. What begins later is heard. */
  function silenceAll(options) {
    void stopPreview();
    for (const turn of active.turns.values()) {
      for (const { message } of turn.segments.values()) turn.silenced.add(message);
      turn.answer = null;
      if (speechPill.get(turn.chat) === BUSY) show(turn.chat, HIDDEN);
    }
    for (const reading of allReadings()) quietly(endReading(reading, undefined, options));
    return active.queue.stop(options);
  }

  /** A reading is over when all its text has come and nothing of it is left. */
  function checkOver(reading) {
    if (!reading.complete || !reading.released) return;
    const { chat, message, turn } = reading;
    const { utterances } = active.queue.snapshot();
    const isLeft = (other) => other.chat === chat && other.message === message;
    if (utterances.some(isLeft)) return;
    closeReading(reading);
    // Should its message go on after another one, that needs a Stop of its own.
    turn?.speech.hold(message);
  }

  function releaseReading(reading, release) {
    reading.released = true;
    if (release()) checkOver(reading);
    else closeReading(reading);
  }

  /**
   * A message of a live turn has its first sentence. The host has to number the
   * run and show a Stop for it before anything sounds.
   */
  function startByItself(turn, message, release) {
    const { chat, speech, over } = turn;
    if (isSilenced(turn, message)) return;
    const { readings, starting } = active;
    const reading = createReading({
      ...{ chat, message, turn, speech, complete: over },
    });
    starting.add(reading);
    // This runs while the answer is read. A Stop can be the next line, and it is
    // matched by the number alone.
    const save = (answer) => {
      starting.delete(reading);
      if (!isGeneration(answer?.generation)) {
        throw new VoiceError("host_answer", "The host has not numbered it");
      }
      reading.generation = answer.generation;
      if (reading.ended) {
        tellRun(reading, { active: false }).catch(() => {});
        return;
      }
      readings.set(reading.generation, reading);
      releaseReading(reading, release);
    };
    // Without a Stop nothing sounds, and what is held is never released.
    tellRun(reading, { active: true }, save).catch(() => {
      if (!reading.ended) quietly(endReading(reading));
    });
  }

  /**
   * Notes which messages of a turn are complete. That is taken back when one of
   * them goes on after another one.
   */
  function completeReadings(turn, isComplete = () => true) {
    for (const reading of allReadings()) {
      if (reading.turn !== turn) continue;
      reading.complete = isComplete(reading);
      checkOver(reading);
    }
  }

  // --- turns ------------------------------------------------------------------

  const keyOf = ({ chat, turn }) => JSON.stringify([chat, turn]);
  const segmentKeyOf = ({ message, segment }) =>
    JSON.stringify([message, segment]);

  const isHeard = ({ manual, committed, speech }) => speech !== null && (!manual || committed);

  /** Whether the turn or this message of it was stopped. */
  const isSilenced = ({ stopped, silenced }, message) =>
    stopped || silenced.has(message);

  /** Whether no other chat is speaking or about to. */
  function isFloorFree(chat) {
    const { queue, turns } = active;
    const { chat: holder, utterances } = queue.snapshot();
    if (holder === chat) return true;
    const holds = (turn) =>
      turn.chat === holder &&
      turn.live &&
      [...turn.segments.values()].some(
        ({ message, closed, output }) =>
          output && !closed && !isSilenced(turn, message) && turn.speech.eligible(message),
      );
    const isSpeaking = utterances.length > 0 || allReadings().some(isHeard);
    return !isSpeaking && ![...turns.values()].some(holds);
  }

  /** Gives `chat` the floor unless another chat is speaking or about to. */
  function takeFloor(chat) {
    if (!isFloorFree(chat)) {
      show(chat, BUSY);
      return false;
    }
    // A stop that fails is told by the utterance it was for.
    quietly(active.queue.switchChat(chat));
    return true;
  }

  /**
   * A model that takes long to load does so while the reply is thought out. What
   * goes wrong is told with the first sentence.
   */
  function prepareTurn(params) {
    readIds(params, "chat", "turn");
    if (params.replay === true || active.switching || active.purging || !isFloorFree(params.chat)) return;
    active.engine.prepare?.(builtInVoice(active.settings));
  }

  function turnOf(params) {
    const key = keyOf(params);
    const { chats, queue, settings, turns } = active;
    if (!turns.has(key)) {
      const { chat } = params;
      // The host sends the events of a chat only while it is on.
      chats.add(chat);
      const turn = {
        chat,
        live: settings.speakMode === "live",
        speech: startTurn({
          queue,
          chat,
          grammar: GRAMMAR,
          maxLength: MAX_SENTENCE,
          onReady: isNumbered
            ? (message, release) => startByItself(turn, message, release)
            : undefined,
        }),
        segments: new Map(),
        /** The newest segment, kept until the turn ends well. */
        answer: null,
        stopped: Boolean(active.switching || active.purging),
        /** The messages that were stopped one by one. */
        silenced: new Set(),
        over: false,
        epoch: 0,
      };
      turns.set(key, turn);
    }
    return turns.get(key);
  }

  /**
   * Everything the engine is told beside the text. Throws a `VoiceError` when
   * the chat has no voice for this emotion.
   */
  function voiceFor(chat, emotion) {
    if (active.switching || active.purging)
      throw new VoiceError("busy", "Wait until the voice change or recording removal finishes.");
    const { engine, settings, speakers } = active;
    const voice = builtInVoice(settings);
    // A built-in voice has no recordings, so it speaks every emotion alike.
    if (!isCloned(engine, voice)) return { voice };
    // Whoever has no recording stays silent: neither a built-in voice nor
    // another speaker is heard instead.
    const { resolveClip, resolveSpeech } = casting;
    const { cause, unknownLabel, request } = fromLibrary(() =>
      resolveSpeech(resolveClip, speakers, chat, emotion),
    );
    if (unknownLabel) log("emotion unknown-label");
    if (cause) log(`emotion ${cause}`);
    return { voice, ...request };
  }

  function openSegment(params) {
    readIds(params, "chat", "turn", "message");
    checkSegment(params);
    // Without it a replay could pass for a live turn and be heard.
    check(typeof params.replay === "boolean", "replay must be true or false");
    const emotion = readEmotion(params);
    if (params.replay) return;
    void stopPreview();
    const turn = turnOf(params);
    const { message } = params;
    const key = segmentKeyOf(params);
    check(!turn.segments.has(key), "This segment is open already");
    const entry = { message, bytes: 0, output: null };
    turn.segments.set(key, entry);
    if (isSilenced(turn, message)) {
      closeSegment(entry);
      return;
    }
    completeReadings(turn, (reading) => reading.message !== message);
    if (turn.live) {
      if (!turn.speech.eligible(message)) return closeSegment(entry);
      let voice;
      try {
        voice = voiceFor(turn.chat, emotion);
      } catch (error) {
        closeSegment(entry); // What comes of it is not spoken.
        showError(turn.chat, error);
        return;
      }
      if (!takeFloor(turn.chat)) {
        turn.silenced.add(message);
        return closeSegment(entry);
      }
      entry.output = turn.speech.openSegment({ message, voice });
    } else {
      turn.answer = { message, entry, emotion, parts: [] };
    }
  }

  /** The open segment an event is about. None for a replay or a late start. */
  function segmentOf(params) {
    readIds(params, "chat", "turn", "message");
    checkSegment(params);
    if (params.replay === true) return null;
    const turn = active.turns.get(keyOf(params));
    const entry = turn?.segments.get(segmentKeyOf(params));
    return entry && !entry.closed ? { turn, entry } : null;
  }

  function addText(params) {
    const { offset, text } = params;
    check(Number.isSafeInteger(offset) && offset >= 0, "offset must be a size");
    check(typeof text === "string", "text must be a text");
    const found = segmentOf(params);
    if (!found) return;
    const { turn, entry } = found;
    const bytes = Buffer.from(text);
    if (offset + bytes.length <= entry.bytes) return; // Sent twice.
    if (offset !== entry.bytes) {
      // The missing text may have opened a code block. Reading on could speak it.
      loseText(turn, entry);
      return;
    }
    entry.bytes += bytes.length;
    if (entry.output) {
      return writeSlices(entry.output, bytes, () =>
        !entry.closed && !isSilenced(turn, entry.message) && active?.turns.get(keyOf(params)) === turn);
    }
    if (turn.answer?.entry === entry) turn.answer.parts.push(bytes);
  }

  function closeSegment(entry) {
    if (entry.closed) return;
    entry.closed = true;
    entry.output?.close();
  }

  function loseText(turn, entry) {
    closeSegment(entry);
    if (turn.answer?.entry === entry) turn.answer = null;
    if (isSilenced(turn, entry.message)) return;
    reportGap(turn);
  }

  function reportGap(turn) {
    const text = "Part of the reply did not arrive and is not spoken";
    showError(turn.chat, new VoiceError("feed_gap", text));
  }

  function feedGap(params) {
    readIds(params, "chat", "turn");
    const turn = active.turns.get(keyOf(params));
    if (!turn || turn.stopped || params.replay) return;
    let lost = Boolean(turn.answer || turn.pending);
    turn.answer = null;
    turn.pending = null;
    turn.epoch++;
    for (const entry of turn.segments.values()) {
      if (!entry.closed && !isSilenced(turn, entry.message)) lost = true;
      entry.closed = true;
      entry.output = null;
    }
    if (lost) reportGap(turn);
  }

  function stopTurn(params) {
    readIds(params, "chat", "turn");
    if (params.replay === true) return;
    return silenceTurn(turnOf(params));
  }

  function silenceTurn(turn) {
    turn.stopped = true;
    turn.answer = null;
    if (speechPill.get(turn.chat) === BUSY) show(turn.chat, HIDDEN);
    for (const reading of allReadings()) {
      if (reading.turn === turn) closeReading(reading);
    }
    return turn.speech.stop();
  }

  function endTurn(params) {
    readIds(params, "chat", "turn");
    const { outcome } = params;
    check(typeof outcome === "string", "outcome must be a text");
    if (params.replay === true) return;
    const key = keyOf(params);
    const turn = active.turns.get(key);
    if (!turn) return;
    if (turn.live || turn.stopped || outcome !== "completed") active.turns.delete(key);
    if (speechPill.get(turn.chat) === BUSY) show(turn.chat, HIDDEN);
    if (outcome === "cancelled" || turn.stopped) return silenceTurn(turn);
    for (const entry of turn.segments.values()) closeSegment(entry);
    turn.over = true;
    completeReadings(turn);
    const { answer, chat } = turn;
    turn.answer = null;
    if (turn.live || outcome !== "completed") return;
    const finish = () => {
      if (active?.turns.get(key) === turn) active.turns.delete(key);
    };
    if (!answer || !answer.closed || isSilenced(turn, answer.message)) return finish();
    let voice;
    try {
      voice = voiceFor(chat, answer.emotion);
    } catch (error) {
      showError(chat, error);
      return finish();
    }
    if (!isFloorFree(chat)) {
      finish();
      return { skipped: "Another chat is being spoken" };
    }
    takeFloor(chat);
    const epoch = turn.epoch;
    const current = () => active?.turns.get(key) === turn &&
      turn.epoch === epoch && !isSilenced(turn, answer.message);
    const work = speakWhole(turn.speech, answer.message, voice, Buffer.concat(answer.parts), current);
    if (work) return work.finally(finish);
    finish();
  }

  // Keep short deliveries synchronous. Yield between windows of a large RPC,
  // and let cancellation bypass the ordered stream of deltas and closes.
  function writeSlices(segment, bytes, current) {
    let offset = 0;
    function more() {
      // A previous message must not defer this one's first window.
      const sliceUntil = performance.now() + 8;
      while (offset < bytes.length && current()) {
        segment.write(bytes.subarray(offset, offset + 512));
        offset += 512;
        if (offset < bytes.length && performance.now() >= sliceUntil)
          return new Promise((resolve) => setImmediate(resolve)).then(more);
      }
    }
    return more();
  }

  function speakWhole(speech, message, voice, bytes, current) {
    const segment = speech.openSegment({ message, voice });
    const close = () => { if (current()) segment.close(); };
    const work = writeSlices(segment, bytes, current);
    return work ? work.then(close) : close();
  }

  function deliver(params) {
    const event = EVENTS[params.kind];
    const turn = active.turns.get(keyOf(params));
    if (!turn || !["segment.open", "text.delta", "segment.closed", "turn.ended"].includes(params.kind)
        || params.outcome === "cancelled") return event(params);
    const epoch = turn.epoch;
    const work = turn.pending ? turn.pending.then(() => {
      if (active?.turns.get(keyOf(params)) === turn && turn.epoch === epoch)
        return event(params);
    }) : event(params);
    if (!work?.then) return work;
    const done = () => { if (turn.pending === pending) turn.pending = null; };
    const pending = work.then(done, done);
    turn.pending = pending;
    return work;
  }

  /** The chat is switched off, or nobody knows any more how its turn goes on. */
  function leaveChat(params) {
    readIds(params, "chat");
    const { chats, queue, turns } = active;
    const { chat } = params;
    for (const reading of allReadings()) {
      if (reading.chat === chat) quietly(endReading(reading));
    }
    for (const [key, turn] of turns) if (turn.chat === chat) turns.delete(key);
    chats.delete(chat);
    active.dictation?.leaveChat(chat);
    speechPill.forget(chat);
    dictationPill.forget(chat);
    return queue.snapshot().chat === chat ? queue.switchChat(null) : undefined;
  }

  // --- commands ---------------------------------------------------------------

  /** A refusal of the engine is read by the operator, so it names no path. */
  function refusePathless(error) {
    if (!(error instanceof VoiceError)) throw error;
    throw new VoiceError(error.code, withoutPath(error.message));
  }

  /** Throws without a path when the engine lacks a part. */
  function checkEngine() {
    try {
      active.engine.check(builtInVoice(active.settings));
    } catch (error) {
      refusePathless(error);
    }
  }

  /**
   * Throws when Voice could not speak with these settings: the engine lacks a
   * part, or the voice is one from the library and nobody there can speak. An
   * engine that only clones is not asked for the second: it starts as it always
   * did, and says who is missing when it speaks.
   */
  function checkVoice(engine, settings) {
    const voice = builtInVoice(settings);
    engine.check(voice);
    if (!engine.usesSpeaker?.(voice)) return;
    const { checkSpeakers, resolveClip } = casting;
    fromLibrary(() => checkSpeakers(resolveClip, active.speakers));
  }

  /**
   * For each voice type whether it could speak now, or why not: as a list of
   * states since host API 1.7, and as lines of text before.
   */
  async function tellStatus(_params, signal) {
    const state = active;
    const { settings, baseDir } = state;
    const [{ fields }] = manifest.contributes["settings.schema"];
    const { options } = fields.find(({ key }) => key === "engine");
    const items = await Promise.all(options.map(async ({ value, label }) => {
      const asked = { ...settings, engine: value };
      const isUsed = value === settings.engine;
      if (active !== state || state.settings !== settings) throw changedVoice();
      const engine = isUsed ? state.engine : makeEngine(asked, baseDir, state.dataDir);
      const result = await stateOf(engine, asked, signal);
      return { label, ...result, ...(engine.summary && { meta: engine.summary }) };
    }));
    if (active !== state || state.settings !== settings) throw changedVoice();
    if (servesApi(named.hostApi, 7)) return { kind: "status-list", items };
    return items.flatMap(({ label, status, detail, meta }) => {
      const said = status === "ready" ? ["Ready.", detail] : [detail];
      const line = `${label}: ${said.filter(Boolean).join(" ")}`;
      return meta ? [line, meta] : [line];
    });
  }

  async function stateOf(engine, settings, signal) {
    try {
      checkVoice(engine, settings);
      // A command has 60 seconds. A short activation deadline would keep
      // restarting the full inventory on every request for status.
      const detail = await probe(engine, signal, true, 50_000);
      return { status: "ready", statusLabel: "Ready", ...(detail && { detail }) };
    } catch (error) {
      if (!(error instanceof VoiceError)) throw error;
      const trouble = TROUBLES[error.code] ?? UNAVAILABLE;
      return { ...trouble, detail: withoutPath(error.message) };
    }
  }

  /** The one button of a message: starts its reading, or stops that very run. */
  function readAloud(params, signal) {
    readIds(params, "chat", "message");
    const { on, generation } = params;
    check(typeof on === "boolean", "on must be true or false");
    check(isGeneration(generation), "generation must be a number");
    return on ? readMessage(params, signal) : stopReading(params);
  }

  /**
   * Only the number says which run a Stop is for. One that has ended or was never
   * known here is over already, and nothing else is touched.
   */
  async function stopReading({ chat, message, generation }) {
    const reading = active.readings.get(generation);
    if (reading?.chat !== chat || reading.message !== message) return;
    await endReading(reading, undefined, { fade: true });
  }

  async function readMessage({ chat, message, generation }, signal) {
    const state = active;
    void stopPreview();
    if (state.purging) throw changedVoice();
    // The operator is in this chat, so nothing is dictated in another one.
    state.dictation?.switchChat(chat);
    // Supersede unfinished fetches, leaving audible work alone until validation.
    for (const other of allReadings()) {
      if (other.manual && !other.committed) quietly(endReading(other));
    }
    const { readings, epoch } = state;
    const run = isNumbered ? { generation } : {};
    const reading = createReading({ chat, message, manual: true, complete: true, ...run });
    // An older host gives no number, and nobody asks for this one.
    if (!isNumbered) reading.generation = Symbol("run");
    readings.set(reading.generation, reading);
    try {
      if (state.switching) await state.switching;
      if (signal.aborted || reading.ended || active !== state || state.epoch !== epoch)
        throw changedVoice();
      const { queue } = state;
      checkEngine();
      // The operator's click has granted this one message, for one reading.
      const target = { chat, message, ...run };
      const answer = await host.call("chat.readMessage", target);
      if (signal.aborted || reading.ended) {
        throw new VoiceError("cancelled", "Speaking was stopped");
      }
      if (typeof answer?.text !== "string") {
        throw new VoiceError("host_answer", "The host sent no message text");
      }
      const voice = voiceFor(chat, "neutral");
      let release;
      reading.speech = startTurn({
        planOnly: true,
        queue,
        chat,
        grammar: GRAMMAR,
        maxLength: MAX_SENTENCE,
        onReady: (_message, go) => {
          release = go;
        },
      });
      const current = () => !signal.aborted && !reading.ended && active?.queue === queue;
      const plan = speakWhole(reading.speech, message, voice, Buffer.from(answer.text), current);
      if (plan) await plan;
      if (!current()) throw new VoiceError("cancelled", "Speaking was stopped");
      if (!release) {
        const text = "This message has nothing to say";
        throw new VoiceError("nothing_to_say", text);
      }
      reading.committed = true;
      for (const turn of active.turns.values()) {
        if (turn.stopped || turn.chat !== chat) continue;
        turn.silenced.add(message);
        if (turn.answer?.message === message) turn.answer = null;
        quietly(turn.speech.stopMessage(message));
      }
      for (const other of allReadings()) {
        if (other !== reading) quietly(endReading(other));
      }
      if (!isNumbered) quietly(queue.stop());
      quietly(queue.switchChat(chat));
      if (!isNumbered) return releaseReading(reading, release);
      // The start is answered now, so the end is told also when this one is
      // replaced while the call that shows its Stop still waits.
      reading.told = true;
      // A cold engine takes seconds. The Stop is there before it speaks.
      tellRun(reading, { active: true }).then(
        () => {
          if (!reading.ended) releaseReading(reading, release);
        },
        () => {
          if (active) quietly(endReading(reading));
        },
      );
    } catch (error) {
      reading.ended = true;
      if (readings.get(reading.generation) === reading) readings.delete(reading.generation);
      throw error;
    }
  }

  /** The host has switched the chat on or off and lets Voice follow. */
  async function switchChat(params) {
    readIds(params, "chat");
    const { chat, on } = params;
    check(typeof on === "boolean", "on must be true or false");
    if (!on) return leaveChat(params);
    active.chats.add(chat);
    active.dictation?.switchChat(chat);
    try {
      await host.call("chat.subscribe", { chat });
    } catch (error) {
      active?.chats.delete(chat);
      throw error;
    }
  }

  /** A refusal of dictation is one of Voice. */
  async function fromDictation(use) {
    try {
      return await use();
    } catch (error) {
      if (!isKnown(error)) throw error;
      throw new VoiceError(error.code, withoutPath(error.message));
    }
  }

  async function startDictation(params, signal) {
    readIds(params, "chat");
    const { chat, args = {} } = params;
    check(isObject(args), "args must be an object");
    const { mode = "push-to-talk", send = false, ...rest } = args;
    check(Object.keys(rest).length === 0, "args hold an unknown name");
    check(typeof send === "boolean", "send must be true or false");
    // Without it the host refuses the text, after the operator has spoken.
    if (!servesApi(named.hostApi, 1)) {
      const text = "Dictation needs a newer version of Flock";
      throw new VoiceError("host_too_old", text);
    }
    const { dictation } = active;
    await fromDictation(() => dictation.start({ chat, mode, send }));
    if (signal.aborted && dictation.chat === chat) dictation.cancel();
  }

  function stopDictation(params) {
    readIds(params, "chat");
    const { chat } = params;
    return fromDictation(() => active.dictation.stop({ chat }));
  }

  /** Most of these need no chat. One that means "this chat" refuses without. */
  async function useLibrary(params) {
    const { command, chat, args } = params;
    if (chat !== undefined) readIds(params, "chat");
    const { LIBRARY_COMMANDS, resolveClip } = casting;
    const state = active;
    const { engine, speakers } = state;
    let cleanup;
    let silent;
    function onPurge() {
      // Every engine lets a recording be listened to, also one that clones none.
      silent = stopPreview();
      if (!engine.capabilities?.clones) return;
      if (state.purging || state.switching)
        throw new VoiceError("busy", "Wait until the voice change or recording removal finishes.");
      state.purging = true;
      cleanup = Promise.allSettled([
        (async () => silenceAll())(),
        (async () => engine.forget())(),
      ]);
      state.cleanup = cleanup;
    }
    let failure;
    try {
      return fromLibrary(() =>
        LIBRARY_COMMANDS[command]({ speakers, chat, resolveClip, onPurge }, args),
      );
    } catch (error) {
      failure = error;
      throw error;
    } finally {
      await silent;
      if (cleanup) {
        const outcomes = await cleanup;
        state.purging = false;
        state.cleanup = null;
        const failed = ["stop", "forget"].filter((_, i) => outcomes[i].status === "rejected");
        if (failed.length) {
          const text = "Recording cleanup failed (" + failed.join(", ") + ").";
          log(text);
          if (failure) failure.message += " " + text;
          else throw new VoiceError("cleanup_failed", text);
        }
      }
    }
  }

  // --- listening to a recording or a voice ------------------------------------

  /**
   * Ends what is listened to, also when it is only starting. Resolves when its
   * player is gone, and never rejects.
   */
  function stopPreview(state = active) {
    const { preview } = state;
    state.preview = null;
    if (preview) {
      clearTimeout(preview.timer);
      preview.ended.abort();
      const { sink } = preview;
      const before = state.previewClosed;
      if (sink) state.previewClosed = closePreview(sink).then(() => before);
    }
    return state.previewClosed;
  }

  const changedPreview = () => new VoiceError("cancelled", "Listening was stopped");
  /** Whether it is still the one that is listened to. The number never repeats. */
  const isListened = (state, { id }) => state.preview?.id === id;

  async function closePreview(sink) {
    for (const end of [() => sink.stop({ fade: true }), () => sink.close()]) {
      try {
        await end();
      } catch (error) {
        log(`preview ${error?.code ?? "failed"}`);
      }
    }
  }

  /** The engine of a voice type. Making one starts nothing, so it needs no close. */
  const engineOf = ({ engine, settings, baseDir, dataDir }, type) =>
    type === settings.engine
      ? engine : makeEngine({ ...settings, engine: type }, baseDir, dataDir);

  /**
   * Plays the first piece with the first runtime that is installed and whole.
   * Another fault is one of the sound device, which all of them share.
   */
  async function openPreview(state, preview, chunk) {
    for (const type of LENDERS) {
      let sink;
      try {
        const { python, verify } = engineOf(state, type);
        sink = createSink({ command: python, verify, rate: chunk.rate });
        preview.sink = sink;
        await sink.write(chunk);
        return;
      } catch (error) {
        if (!isListened(state, preview)) throw changedPreview();
        preview.sink = null;
        if (sink) await closePreview(sink);
        if (error?.code !== "runtime_damaged") throw error;
      }
      if (!isListened(state, preview)) throw changedPreview();
    }
    const text = "No voice is installed to play this with. Set up a voice type in Voice settings first.";
    throw new VoiceError("runtime_missing", text);
  }

  /** The rest of it, while nothing else has taken its place. */
  async function streamPreview(state, preview, chunks) {
    const isCurrent = () => isListened(state, preview);
    const { sink } = preview;
    try {
      for (const chunk of chunks) {
        if (!isCurrent()) return;
        await sink.write(chunk);
      }
      if (isCurrent()) await sink.drain();
    } catch (error) {
      // The end of its player is no news when it was told to stop.
      if (isCurrent()) log(`preview ${error?.code ?? "failed"}`);
    } finally {
      if (isCurrent()) await stopPreview(state);
    }
  }

  /**
   * What can be listened to, by the argument that names it. A voice has that of
   * its setting. Each of these throws before anything falls silent.
   */
  const SOUNDS = {
    clip: ({ speakers }, id) => readClip(speakers, id),
    speaker: ({ speakers }, id) =>
      readClip(speakers, casting.neutralOf(casting.resolveClip, speakers, id)),
    qwenVoice: readVoice("qwen"),
    sileroVoice: readVoice("silero"),
    voice: readVoice("nano"),
  };

  /** Lets the operator hear one of them, or ends that. */
  async function listen({ args = {} }, signal) {
    check(isObject(args), "args must be an object");
    const { action, ...named } = args;
    check(["play", "stop"].includes(action), "action must be play or stop");
    const [[what, id] = [], ...others] = Object.entries(named);
    const isNamed =
      others.length === 0 && Object.hasOwn(SOUNDS, what) && typeof id === "string";
    check(
      isNamed || (action === "stop" && what === undefined),
      "args must name one thing to listen to",
    );
    const state = active;
    if (action === "stop") {
      await stopPreview();
      return { playing: false };
    }
    if (state.purging || state.switching)
      throw new VoiceError("busy", "Wait until the voice change or recording removal finishes.");
    let sound;
    try {
      sound = fromLibrary(() => SOUNDS[what](state, id, what));
    } catch (error) {
      refusePathless(error);
    }

    // This ends what was listened to before, too.
    const silent = silenceAll({ fade: true });
    state.previewId += 1;
    const ended = new AbortController();
    const preview = { id: state.previewId, sink: null, timer: undefined, ended };
    state.preview = preview;
    const cancel = () => {
      if (isListened(state, preview)) void stopPreview(state);
    };
    signal.addEventListener("abort", cancel);
    try {
      // A speech player that does not stop was ended, and the queue says so.
      await Promise.allSettled([silent, state.previewClosed]);
      if (!isListened(state, preview)) throw changedPreview();
      if (typeof sound === "function") sound = await sound(ended.signal);
      if (!isListened(state, preview)) throw changedPreview();
      const { pcm, sampleRate: rate, durationMs } = sound;
      const size = Math.floor(rate * PREVIEW_CHUNK_S) * 2;
      const chunks = [];
      for (let at = 0; at < pcm.length; at += size)
        chunks.push({ pcm: pcm.subarray(at, at + size), rate });
      await openPreview(state, preview, chunks.shift());
      if (!isListened(state, preview)) throw changedPreview();
      const limit = Math.min(durationMs + PREVIEW_SLACK_MS, PREVIEW_LIMIT_MS);
      preview.timer = setTimeout(cancel, limit);
      void streamPreview(state, preview, chunks);
      return { playing: true, [what]: id, durationMs };
    } catch (error) {
      // An engine that is closed meanwhile says so in words of its own.
      const isEnded = !isListened(state, preview);
      cancel();
      refusePathless(isEnded ? changedPreview() : error);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  /** The sound of a recording, which is found by its id and by nothing else. */
  function readClip(speakers, id) {
    check(/^[0-9a-f]{64}$/.test(id), "clip must be the id of a recording");
    const path = speakers.pathOf(id);
    const clip = speakers.speakers
      .flatMap(({ clips }) => clips)
      .find(({ sha256 }) => sha256 === id);
    if (!speakers.isIntact(clip)) {
      const text = "This recording is damaged. Delete it and add it again.";
      throw new VoiceError("recording_damaged", text);
    }
    return library.decodeWavForPreview(readFileSync(path), clip.gainDb);
  }

  /**
   * The sound of a voice of this type: the recording it is cloned from, which is
   * there before the type is set up, or else what has its engine say a sentence.
   */
  function readVoice(type) {
    return (state, name, key) => {
      const voice = builtInVoice(
        readSettings(manifest, { ...state.settings, engine: type, [key]: name }),
      );
      const engine = engineOf(state, type);
      check(!engine.usesSpeaker?.(voice), `${key} must be a built-in voice`);
      const recording = engine.recordingOf?.(voice);
      if (recording) return library.decodeWavForPreview(recording);
      engine.check(voice);
      if (engine !== state.engine)
        throw new VoiceError("not_in_use", "Switch to this voice type to hear its voices.");
      return (signal) => saySample(engine, voice, signal);
    };
  }

  async function saySample(engine, voice, signal) {
    const pieces = [];
    let sampleRate;
    for await (const { pcm, rate } of engine.synthesize({ text: SAMPLE, voice }, { signal })) {
      pieces.push(pcm);
      sampleRate = rate;
    }
    const pcm = Buffer.concat(pieces);
    return { pcm, sampleRate, durationMs: Math.round((pcm.length / 2 / sampleRate) * 1000) };
  }

  /** A command is named after its contribution in plugin.json. */
  const COMMANDS = {
    speak: isNumbered
      ? readAloud
      : (params, signal) => {
          readIds(params, "chat", "message");
          return readMessage(params, signal);
        },
    "speak-replies": switchChat,
    "voice-status": tellStatus,
  };
  // The second action of an older package.
  if (!isNumbered) COMMANDS.stop = () => silenceAll({ fade: true });
  if (expressive) {
    COMMANDS["dictation-start"] = startDictation;
    COMMANDS["dictation-stop"] = stopDictation;
  }
  if (casting) {
    for (const name of Object.keys(casting.LIBRARY_COMMANDS)) {
      COMMANDS[name] = useLibrary;
    }
  }
  const { command: offered = [] } = manifest.contributes;
  if (offered.some(({ id }) => id === "clip-preview")) COMMANDS["clip-preview"] = listen;

  function invoke(params, signal) {
    if (!Object.hasOwn(COMMANDS, params.command)) {
      throw new VoiceError("invalid_params", "Voice has no such command");
    }
    return COMMANDS[params.command](params, signal);
  }

  // --- settings ---------------------------------------------------------------

  function makeEngine({ engine, device }, baseDir, dataDir) {
    const current = setup?.location(baseDir, dataDir, engine);
    return createEngine({ baseDir: current?.cacheDir ?? baseDir, dataDir: current?.dataDir ?? dataDir,
      engine, device, log });
  }

  const changedVoice = () => new VoiceError("cancelled", "The voice changed. Check again.");
  const player = (engine) => createSink({
    command: engine.python, verify: engine.verify, rate: engine.sampleRate,
  });

  function playback(settings, state) {
    const engine = makeEngine(settings, state.baseDir, state.dataDir);
    const sink = player(engine);
    const queue = new SpeechQueue({
      engine: {
        synthesize: ({ text, voice }, options) =>
          engine.synthesize({ text, ...voice }, options),
      },
      sink,
      onChange(event) {
        if (active?.queue === queue && !state.switching) onChange(event);
      },
    });
    return { engine, sink, queue };
  }

  async function probe(engine, signal, capability = true, limit = 2000) {
    const state = active;
    if (state.switching) throw changedVoice();
    const epoch = state.epoch;
    const current = engine === state.engine;
    // A slow check can outlive an RPC. A retry may join it only until it settles.
    const key = current ? state.sink : engine.python ?? engine;
    async function checkPlayer(sink) {
      if (active !== state || epoch !== state.epoch) throw changedVoice();
      try {
        await sink.probe?.();
      } finally {
        if (state.probes.get(key)?.sink === sink) {
          state.probes.delete(key);
          if (!current) await sink.close?.();
        }
      }
    }
    if (!state.probes.has(key)) {
      const sink = current ? state.sink : player(engine);
      state.probes.set(key, { sink, work: Promise.resolve().then(() => checkPlayer(sink)) });
    }
    const work = Promise.all([capability && engine.probe?.({ signal }), state.probes.get(key).work]);
    let timer;
    const busy = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new VoiceError("verifying",
        "Checking voice files. Try again when verification finishes.")), limit);
    });
    try {
      const [details] = await Promise.race([work, busy]);
      if (active !== state || epoch !== state.epoch || signal?.aborted) throw changedVoice();
      return details;
    } finally {
      clearTimeout(timer);
    }
  }

  async function retire({ queue, engine, sink, probes }) {
    const players = new Set([sink]);
    for (const check of probes.values()) players.add(check.sink);
    probes.clear();
    try {
      await queue.close();
    } catch (error) {
      log(`stop ${error?.code ?? "failed"}`);
    }
    const closed = await Promise.allSettled([
      engine.close(), ...Array.from(players, (player) => player.close()),
    ]);
    for (const result of closed) if (result.status === "rejected") throw result.reason;
  }

  function replacePlayback(state) {
    const silent = stopPreview(state);
    const epoch = ++state.epoch;
    const previous = state.switching;
    if (!previous) {
      quietly(silenceAll());
      for (const turn of state.turns.values()) turn.stopped = true;
      for (const chat of state.chats) show(chat, HIDDEN);
    }
    const swap = async () => {
      if (previous) await previous;
      else {
        if (state.cleanup) await state.cleanup;
        await silent;
        await retire(state);
      }
      if (active !== state || epoch !== state.epoch) return;
      Object.assign(state, playback(state.settings, state));
      state.switching = null;
    };
    state.switching = swap();
    return state.switching;
  }

  /**
   * Whether Voice could speak with this setting right now. It changes nothing:
   * the host saves the value only after a yes, and then tells it.
   */
  async function checkSetting({ key, value }, signal) {
    const { settings: before, baseDir } = active;
    const settings = readSettings(manifest, { ...before, [key]: value });
    const voice = builtInVoice(settings);
    const isSame = settings.engine === before.engine && settings.device === before.device;
    if (isSame && voice.name === builtInVoice(before).name) return;
    // Making an engine starts nothing, so one that is only asked needs no close.
    const engine = isSame ? active.engine : makeEngine(settings, baseDir, active.dataDir);
    try {
      checkVoice(engine, settings);
      if (active.setup?.takePlayerCheck(settings)) await engine.probe?.({ signal });
      else await probe(engine, signal);
    } catch (error) {
      refusePathless(error);
    }
  }

  function changeSetting({ key, value }) {
    const before = active.settings;
    const settings = readSettings(manifest, { ...before, [key]: value });
    active.settings = settings;
    const changed = (name) => settings[name] !== before[name];
    if (
      changed("engine") ||
      (changed("device") && active.engine.capabilities?.clones)
    ) {
      return replacePlayback(active);
    }
    if (!active.dictation) return;
    if (changed("dictation") && !settings.dictation) active.dictation.cancel();
    if (changed("recognizer")) {
      active.dictation.cancel();
      void active.input.close().catch((error) => log(`close ${error?.code ?? "failed"}`));
      const { recognizer } = settings;
      active.input = createInput({ baseDir: active.baseDir, recognizer });
    }
  }

  /** Dictation speaks to whatever input the settings name by then. */
  function createDictation(state) {
    return new expressive.Dictation({
      input: { listen: (options) => state.input.listen(options) },
      queue: {
        // A message that is still being fetched must not begin either.
        stop: () => silenceAll(),
      },
      host: {
        setDraft: (dictated) => host.call("chat.setDraft", dictated),
        submit: (dictated) => host.call("chat.submitAsOperator", dictated),
      },
      isEnabled: () => state.settings.dictation === true,
      onChange({ chat, state: now, error }) {
        if (now !== "failed") dictationPill.show(chat, DICTATION[now]);
        else {
          const failure = describe(error, "dictation");
          dictationPill.show(chat, { visible: true, ...failure });
        }
      },
    });
  }

  // --- lifecycle --------------------------------------------------------------

  function initialize({ hostApi, dataDir, cacheDir, settings }) {
    named = { hostApi, dataDir, cacheDir, settings };
    const { id, version, hostApi: range } = manifest;
    return { id, version, hostApi: range };
  }

  /** A refusal of the library is one of Voice. */
  function fromLibrary(use) {
    try {
      return use();
    } catch (error) {
      if (!(error instanceof library.LibraryError)) throw error;
      throw new VoiceError(error.code, error.message);
    }
  }

  /**
   * The host starts this version on a copy of the older data for this one call.
   * It keeps the original, so there is no way back from here.
   */
  function migrate({ from, to, dataDir = named.dataDir }) {
    if (active) throw new VoiceError("active", "Voice is active already");
    // The first one takes schema 1 to 2, and each next one a schema further.
    // Schemas 4 and 5 have the same files as 3. Each keeps an older Voice away
    // from settings that it does not know.
    const sameFiles = () => {};
    const steps = [
      library?.migrate1to2,
      upgrade?.migrate2to3,
      sameFiles,
      sameFiles,
    ];
    const isServed =
      Number.isInteger(from) &&
      from >= 1 &&
      from < to &&
      to === manifest.dataSchema &&
      to <= steps.length + 1 &&
      steps.slice(from - 1, to - 1).every(Boolean);
    if (!isServed) {
      const text = "Voice cannot take its data from this schema to that one";
      throw new VoiceError("unsupported_migration", text);
    }
    const data = readFolder(dataDir, "dataDir");
    for (const step of steps.slice(from - 1, to - 1)) {
      fromLibrary(() => step(data));
    }
    return { dataSchema: to };
  }

  async function activate({
    dataDir = named.dataDir,
    cacheDir = named.cacheDir,
    settings = named.settings,
  }) {
    if (active) throw new VoiceError("active", "Voice is active already");
    const data = readFolder(dataDir, "dataDir");
    // The engine can be downloaded again, so it belongs in a cache if there is
    // one. Nothing of it is written here.
    const baseDir =
      cacheDir === undefined ? data : readFolder(cacheDir, "cacheDir");
    // Data that cannot be read stops the start, before anything writes to it.
    const speakers =
      library && fromLibrary(() => library.SpeakerLibrary.open(data));
    const read = readSettings(manifest, settings === undefined ? speakers?.settings : settings);
    if (loadPlayback) {
      ({ createEngine, createSink, setup } = await loadPlayback());
      if (ending) throw new VoiceError("ending", "Voice is shutting down");
      if (active) throw new VoiceError("active", "Voice is active already");
    }
    if (setup) COMMANDS["voice-setup"] = ({ args }) => active.setup.invoke(args, active.settings);
    const state = {
      settings: read,
      baseDir,
      dataDir: data,
      speakers,
      epoch: 0,
      probes: new Map(),
      turns: new Map(),
      /** The chats that are known to be on. */
      chats: new Set(),
      /** By the number the host gave each run, and by nothing else. */
      readings: new Map(),
      /** Those that Voice starts by itself, until the host has numbered them. */
      starting: new Set(),
      input: null,
      dictation: null,
      /** What is listened to, and the number of the last one. */
      preview: null,
      previewId: 0,
      /** Resolves when the player of every one before is gone. */
      previewClosed: Promise.resolve(),
    };
    state.setup = setup?.createSetup(manifest, cacheDir, data, async (selected, replaced) => {
      if (active !== state) throw changedVoice();
      const current = state.settings.engine === selected.engine;
      if (current && replaced) await replacePlayback(state);
      if (active !== state || state.switching) throw changedVoice();
      // Only the active backend knows whether its loaded model already occupies
      // the required graphics memory. Whether a speaker can be used is not asked
      // here: setup would call that an installation that is not available. The
      // host asks `settings.check` before it saves, which says what is missing.
      const engine = current ? state.engine : makeEngine(selected, baseDir, data);
      engine.check(builtInVoice(selected));
      await engine.probe?.();
    });
    Object.assign(state, playback(read, state));
    if (expressive) {
      state.input = createInput({ baseDir, recognizer: read.recognizer });
      state.dictation = createDictation(state);
    }
    active = state;
    try {
      checkVoice(state.engine, read);
      await probe(state.engine, undefined, false);
      return { engine: { ready: true } };
    } catch (error) {
      if (!(error instanceof VoiceError)) throw error;
      // Voice still starts, so that its status and settings can be used. Every
      // attempt to speak fails with this error.
      const { code, message } = error;
      return { engine: { ready: false, code, message } };
    }
  }

  /** Ends the sound first, then the processes that make it. */
  async function release() {
    if (!active) return;
    const state = active;
    const silent = stopPreview();
    state.dictation?.cancel();
    for (const reading of allReadings()) reading.ended = true;
    for (const turn of state.turns.values()) {
      turn.answer = null;
      turn.stopped = true;
    }
    active = null;
    await Promise.all([state.setup?.close(), state.switching ?? retire(state), state.input?.close(), state.cleanup, silent]);
  }

  function end() {
    ending ??= release();
    return ending;
  }

  const LIFECYCLE = {
    initialize,
    ping: () => null,
    migrate,
    activate,
    deactivate: async () => {
      await end();
      // After the answer has been written.
      setImmediate(() => output.write("", () => exit(0)));
    },
  };
  const EVENTS = {
    "feed.closed": leaveChat,
    "feed.gap": feedGap,
    "segment.open": openSegment,
    "text.delta": addText,
    "segment.closed": (params) => {
      const found = segmentOf(params);
      if (found) {
        closeSegment(found.entry);
        if (found.turn.answer?.entry === found.entry) found.turn.answer.closed = true;
      }
    },
    "turn.started": prepareTurn,
    "turn.stopping": stopTurn,
    "turn.ended": endTurn,
    // Voice has nothing to do for these.
    "feed.state": () => null,
    "feed.reset": () => null,
    "history.changed": () => null,
  };
  const SERVED = {
    "settings.check": checkSetting,
    "settings.changed": changeSetting,
    "command.invoke": invoke,
    "chat.revoked": leaveChat,
    "chat.event": (params) => {
      if (!Object.hasOwn(EVENTS, params.kind)) {
        throw new VoiceError("unknown_event", "Voice has no such event");
      }
      return deliver(params);
    },
  };

  const host = connect({
    input,
    output,
    log,
    handle(method, params, signal) {
      if (ending && method !== "deactivate" && method !== "ping") {
        throw new VoiceError("ending", "Voice is shutting down");
      }
      if (Object.hasOwn(LIFECYCLE, method)) return LIFECYCLE[method](params);
      if (!Object.hasOwn(SERVED, method)) {
        throw new VoiceError("unknown_method", "Voice has no such method");
      }
      if (!active) throw new VoiceError("not_active", "Voice is not active");
      return SERVED[method](params, signal);
    },
    onLost: () => void end().then(() => exit(0)),
  });
}
