// Turns what the host says into speech: the chat feed goes to the turns, the
// operator's commands to the queue. The engine, the device and the pipe are
// injected.
//
// One chat has the floor. A chat gets it when a reply of it begins while nobody
// is speaking, and the Speak action always gets it. A reply that begins
// meanwhile in another chat stays silent, and the status of that chat says so.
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
const LISTENING = { visible: true, text: "Listening", tone: "neutral" };
const WRITING = { visible: true, text: "Writing it down", tone: "neutral" };
/** What the status of dictation shows. A failure shows its error. */
const DICTATION = {
  listening: LISTENING,
  hearing: LISTENING,
  writing: WRITING,
  idle: HIDDEN,
};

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
 * @param {(options: { baseDir: string, engine?: string, device?: string }) => object} options.createEngine
 *   Makes `NanoEngine`, `CloneEngine` or one like them, as the settings `engine`
 *   and `device` say. `check` throws a `VoiceError` when it cannot work.
 * @param {(options: { baseDir: string }) => { close(): Promise<void> } & import("../src/playback/playback.mjs").Sink} options.createSink
 * @param {typeof import("./library.mjs")} [options.library] Keeps the data
 *   since dataSchema 2. Voice of schema 1 saves nothing and has none.
 * @param {typeof import("./expressive.mjs")} [options.expressive] Cloned voices
 *   and dictation, which exist since 0.2.0. It needs `library`.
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
  expressive,
  createInput,
  log,
  exit,
}) {
  /** What exists between `activate` and `deactivate`. */
  let active = null;
  let ending = null;
  /** What `initialize` named: the API, and what `activate` may leave out. */
  let named = {};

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
  const { show } = speechPill;

  function showError(chat, error, { pill = speechPill, what = "speech" } = {}) {
    const known = isKnown(error);
    log(`${what} ${known ? error.code : (error?.name ?? "failed")}`);
    const text = known ? withoutPath(error.message) : "Speech failed";
    pill.show(chat, { visible: true, text, tone: "error" });
  }

  function onChange({ chat, state, error }) {
    if (!active) return;
    if (error) showError(chat, error);
    else if (state === "playing") show(chat, SPEAKING);
    else if (["spoken", "interrupted", "cancelled"].includes(state)) {
      const { utterances } = active.queue.snapshot();
      const goesOn = utterances.some((utterance) => utterance.chat === chat);
      if (!goesOn && speechPill.get(chat) === SPEAKING) show(chat, HIDDEN);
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

  /**
   * Everything the engine is told beside the text. Throws a `VoiceError` when
   * the chat has no voice for this emotion.
   */
  function voiceFor(chat, emotion) {
    const { engine, settings, speakers } = active;
    const voice = { name: settings.voice, speed: settings.speed };
    // A built-in voice has no recordings, so it speaks every emotion alike.
    if (!engine.capabilities?.clones) return { voice };
    const { resolveClip, resolveSpeech } = expressive;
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
    const entry = { bytes: 0, output: null, parts: [] };
    turn.segments.set(key, entry);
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
    if (speechPill.get(turn.chat) === BUSY) show(turn.chat, HIDDEN);
    if (outcome === "cancelled" || turn.stopped) return turn.speech.stop();
    for (const entry of turn.segments.values()) closeSegment(entry);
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
    const { queue, turns } = active;
    const { chat } = params;
    if (active.reading?.chat === chat) active.reading = null;
    for (const [key, turn] of turns) if (turn.chat === chat) turns.delete(key);
    active.dictation?.leaveChat(chat);
    speechPill.forget(chat);
    dictationPill.forget(chat);
    return queue.snapshot().chat === chat ? queue.switchChat(null) : undefined;
  }

  // --- commands ---------------------------------------------------------------

  async function speakMessage(params, signal) {
    readIds(params, "chat", "message");
    const { chat, message } = params;
    // The operator is in this chat, so nothing is dictated in another one.
    active.dictation?.switchChat(chat);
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
    const voice = voiceFor(chat, "neutral");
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
    speakWhole(speech, message, voice, Buffer.from(answer.text));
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
    active.dictation?.switchChat(chat);
    await host.call("chat.subscribe", { chat });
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

  async function useLibrary(params) {
    readIds(params, "chat");
    const { command, chat, args } = params;
    const { LIBRARY_COMMANDS, resolveClip } = expressive;
    const { engine, queue, speakers } = active;
    const answer = fromLibrary(() =>
      LIBRARY_COMMANDS[command]({ speakers, chat, resolveClip }, args),
    );
    if (command === "clip-purge" && engine.capabilities?.clones) {
      // The process may still hold what it made of the recording.
      queue.stop().catch(() => {});
      await engine.forget();
    }
    return answer;
  }

  /** A command is named after its contribution in plugin.json. */
  const COMMANDS = {
    speak: speakMessage,
    stop: stopSpeaking,
    "speak-replies": switchChat,
  };
  if (expressive) {
    COMMANDS["dictation-start"] = startDictation;
    COMMANDS["dictation-stop"] = stopDictation;
    for (const name of Object.keys(expressive.LIBRARY_COMMANDS)) {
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
    createEngine({ baseDir, engine, device });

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
      active.queue.stop().catch(() => {});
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
        stop() {
          // A message that is still being fetched must not begin either.
          state.reading = null;
          return state.queue.stop();
        },
      },
      host: {
        setDraft: (dictated) => host.call("chat.setDraft", dictated),
        submit: (dictated) => host.call("chat.submitAsOperator", dictated),
      },
      isEnabled: () => state.settings.dictation === true,
      onChange({ chat, state: now, error }) {
        if (now !== "failed") dictationPill.show(chat, DICTATION[now]);
        else showError(chat, error, { pill: dictationPill, what: "dictation" });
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
      reading: null,
      input: null,
      dictation: null,
    };
    if (expressive) {
      state.input = createInput({ baseDir, recognizer: read.recognizer });
      state.dictation = createDictation(state);
    }
    active = state;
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
    const { queue, engine, sink, input, dictation } = active;
    dictation?.cancel();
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
    "turn.stopping": stopTurn,
    "turn.ended": endTurn,
    // Voice has nothing to do for these.
    "feed.state": () => null,
    "feed.reset": () => null,
    "turn.started": () => null,
    "history.changed": () => null,
  };
  const SERVED = {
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
