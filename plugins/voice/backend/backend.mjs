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

import { statSync } from "node:fs";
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
  text: "Loading the voice, up to 30 seconds",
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
 * @param {(options: { baseDir: string, engine?: string, device?: string, log: (code: string) => void }) => object} options.createEngine
 *   Makes `QwenEngine`, `SileroEngine`, `NanoEngine`, `CloneEngine` or one like
 *   them, as the settings `engine` and `device` say. `check` gets the built-in
 *   voice that is chosen, and throws a `VoiceError` when it cannot speak with it.
 *   One that has to load a model first also has `probe`, `prepare` and `isWarm`.
 *   One with `capabilities.clones` speaks with a recording of the library and
 *   has `forget`. When only some of its voices do, `usesSpeaker` says which.
 * @param {(options: { baseDir: string }) => { close(): Promise<void> } & import("../src/playback/playback.mjs").Sink} options.createSink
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
  createEngine,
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
    await speech.stopMessage(message, options);
  }

  /** Ends everything that is or would be spoken. What begins later is heard. */
  function silenceAll(options) {
    for (const reading of allReadings()) quietly(endReading(reading));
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
      starting.delete(reading);
      reading.ended = true;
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

  const isHeard = ({ speech }) => speech !== null;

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
        ({ message }) => !isSilenced(turn, message),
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
    if (params.replay === true || !isFloorFree(params.chat)) return;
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
        stopped: false,
        /** The messages that were stopped one by one. */
        silenced: new Set(),
        over: false,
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
    const turn = turnOf(params);
    const { message } = params;
    const key = segmentKeyOf(params);
    check(!turn.segments.has(key), "This segment is open already");
    const entry = { message, bytes: 0, output: null, parts: [] };
    turn.segments.set(key, entry);
    if (isSilenced(turn, message)) {
      closeSegment(entry);
      return;
    }
    completeReadings(turn, (reading) => reading.message !== message);
    if (turn.live) {
      const hasFloor = takeFloor(turn.chat);
      let voice;
      try {
        voice = voiceFor(turn.chat, emotion);
      } catch (error) {
        closeSegment(entry); // What comes of it is not spoken.
        if (hasFloor) showError(turn.chat, error);
        return;
      }
      entry.output = turn.speech.openSegment({ message, voice });
    } else {
      turn.answer = { message, entry, emotion };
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
    if (entry.output) entry.output.write(bytes);
    else entry.parts.push(bytes);
  }

  function closeSegment(entry) {
    if (entry.closed) return;
    entry.closed = true;
    entry.output?.close();
  }

  function loseText(turn, entry) {
    closeSegment(entry);
    if (turn.answer?.entry === entry) turn.answer = null;
    // Nobody waits for the rest of what was stopped.
    if (isSilenced(turn, entry.message)) return;
    const text = "Part of the reply did not arrive and is not spoken";
    showError(turn.chat, new VoiceError("feed_gap", text));
  }

  function feedGap(params) {
    readIds(params, "chat", "turn");
    const turn = active.turns.get(keyOf(params));
    for (const entry of turn?.segments.values() ?? []) {
      if (!entry.closed) loseText(turn, entry);
    }
  }

  function stopTurn(params) {
    readIds(params, "chat", "turn");
    if (params.replay === true) return;
    return silenceTurn(turnOf(params));
  }

  function silenceTurn(turn) {
    turn.stopped = true;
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
    active.turns.delete(key);
    if (speechPill.get(turn.chat) === BUSY) show(turn.chat, HIDDEN);
    if (outcome === "cancelled" || turn.stopped) return silenceTurn(turn);
    for (const entry of turn.segments.values()) closeSegment(entry);
    turn.over = true;
    completeReadings(turn);
    const { answer, chat } = turn;
    if (!answer || outcome !== "completed" || !takeFloor(chat)) return;
    let voice;
    try {
      voice = voiceFor(chat, answer.emotion);
    } catch (error) {
      showError(chat, error);
      return;
    }
    const bytes = Buffer.concat(answer.entry.parts);
    speakWhole(turn.speech, answer.message, voice, bytes);
  }

  function speakWhole(speech, message, voice, bytes) {
    const segment = speech.openSegment({ message, voice });
    segment.write(bytes);
    segment.close();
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

  /** A line for each voice type: whether it could speak now, or why not. */
  async function tellStatus(_params, signal) {
    const { settings, baseDir } = active;
    const [{ fields }] = manifest.contributes["settings.schema"];
    const { options } = fields.find(({ key }) => key === "engine");
    const lines = [];
    for (const { value, label } of options) {
      const asked = { ...settings, engine: value };
      const isUsed = value === settings.engine;
      const engine = isUsed ? active.engine : makeEngine(asked, baseDir);
      const state = await stateOf(engine, asked, signal);
      lines.push(`${label}: ${state}`);
      if (engine.summary) lines.push(engine.summary);
    }
    return lines;
  }

  async function stateOf(engine, settings, signal) {
    try {
      checkVoice(engine, settings);
      const details = await engine.probe?.({ signal });
      return details ? `Ready. ${details}` : "Ready.";
    } catch (error) {
      if (!(error instanceof VoiceError)) throw error;
      return withoutPath(error.message);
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
    // The operator is in this chat, so nothing is dictated in another one.
    active.dictation?.switchChat(chat);
    checkEngine();
    // A newer click takes the place of one that is still being fetched, and of
    // an older run of its own message.
    for (const other of allReadings()) {
      const isSame = other.chat === chat && other.message === message;
      if (!isHeard(other) || isSame) quietly(endReading(other));
    }
    const { queue, readings } = active;
    const run = isNumbered ? { generation } : {};
    const reading = createReading({ chat, message, complete: true, ...run });
    // An older host gives no number, and nobody asks for this one.
    if (!isNumbered) reading.generation = Symbol("run");
    readings.set(reading.generation, reading);
    try {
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
      for (const other of allReadings()) {
        if (other !== reading) quietly(endReading(other));
      }
      // What an older package reads by itself is on no list.
      if (!isNumbered) quietly(queue.stop());
      quietly(queue.switchChat(chat));
      let release;
      reading.speech = startTurn({
        queue,
        chat,
        grammar: GRAMMAR,
        maxLength: MAX_SENTENCE,
        onReady: (_message, go) => {
          release = go;
        },
      });
      speakWhole(reading.speech, message, voice, Buffer.from(answer.text));
      if (!release) {
        const text = "This message has nothing to say";
        throw new VoiceError("nothing_to_say", text);
      }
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
      readings.delete(reading.generation);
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
    const { engine, speakers } = active;
    const answer = fromLibrary(() =>
      LIBRARY_COMMANDS[command]({ speakers, chat, resolveClip }, args),
    );
    if (command === "clip-purge" && engine.capabilities?.clones) {
      // The process may still hold what it made of the recording.
      quietly(silenceAll());
      await engine.forget();
    }
    return answer;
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

  function invoke(params, signal) {
    if (!Object.hasOwn(COMMANDS, params.command)) {
      throw new VoiceError("invalid_params", "Voice has no such command");
    }
    return COMMANDS[params.command](params, signal);
  }

  // --- settings ---------------------------------------------------------------

  /** Ends a process that is not needed any more. Nobody waits for it. */
  const drop = (part) =>
    part.close().catch((error) => log(`close ${error?.code ?? "failed"}`));

  const makeEngine = ({ engine, device }, baseDir) =>
    createEngine({ baseDir, engine, device, log });

  /**
   * Whether Voice could speak with this setting right now. It changes nothing:
   * the host saves the value only after a yes, and then tells it.
   */
  async function checkSetting({ key, value }, signal) {
    const { settings: before, baseDir } = active;
    const settings = readSettings(manifest, { ...before, [key]: value });
    const voice = builtInVoice(settings);
    const isSame = settings.engine === before.engine;
    if (isSame && voice.name === builtInVoice(before).name) return;
    // Making an engine starts nothing, so one that is only asked needs no close.
    const engine = isSame ? active.engine : makeEngine(settings, baseDir);
    try {
      checkVoice(engine, settings);
      await engine.probe?.({ signal });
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
      // Two engines at once may not fit into the memory, and what waits was
      // made for the old one.
      quietly(silenceAll());
      void drop(active.engine);
      active.engine = makeEngine(settings, active.baseDir);
    }
    if (!active.dictation) return;
    if (changed("dictation") && !settings.dictation) active.dictation.cancel();
    if (changed("recognizer")) {
      active.dictation.cancel();
      void drop(active.input);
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

  function activate({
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
    const read = readSettings(manifest, settings ?? speakers?.settings);
    const engine = makeEngine(read, baseDir);
    const sink = createSink({ baseDir });
    const state = {
      settings: read,
      baseDir,
      speakers,
      engine,
      sink,
      queue: new SpeechQueue({
        // What `voiceFor` returned goes to the engine beside the text.
        engine: {
          synthesize: ({ text, voice }, options) =>
            state.engine.synthesize({ text, ...voice }, options),
        },
        sink,
        onChange,
      }),
      turns: new Map(),
      /** The chats that are known to be on. */
      chats: new Set(),
      /** By the number the host gave each run, and by nothing else. */
      readings: new Map(),
      /** Those that Voice starts by itself, until the host has numbered them. */
      starting: new Set(),
      input: null,
      dictation: null,
    };
    if (expressive) {
      state.input = createInput({ baseDir, recognizer: read.recognizer });
      state.dictation = createDictation(state);
    }
    active = state;
    try {
      checkVoice(engine, read);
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
    const { queue, engine, sink, input, dictation } = active;
    dictation?.cancel();
    // The host drops every run with the process, so nothing is told any more.
    for (const reading of allReadings()) reading.ended = true;
    active = null;
    try {
      await queue.close();
    } catch (error) {
      log(`stop ${error?.code ?? "failed"}`); // Closing the sink ends its process.
    }
    await Promise.all([engine.close(), sink.close(), input?.close()]);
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
      if (found) closeSegment(found.entry);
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
      return EVENTS[params.kind](params);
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
