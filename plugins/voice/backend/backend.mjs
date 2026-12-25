// Turns what the host says into speech: the chat feed goes to the turns, the
// operator's commands to the queue. The engine, the device and the pipe are
// injected.
//
// One chat has the floor. A chat gets it when a reply of it begins while nobody
// is speaking, and the Speak action always gets it. A reply that begins
// meanwhile in another chat stays silent, and the status of that chat says so.

import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { VoiceError } from "./errors.mjs";
import { GRAMMAR } from "./grammar.mjs";
import { connect } from "./rpc.mjs";
import { readSettings } from "./settings.mjs";
import { SpeechQueue, startTurn } from "./speech.mjs";

/** KittenTTS takes any length, but a stop waits for no longer text than this. */
const MAX_SENTENCE = 300;

const HIDDEN = { visible: false, text: "", tone: "neutral" };
const SPEAKING = { visible: true, text: "Speaking", tone: "neutral" };
const BUSY = {
  visible: true,
  text: "Another chat is being spoken",
  tone: "neutral",
};

/** From the first absolute path to the end, with what leads up to it. */
const PATH = /[\s:("']*(?:(?<![a-z])[a-z]:[\\/]|\\\\|(?<![\w.:/])\/\w).*$/is;

/**
 * What the operator reads. The answer to `activate` tells the host where a part
 * is missing. On the screen the path would show the name of their account.
 */
const withoutPath = (message) => message.replace(PATH, "") || "Speech failed";

const isId = (value) => typeof value === "string" && value !== "";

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

function readFolder(path, name) {
  check(typeof path === "string" && isAbsolute(path), `${name} must be a path`);
  const isFolder = statSync(path, { throwIfNoEntry: false })?.isDirectory();
  check(isFolder, `${name} is not a folder`);
  return path;
}

/**
 * @param {object} options
 * @param {object} options.manifest The content of plugin.json.
 * @param {(options: { baseDir: string }) => { check(): void, close(): Promise<void> } & import("../src/playback/playback.mjs").Engine} options.createEngine
 *   `check` throws a `VoiceError` when the engine cannot work.
 * @param {(options: { baseDir: string }) => { close(): Promise<void> } & import("../src/playback/playback.mjs").Sink} options.createSink
 * @param {typeof import("./library.mjs")} [options.library] Keeps the data
 *   since dataSchema 2. Voice of schema 1 saves nothing and has none.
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
  log,
  exit,
}) {
  /** What exists between `activate` and `deactivate`. */
  let active = null;
  let ending = null;
  /** What `initialize` named, for whatever `activate` leaves out. */
  let named = {};

  // --- status -----------------------------------------------------------------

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
        await host.call("ui.setState", {
          contribution: "speech",
          chat,
          ...state,
        });
      } catch (error) {
        log(`ui.setState ${error.code}`);
      }
    }
    telling = false;
  }

  function show(chat, state) {
    if (isDeepStrictEqual(shown.get(chat) ?? HIDDEN, state)) return;
    shown.set(chat, state);
    untold.set(chat, state);
    void tell();
  }

  function showError(chat, error) {
    const known = error instanceof VoiceError;
    log(`speech ${known ? error.code : (error?.name ?? "failed")}`);
    const text = known ? withoutPath(error.message) : "Speech failed";
    show(chat, { visible: true, text, tone: "error" });
  }

  function onChange({ chat, state, error }) {
    if (!active) return;
    if (error) showError(chat, error);
    else if (state === "playing") show(chat, SPEAKING);
    else if (["spoken", "interrupted", "cancelled"].includes(state)) {
      const { utterances } = active.queue.snapshot();
      const goesOn = utterances.some((utterance) => utterance.chat === chat);
      if (!goesOn && shown.get(chat) === SPEAKING) show(chat, HIDDEN);
    }
  }

  // --- turns ------------------------------------------------------------------

  const keyOf = ({ chat, turn }) => JSON.stringify([chat, turn]);
  const segmentKeyOf = ({ message, segment }) =>
    JSON.stringify([message, segment]);

  /** Gives `chat` the floor unless another chat is speaking or about to. */
  function takeFloor(chat) {
    const { queue, turns } = active;
    const { chat: holder, utterances } = queue.snapshot();
    if (holder === chat) return true;
    const holds = ({ chat, live, stopped, segments }) =>
      chat === holder && live && !stopped && segments.size > 0;
    if (utterances.length > 0 || [...turns.values()].some(holds)) {
      show(chat, BUSY);
      return false;
    }
    // A stop that fails is told by the utterance it was for.
    queue.switchChat(chat).catch(() => {});
    return true;
  }

  function turnOf(params) {
    const key = keyOf(params);
    const { queue, settings, turns } = active;
    if (!turns.has(key)) {
      const { chat } = params;
      turns.set(key, {
        chat,
        live: settings.speakMode === "live",
        speech: startTurn({
          queue,
          chat,
          grammar: GRAMMAR,
          maxLength: MAX_SENTENCE,
        }),
        segments: new Map(),
        /** The newest segment, kept until the turn ends well. */
        answer: null,
        stopped: false,
      });
    }
    return turns.get(key);
  }

  const voice = () => {
    const { voice: name, speed } = active.settings;
    return { name, speed };
  };

  function openSegment(params) {
    readIds(params, "chat", "turn", "message");
    checkSegment(params);
    // Without it a replay could pass for a live turn and be heard.
    check(typeof params.replay === "boolean", "replay must be true or false");
    if (params.replay) return;
    const turn = turnOf(params);
    const { message } = params;
    const key = segmentKeyOf(params);
    check(!turn.segments.has(key), "This segment is open already");
    const entry = { bytes: 0, output: null, parts: [] };
    turn.segments.set(key, entry);
    if (turn.live) {
      takeFloor(turn.chat);
      entry.output = turn.speech.openSegment({
        message,
        voice: voice(),
      });
    } else {
      turn.answer = { message, entry };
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
    const turn = turnOf(params);
    turn.stopped = true;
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
    if (shown.get(turn.chat) === BUSY) show(turn.chat, HIDDEN);
    if (outcome === "cancelled" || turn.stopped) return turn.speech.stop();
    for (const entry of turn.segments.values()) closeSegment(entry);
    const { answer, chat } = turn;
    if (!answer || outcome !== "completed" || !takeFloor(chat)) return;
    speakWhole(turn.speech, answer.message, Buffer.concat(answer.entry.parts));
  }

  function speakWhole(speech, message, bytes) {
    const segment = speech.openSegment({ message, voice: voice() });
    segment.write(bytes);
    segment.close();
  }

  /** The chat is switched off, or nobody knows any more how its turn goes on. */
  function leaveChat(params) {
    readIds(params, "chat");
    const { queue, turns } = active;
    const { chat } = params;
    if (active.reading?.chat === chat) active.reading = null;
    for (const [key, turn] of turns) if (turn.chat === chat) turns.delete(key);
    // The host clears the status itself, and refuses calls for this chat.
    shown.delete(chat);
    untold.delete(chat);
    return queue.snapshot().chat === chat ? queue.switchChat(null) : undefined;
  }

  // --- commands ---------------------------------------------------------------

  async function speakMessage(params, signal) {
    readIds(params, "chat", "message");
    const { chat, message } = params;
    try {
      active.engine.check();
    } catch (error) {
      if (!(error instanceof VoiceError)) throw error;
      throw new VoiceError(error.code, withoutPath(error.message));
    }
    // A stop, a newer Speak or switching the chat off takes this away.
    const reading = { chat };
    active.reading = reading;
    // The operator's click has granted this one message, for one reading.
    const answer = await host.call("chat.readMessage", { chat, message });
    if (signal.aborted || active?.reading !== reading) {
      throw new VoiceError("cancelled", "Speaking was stopped");
    }
    active.reading = null;
    if (typeof answer?.text !== "string") {
      throw new VoiceError("host_answer", "The host sent no message text");
    }
    const { queue } = active;
    // Neither promise is waited for: `interrupted` reports a failed stop.
    queue.stop().catch(() => {});
    queue.switchChat(chat).catch(() => {});
    const speech = startTurn({
      queue,
      chat,
      grammar: GRAMMAR,
      maxLength: MAX_SENTENCE,
    });
    speakWhole(speech, message, Buffer.from(answer.text));
    // What the queue still ends counts here too, so ask for this message only.
    const speaks = queue
      .snapshot()
      .utterances.some(({ state }) => state !== "playing");
    if (!speaks) {
      throw new VoiceError("nothing_to_say", "This message has nothing to say");
    }
  }

  async function stopSpeaking() {
    active.reading = null;
    await active.queue.stop({ fade: true });
  }

  /** The host has switched the chat on or off and lets Voice follow. */
  async function switchChat(params) {
    readIds(params, "chat");
    const { chat, on } = params;
    check(typeof on === "boolean", "on must be true or false");
    if (!on) return leaveChat(params);
    await host.call("chat.subscribe", { chat });
  }

  /** A command is named after its contribution in plugin.json. */
  const COMMANDS = {
    speak: speakMessage,
    stop: stopSpeaking,
    "speak-replies": switchChat,
  };

  function invoke(params, signal) {
    if (!Object.hasOwn(COMMANDS, params.command)) {
      throw new VoiceError("invalid_params", "Voice has no such command");
    }
    return COMMANDS[params.command](params, signal);
  }

  // --- lifecycle --------------------------------------------------------------

  function initialize({ dataDir, cacheDir, settings }) {
    named = { dataDir, cacheDir, settings };
    const { id, version, hostApi } = manifest;
    return { id, version, hostApi };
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
    if (!library || from !== 1 || to !== manifest.dataSchema) {
      const text = "Voice cannot take its data from this schema to that one";
      throw new VoiceError("unsupported_migration", text);
    }
    const data = readFolder(dataDir, "dataDir");
    fromLibrary(() => library.migrate1to2(data));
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
    const engine = createEngine({ baseDir });
    const sink = createSink({ baseDir });
    active = {
      settings: read,
      engine,
      sink,
      queue: new SpeechQueue({ engine, sink, onChange }),
      turns: new Map(),
      reading: null,
    };
    try {
      engine.check();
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
    const { queue, engine, sink } = active;
    active = null;
    try {
      await queue.close();
    } catch (error) {
      log(`stop ${error?.code ?? "failed"}`); // Closing the sink ends its process.
    }
    await Promise.all([engine.close(), sink.close()]);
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
    "turn.stopping": stopTurn,
    "turn.ended": endTurn,
    // Voice has nothing to do for these.
    "feed.state": () => null,
    "feed.reset": () => null,
    "turn.started": () => null,
    "history.changed": () => null,
  };
  const SERVED = {
    "settings.changed": ({ key, value }) => {
      active.settings = readSettings(manifest, {
        ...active.settings,
        [key]: value,
      });
    },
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
