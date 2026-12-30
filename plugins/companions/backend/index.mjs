// The plugin's process. It uses JSON-RPC 2.0 with the host over stdio, one
// message in a line, and keeps to the shapes that the host reads:
//
//   host -> plugin   initialize { hostApi, dataDir, cacheDir, settings }, of
//                    which the last two can be missing, activate {}, ping,
//                    deactivate, command.invoke { command, chat, args } and,
//                    for the switch of a chat, { command, chat, on }. A
//                    command that no chat is open for has no chat, or ""
//   host's notices   chat.event { chat, kind, ... }, chat.revoked { chat },
//                    settings.changed { key, value }. None is answered.
//   plugin -> host   chat.subscribe { chat }, chat.unsubscribe { chat },
//                    chat.readTurn { chat, turn },
//                    ui.setState { contribution, chat, visible, text, tone }
//   since API 1.2    context.bind { chat }, context.release { chat },
//                    context.set { chat, blocks: [{ label, text,
//                    allowedAccounts }], allowedAccounts }. A block names
//                    accounts only when not every one may receive it. The pack
//                    names all that the operator allowed, if any, also while no
//                    block does: so the host can tell of a mismatch before
//                    there is anything to withhold. The answer to bind can
//                    have { provider, account }, and the one to set
//                    { matchedCurrentAccount, currentProvider, currentAccount },
//                    chat.turns { chat, limit, before }, chat.send { chat, text },
//                    notify.show { text }
//   guarded delivery chat.sendGuard { chat }, chat.send { chat, text, guard }
//                    returns { accepted, attemptId, turn } at admission.
//
// The feed says that a turn ended, and not what was said in it. So the plugin
// answers the event and then reads the whole turn, as an exchange of the ledger.
// A replayed event reads it again, and the ledger holds it once.
//
// Under API 1.2 the plugin keeps the history of every chat that is on and has a
// companion. It binds the chat and hands the host a context pack, which stands
// before each prompt until another one replaces it. So whatever changes what the
// companion knows or is, sends a new pack. An older host is asked for none of it.
//
// Everything but that read, the packs and the few commands that need the host is
// done before the next message is looked at. What goes wrong there shows in the
// chat's status, because nobody waits for it.
//
// Nothing that was said goes into an error or to stderr.
//
// Provisional: the host has not fixed what feed.state and chat.readTurn carry
// yet. That is read here and nowhere else.

import { readFileSync } from "node:fs";

import { stopInitiative } from "../src/initiative/initiative.mjs";
import { createJobs } from "./jobs.mjs";
import { migrate } from "./migrate.mjs";
import { runCommand } from "./commands.mjs";
import {
  allowedAccountsOf,
  buildPack,
  companionOf,
  MAX_PACK_BYTES,
  presenceKey,
  profileOf,
} from "./context-pack.mjs";
import { reachOut } from "./outreach.mjs";
import { CompanionStore } from "./store.mjs";

/** The host stops a backend that sends a longer line. */
const MAX_SENT_BYTES = 256 * 1024;
const MAX_LINE_CHARS = 16 * 1024 * 1024;

const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const REFUSED = -32000;

const MESSAGES = {
  unknown_method: "The plugin has no such method.",
  invalid_params: "The params do not fit the method.",
  not_initialized: "The plugin was not initialized.",
  not_active: "The plugin is not active.",
  already_active: "The plugin is active already.",
  too_large: "The answer is longer than the host takes.",
  internal: "The plugin failed.",
  cancelled: "The command was cancelled.",
};

class RpcError extends Error {
  constructor(code, details = {}) {
    super(MESSAGES[code]);
    this.name = "RpcError";
    this.code = code;
    this.details = details;
  }
}

const manifest = JSON.parse(
  readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
);
const [contextBytes] = manifest.contributes["settings.schema"][0].fields;
const [{ id: STATUS }] = manifest.contributes["chat.status"];
const [{ id: SWITCH }] = manifest.contributes["chat.toggle"];

/** The host refuses a status that is longer. */
const MAX_STATUS_CHARS = 120;
const HIDDEN = { visible: false, text: "", tone: "neutral" };

/** The whole set of settings. What `value` leaves out has its default. */
function readSettings(value = {}) {
  if (!isObject(value))
    throw new RpcError("invalid_params", { field: "settings" });
  const {
    contextBytes: bytes = contextBytes.default,
    initiativePollSeconds = 60,
    autoSleepInQuietHours = false,
    ...unknown
  } = value;
  const [field] = Object.keys(unknown);
  if (field !== undefined) throw new RpcError("invalid_params", { field });
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < contextBytes.min ||
    bytes > contextBytes.max
  ) {
    throw new RpcError("invalid_params", { field: "contextBytes" });
  }
  if (
    !Number.isInteger(initiativePollSeconds) ||
    initiativePollSeconds < 15 ||
    initiativePollSeconds > 3600
  ) {
    throw new RpcError("invalid_params", { field: "initiativePollSeconds" });
  }
  if (typeof autoSleepInQuietHours !== "boolean") {
    throw new RpcError("invalid_params", { field: "autoSleepInQuietHours" });
  }
  return { contextBytes: bytes, initiativePollSeconds, autoSleepInQuietHours };
}

const isObject = (value) =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function readText(params, field) {
  const value = params[field];
  if (typeof value !== "string" || value === "") {
    throw new RpcError("invalid_params", { field });
  }
  return value;
}

const OWN_ERRORS = [
  "RpcError",
  "CommandError",
  "StoreError",
  "IdentityError",
  "LedgerError",
  "MemoryError",
  "Refusal",
];

/** An error of another kind can quote what it failed on, so it is only named. */
function toError(error) {
  if (!OWN_ERRORS.includes(error?.name)) {
    note("internal", error?.name);
    return toError(new RpcError("internal"));
  }
  const code = error.code.replaceAll("-", "_");
  const { companionId, lineage, turn, messageId } = error;
  const number =
    { unknown_method: METHOD_NOT_FOUND, invalid_params: INVALID_PARAMS }[
      code
    ] ?? REFUSED;
  return {
    code: number,
    message: error.message,
    data: {
      code,
      ...error.details,
      ...(companionId && { companion: companionId }),
      ...(lineage && { lineage, turn, messageId }),
    },
  };
}

/** For whoever runs the plugin by hand. The host does not keep it. */
function note(what, detail = "") {
  process.stderr.write(`companions: ${what} ${detail}\n`);
}

function send(message) {
  const line = JSON.stringify({ jsonrpc: "2.0", ...message });
  if (Buffer.byteLength(line, "utf8") + 1 > MAX_SENT_BYTES) return false;
  process.stdout.write(`${line}\n`);
  return true;
}

function answer(id, outcome) {
  if (!send({ id, ...outcome })) {
    send({ id, error: toError(new RpcError("too_large")) });
  }
}

/** The calls to the host that it has not answered, by their id. */
const sent = new Map();
let lastCall = 0;

function fitsCall(method, params) {
  const line = JSON.stringify({ jsonrpc: "2.0", id: lastCall + 1, method, params });
  return Buffer.byteLength(line) + 1 <= MAX_SENT_BYTES;
}

function call(method, params) {
  return new Promise((resolve, reject) => {
    lastCall += 1;
    const id = lastCall;
    const timer = method === "chat.sendGuard" && setTimeout(() => {
      if (sent.delete(id)) reject(new RpcError("guard_required"));
    }, 5000);
    sent.set(id, { resolve, reject, timer });
    if (!send({ id: lastCall, method, params })) {
      sent.delete(id);
      if (timer) clearTimeout(timer);
      reject(new RpcError("too_large"));
    }
  });
}

/** The host's own word for a refusal. */
const refusalOf = (error) =>
  String(error?.data?.code ?? error?.code ?? "unknown").slice(0, 40);

/** What `initialize` named, for an `activate` that names nothing. */
let named = null;
/** @type {CompanionStore | null} */
let store = null;
let settings = readSettings();
let jobs;
let timer;
let contextTimer;
const presenceKeys = new Map();

function checkPresence() {
  const now = Date.now();
  for (const [chat, previous] of presenceKeys) {
    const id = companionOf(store, chat);
    if (id && presenceKey(store, id, now) !== previous) {
      updateContexts();
      return;
    }
  }
}

function schedule() {
  clearInterval(timer);
  clearInterval(contextTimer);
  if (manifest.dataSchema < 2) return;
  const ms = Number(
    process.env.COMPANIONS_TICK_MS ?? settings.initiativePollSeconds * 1000,
  );
  if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2_147_483_647) {
    throw new RpcError("invalid_params", { field: "COMPANIONS_TICK_MS" });
  }
  if (manifest.dataSchema >= 3 && offers(KEEP)) {
    const interval = process.env.COMPANIONS_TICK_MS
      ? Math.min(ms, 60000)
      : 60000;
    contextTimer = setInterval(checkPresence, interval);
    contextTimer.unref();
  }
  if (!offers("chat.send")) return;
  timer = setInterval(() => jobs.tick(settings.autoSleepInQuietHours), ms);
  timer.unref();
}

const scopes = new Map();
const releasing = new Set();
const refresh = new Set();

function grantFor(chat, id) {
  const generation = grants.get(chat);
  const owner = store;
  return () => owner && store === owner && grants.get(chat) === generation &&
    open.has(chat) && wantsFeed(chat) && companionOf(store, chat) === id;
}

/** The chats whose feed is open or asked for, each with a mark of its own. */
const subscribed = new Map();
/** Where the operator last put the switch of a chat, while this process runs. */
const switches = new Map();
/** Rises when a chat is switched off, so that a read begun before is dropped. */
const grants = new Map();
/** What the status of a chat shows. */
const shown = new Map();
/** Turns are read one at a time: the host limits the open calls. */
let reading = Promise.resolve();

/** The host API that both sides speak, as [major, minor]. */
let api = [1, 0];
/** The chats whose feed the host has opened, so they are on. */
const open = new Set();
/** The chats this plugin keeps, each with the pack that the host has. */
const kept = new Map();
const binding = new Set();
/** What the host last said of the account of a chat that is kept, by chat. */
const accounts = new Map();
/** Tail of the serialized context operations for each chat. */
const updating = new Map();
/** The chats whose history the host did not let the plugin keep. */
const contextFailed = new Set();

/** Whether the host has what a permission of API 1.2 opens. */
const offers = (permission) =>
  api[0] === 1 && api[1] >= 2 && manifest.permissions.includes(permission);
const KEEP = "chat.history:read";

function readApi(value = "1.0") {
  const [, major, minor] = /^(\d+)\.(\d+)$/.exec(value) ?? [];
  if (major === undefined) {
    throw new RpcError("invalid_params", { field: "hostApi" });
  }
  return [Number(major), Number(minor)];
}

function active() {
  if (!store) throw new RpcError("not_active");
  return store;
}

function showStatus(chat, state) {
  const text = JSON.stringify(state);
  if ((shown.get(chat) ?? JSON.stringify(HIDDEN)) === text) return;
  shown.set(chat, text);
  const params = { contribution: STATUS, chat, ...state };
  call("ui.setState", params).catch((error) => {
    shown.delete(chat);
    note("ui.setState refused:", refusalOf(error));
  });
}

/** Text on one line, cut to so many characters. */
function clip(text, room) {
  const chars = [...text.replace(/\p{Cc}+/gu, " ").trim()];
  if (chars.length <= room) return chars.join("");
  return `${chars.slice(0, room - 1).join("")}…`;
}

/** The account in words, or "" when the host did not name it. */
const describeAccount = ({ provider, account }, room) =>
  [
    provider && clip(provider, room.provider),
    account && `account "${clip(account, room.account)}"`,
  ]
    .filter(Boolean)
    .join(" ");

/** What the status says when the account of the chat was not allowed. */
function describeWithheld(name, current) {
  const who = describeAccount(current, { provider: 16, account: 32 });
  const rest = `: memories withheld, allow ${who ? `${who} for` : "the account of"} this chat`;
  return `${clip(name, MAX_STATUS_CHARS - [...rest].length)}${rest}`;
}

/**
 * Keeps what the host says of the account of a chat. An older host says nothing,
 * and then nothing is withheld as far as anybody knows.
 */
function noteAccount(chat, { provider, account, matched }) {
  const known = accounts.get(chat);
  const from = { provider, account };
  const next = {
    provider: typeof from.provider === "string" ? from.provider : "",
    account: typeof from.account === "string" ? from.account : "",
    isWithheld: matched === false,
    matched: matched === true,
  };
  accounts.set(chat, next);
  if (next.isWithheld || known?.isWithheld) showCompanion(chat);
}

function showCompanion(chat) {
  // The host's answer can come after deactivate.
  if (!store) return;
  if (releasing.has(chat))
    return showStatus(chat, { visible: true, text: "Context cleanup pending. Refresh to retry.", tone: "error" });
  const id = companionOf(store, chat);
  if (!id) return showStatus(chat, HIDDEN);
  const { name } = profileOf(store, id);
  try {
    allowedAccountsOf(store, id);
  } catch {
    return showStatus(chat, {
      visible: true,
      text: "Memories withheld. Remove excess account grants or shorten labels to 128 characters.",
      tone: "error",
    });
  }
  if (contextFailed.has(chat)) {
    return showStatus(chat, {
      visible: true,
      text: `${name} cannot add its memories to this chat`,
      tone: "error",
    });
  }
  let text = name;
  if (offers(KEEP) && !store.index.companions.find((one) => one.id === id).disclosures.length) {
    text = `${name}: allow an account to share memories`;
  } else if (accounts.get(chat)?.isWithheld) {
    text = describeWithheld(name, accounts.get(chat));
  }
  showStatus(chat, { visible: true, text, tone: "neutral" });
}

/** Whether the plugin is to keep the history of a chat now. */
const wantsContext = (chat) =>
  store !== null &&
  open.has(chat) &&
  wantsFeed(chat) &&
  companionOf(store, chat) !== undefined;

/** Serialize every bind, pack swap, account probe and release for a chat. */
function writeContext(chat, operation) {
  const done = (updating.get(chat) ?? Promise.resolve()).then(operation);
  const settled = done.catch(() => {}).finally(() => {
    if (updating.get(chat) === settled) updating.delete(chat);
  });
  updating.set(chat, settled);
  return done;
}

async function release(chat) {
  if (!kept.has(chat)) {
    releasing.delete(chat);
    return;
  }
  const generation = grants.get(chat);
  releasing.add(chat);
  try {
    await call("context.release", { chat });
    if (generation !== grants.get(chat)) return;
    releasing.delete(chat);
    kept.delete(chat);
    accounts.delete(chat);
    presenceKeys.delete(chat);
    showCompanion(chat);
  } catch (error) {
    if (releasing.has(chat)) showCompanion(chat);
    throw error;
  }
}

async function install(chat, params, current, force) {
  if (!current()) throw new RpcError("cancelled");
  if (!kept.has(chat)) {
    binding.add(chat);
    try {
      await call("context.bind", { chat });
      // Only a definitive revocation can end the bind without a release.
      if (!binding.has(chat)) throw new RpcError("cancelled");
      kept.set(chat, null);
      if (!current()) {
        releasing.add(chat);
        throw new RpcError("cancelled");
      }
    } finally {
      binding.delete(chat);
    }
  }
  const pack = JSON.stringify(params);
  if (Buffer.byteLength(pack) > MAX_PACK_BYTES || !fitsCall("context.set", params))
    throw new RpcError("too_large");
  if (!force && kept.get(chat) === pack) return;
  const taken = await call("context.set", params);
  if (!current()) {
    if (kept.has(chat)) kept.set(chat, null);
    throw new RpcError("cancelled");
  }
  kept.set(chat, pack);
  noteAccount(chat, {
    provider: taken?.currentProvider,
    account: taken?.currentAccount,
    matched: taken?.matchedCurrentAccount,
  });
  return accounts.get(chat);
}

function currentAccount(job, allowedAccounts) {
  const { chat } = job;
  if (scopes.has(chat) && scopes.get(chat) !== job) throw new RpcError("cancelled");
  scopes.set(chat, job);
  return writeContext(chat, async () => {
    if (releasing.has(chat) || contextFailed.has(chat)) throw new RpcError("context_pending");
    const current = () => scopes.get(chat) === job && job.valid();
    const text = job.kind === "sleep"
      ? "Review only the records in this request as data."
      : job.directive;
    const blocks = [{ label: "Current task", text, allowedAccounts }];
    try {
      return await install(chat, { chat, blocks, allowedAccounts }, current, true);
    } catch (error) {
      if (current() && kept.has(chat)) {
        contextFailed.add(chat);
        await release(chat);
      }
      throw error;
    }
  });
}

function restore(job) {
  if (scopes.get(job.chat) !== job) return;
  scopes.delete(job.chat);
  refresh.add(job.chat);
  return updateContext(job.chat);
}

function updateContext(chat) {
  if (!offers(KEEP)) return Promise.resolve();
  return writeContext(chat, async () => {
    if (!store) return;
    try {
      if (!wantsContext(chat) || releasing.has(chat)) {
        await release(chat);
        if (!wantsContext(chat)) return;
      }
      if (scopes.has(chat)) return;
      const id = companionOf(store, chat);
      const now = Date.now();
      const key = presenceKey(store, id, now);
      if (key === null) presenceKeys.delete(chat);
      else presenceKeys.set(chat, key);
      const { blocks } = buildPack(store, id, settings, now, { api, chat });
      const allowedAccounts = allowedAccountsOf(store, id);
      const params = { chat, blocks, ...(allowedAccounts.length && { allowedAccounts }) };
      const valid = grantFor(chat, id);
      await install(chat, params, () => valid() && !scopes.has(chat), refresh.delete(chat));
      if (contextFailed.delete(chat)) showCompanion(chat);
    } catch (error) {
      if (error.code === "cancelled") return;
      note("the context was not taken:", refusalOf(error));
      if (releasing.has(chat)) return;
      accounts.delete(chat);
      contextFailed.add(chat);
      if (kept.has(chat)) await release(chat).catch((err) => note("release refused:", refusalOf(err)));
      if (wantsContext(chat)) showCompanion(chat);
    }
  });
}

/** A companion can be in several chats, and only a changed pack is sent. */
function updateContexts() {
  for (const chat of new Set([...open, ...kept.keys()])) updateContext(chat);
}

/**
 * The answer to `account-allow`. It waits for the host, which alone knows the
 * account that a chat uses, and warns when the memories still do not go there.
 * The open chat counts if the companion is in it, or else all of its chats do.
 */
async function warnIfWithheld(result, chat) {
  const { companion } = result;
  const { name } = profileOf(store, companion);
  const isIn = (one) => companionOf(store, one) === companion;
  const asked = isIn(chat)
    ? [chat]
    : store.index.chats.map((bound) => bound.chat).filter(isIn);
  for (const one of asked) {
    // The chat can use another account since the host took the same pack.
    refresh.add(one);
  }
  await Promise.all(asked.map(updateContext));
  const found = asked.find((one) => accounts.get(one)?.isWithheld);
  if (found === undefined) return result;
  const who = describeAccount(accounts.get(found), {
    provider: 128,
    account: 128,
  });
  const place = found === chat ? "this chat" : `another chat with ${name}`;
  return {
    ...result,
    warning: `The account was allowed, but ${place} uses ${who || "another account"}. ${name}'s memories stay withheld there until you allow that account too.`,
  };
}

/** The switch decides. A chat whose switch was not told counts when bound. */
const wantsFeed = (chat) =>
  switches.get(chat) ?? companionOf(store, chat) !== undefined;

/**
 * Opens the feed of every chat that wants one. A chat that is switched off
 * is refused, and so is any chat until the host serves the plugin. The host
 * pings, and a command in a chat proves that it is on, so both ask again.
 */
function subscribe() {
  const bound = store.index.chats.map(({ chat }) => chat);
  for (const chat of new Set([...bound, ...switches.keys()])) {
    if (subscribed.has(chat) || !wantsFeed(chat)) continue;
    const feed = Symbol(chat);
    subscribed.set(chat, feed);
    // The answer can come after the chat was switched off, or on once more.
    const isCurrent = () => subscribed.get(chat) === feed;
    call("chat.subscribe", { chat }).then(
      () => {
        if (!isCurrent()) return;
        open.add(chat);
        showCompanion(chat);
        updateContext(chat);
      },
      (error) => {
        if (isCurrent()) subscribed.delete(chat);
        note("chat.subscribe refused:", refusalOf(error));
      },
    );
  }
}

/** The feed of a chat is over, and with it what the plugin keeps of the chat. */
function closeFeed(chat) {
  if (open.has(chat) || subscribed.has(chat)) endGrant(chat);
  open.delete(chat);
  jobs?.cancel(chat);
  updateContext(chat);
  return subscribed.delete(chat);
}

function unsubscribe(chat) {
  if (!closeFeed(chat)) return;
  call("chat.unsubscribe", { chat }).catch((error) =>
    note("chat.unsubscribe refused:", refusalOf(error)),
  );
}

/** Brings the feed and the status of a chat in line with what is wanted. */
function follow(chat) {
  subscribe();
  updateContexts();
  if (chat === undefined) return;
  if (wantsFeed(chat)) return showCompanion(chat);
  if (!releasing.has(chat)) showStatus(chat, HIDDEN);
  unsubscribe(chat);
}

/** Drops the reads of a chat that have begun. */
function endGrant(chat) {
  grants.set(chat, (grants.get(chat) ?? 0) + 1);
}

/** The operator switched the chat on or off. The binding stays either way. */
function switchChat(params) {
  const chat = readText(params, "chat");
  const { on } = params;
  if (typeof on !== "boolean") {
    throw new RpcError("invalid_params", { field: "on" });
  }
  switches.set(chat, on);
  if (!on) {
    jobs.cancel(chat);
    endGrant(chat);
  }
  return null;
}

/** Reads a turn that ended, or changed since, and records it. */
function readTurn(chat, turn, live = false) {
  const companion = companionOf(store, chat);
  if (!companion || !wantsFeed(chat)) return;
  const isCurrent = grantFor(chat, companion);
  // An end event may beat the send reply. Wait only in the affected chat.
  const admission = scopes.get(chat)?.admission;
  if (admission) {
    const resume = () => {
      if (isCurrent()) readTurn(chat, turn, live);
    };
    admission.then(resume, resume);
    return;
  }
  reading = reading.then(async () => {
    if (!isCurrent()) return;
    try {
      const exchange = await call("chat.readTurn", { chat, turn }).catch(
        (error) => {
          // No safe way to correlate the unread reply. Do not leave the chat busy.
          if (live && isCurrent()) jobs.cancel(chat);
          throw error;
        },
      );
      if (!isCurrent()) return;
      if (exchange.turn !== turn) throw new RpcError("invalid_params");
      const entry = await jobs.capture(chat, companion, exchange, live);
      if (!isCurrent() || !entry) return;
      const history = store.history(companion).record([entry]);
      store.saveHistory(companion, history);
      showCompanion(chat);
      updateContexts();
    } catch (error) {
      if (!isCurrent()) return;
      const code = OWN_ERRORS.includes(error?.name)
        ? toError(error).data.code
        : refusalOf(error);
      note("a turn was not recorded:", code);
      showStatus(chat, {
        visible: true,
        text:
          code === "store_failed"
            ? "The last turn was not saved: the plugin cannot write its files"
            : "The companion could not save the last turn",
        tone: "error",
      });
    }
  });
}

/** The events of a chat feed that matter here, by their `kind`. */
const EVENTS = {
  /** The first event of a feed. The last turn may have ended unseen. */
  "feed.state"(chat, { lastEnded }) {
    if (lastEnded) readTurn(chat, readText(lastEnded, "turn"));
  },

  "turn.ended"(chat, params) {
    readTurn(chat, readText(params, "turn"), !params.replay);
  },

  /** A message was edited or removed. */
  "history.changed"(chat, params) {
    readTurn(chat, readText(params, "turn"));
  },

  /**
   * Somebody pressed Stop: the companion does not speak first until the operator
   * writes again. A replay tells of an old one, which the ledger knows.
   */
  "turn.stopping"(chat, { replay }) {
    const companion = companionOf(store, chat);
    if (!companion || replay === true) return;
    jobs.cancel(chat);
    const { initiative } = store.autonomy(companion);
    store.saveAutonomy(companion, {
      initiative: stopInitiative(initiative, { now: Date.now() }),
    });
  },

  "feed.closed"(chat) {
    closeFeed(chat);
  },
};

const METHODS = {
  initialize({ hostApi: agreed, dataDir, settings: given }) {
    api = readApi(agreed);
    named = { dataDir, settings: given };
    const { id, version, hostApi } = manifest;
    return { id, version, hostApi };
  },

  migrate(params) {
    return migrate(
      { dataDir: named?.dataDir, ...params },
      manifest.dataSchema,
      !!store,
    );
  },

  activate(params) {
    if (!named) throw new RpcError("not_initialized");
    if (store) throw new RpcError("already_active");
    const { dataDir = named.dataDir, settings: given = named.settings } =
      params;
    const next = readSettings(given);
    store = CompanionStore.open(readText({ dataDir }, "dataDir"));
    settings = next;
    jobs = createJobs({
      store,
      offers,
      open,
      call,
      currentAccount,
      grantFor,
      restore,
      fitsCall,
      codeOf: refusalOf,
      note,
      context: () => ({
        store,
        api,
        settings,
        limits: contextBytes,
        now: Date.now(),
      }),
    });
    schedule();
    return { active: true };
  },

  ping() {
    if (store) setImmediate(() => {
      if (!store) return;
      subscribe();
      for (const chat of releasing) if (!updating.has(chat)) updateContext(chat);
    });
    return { active: store !== null };
  },

  deactivate() {
    clearInterval(timer);
    clearInterval(contextTimer);
    presenceKeys.clear();
    jobs?.close();
    store = null;
    // Nothing keeps the process now but the pipe. The answer still goes out.
    setImmediate(() => process.stdin.destroy());
    return { active: false };
  },

  "settings.check"(params) {
    active();
    const key = readText(params, "key");
    const { value } = params;
    // Left out, it would pass for a wish to have the default.
    if (value === undefined) {
      throw new RpcError("invalid_params", { field: "value" });
    }
    readSettings({ ...settings, [key]: value });
    return {};
  },

  "settings.changed"(params) {
    METHODS["settings.check"](params);
    const { key, value } = params;
    settings = readSettings({ ...settings, [key]: value });
    if (key === "initiativePollSeconds") schedule();
    updateContexts();
    return {};
  },

  /** The binding stays: switched on again, the chat goes on with it. */
  "chat.revoked"(params) {
    active();
    const chat = readText(params, "chat");
    binding.delete(chat);
    kept.delete(chat);
    accounts.delete(chat);
    releasing.delete(chat);
    presenceKeys.delete(chat);
    contextFailed.delete(chat);
    switches.delete(chat);
    closeFeed(chat);
    shown.delete(chat);
    return {};
  },

  "command.invoke"(params, token) {
    const { command, args = {} } = params;
    active();
    readText(params, "command");
    if (!isObject(args))
      throw new RpcError("invalid_params", { field: "args" });
    if (command === SWITCH) {
      const result = switchChat(params);
      setImmediate(() => store && follow(params.chat));
      return result;
    }
    // The app's own views run commands while no chat is open.
    const hasChat = params.chat !== undefined && params.chat !== "";
    const chat = hasChat ? readText(params, "chat") : undefined;
    const context = { store, api, settings, limits: contextBytes, now: Date.now(), rpcId: token?.id };
    const run = (given, extra) => runCommand({ ...context, ...extra }, command, given, chat);
    const outreach = { store, run, offers, call, jobs, grantFor, token };
    const previous = store.index.chats;
    let done;
    try {
      done = reachOut(outreach, command, args, chat) ?? run(args);
    } finally {
      if (previous !== store.index.chats) {
        for (const bound of previous) {
          if (companionOf(store, bound.chat) === bound.companion) continue;
          endGrant(bound.chat);
          jobs.cancel(bound.chat);
          if (kept.has(bound.chat) || binding.has(bound.chat)) releasing.add(bound.chat);
          follow(bound.chat);
        }
      }
      jobs.reconcile();
    }
    const replacing = command === "account-withdraw" && store.index.chats.some(
      (one) => one.companion === done.companion && kept.has(one.chat),
    );
    if ((replacing || releasing.size) && !(done instanceof Promise))
      done = { ...done, cleanupPending: true };
    const result =
      command === "account-allow" ? warnIfWithheld(done, chat) : done;
    // After the answer: the host may take no call while it waits for that.
    const goOn = () => setImmediate(() => store && follow(chat));
    if (result instanceof Promise) return result.finally(goOn);
    goOn();
    return result;
  },

  /** A kind that says nothing about a whole turn is passed over. */
  "chat.event"(params) {
    active();
    const chat = readText(params, "chat");
    const kind = readText(params, "kind");
    if (Object.hasOwn(EVENTS, kind)) EVENTS[kind](chat, params);
    return {};
  },
};

const incoming = new Map();

function handle(method, params, token) {
  if (!Object.hasOwn(METHODS, method)) throw new RpcError("unknown_method");
  if (!isObject(params)) throw new RpcError("invalid_params");
  return METHODS[method](params, token);
}

const isId = (id) => Number.isSafeInteger(id) || typeof id === "string";

function receive(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return note("a line was not JSON");
  }
  if (!isObject(message) || message.jsonrpc !== "2.0") {
    return note("a line was not a message");
  }
  const { id, method, params = {} } = message;
  if (typeof method !== "string") {
    const waiting = sent.get(id);
    if (!waiting) return note("an answer to no call");
    sent.delete(id);
    if (waiting.timer) clearTimeout(waiting.timer);
    if ("error" in message) waiting.reject(message.error);
    else waiting.resolve(message.result);
    return;
  }
  if (id === undefined) {
    if (method === "$/cancel") {
      const token = incoming.get(params?.id);
      if (token) {
        token.cancelled = true;
        jobs?.cancelRequest(token);
      }
      return;
    }
    try {
      handle(method, params);
    } catch (error) {
      note("a notification was refused:", toError(error).data.code);
    }
    return;
  }
  if (!isId(id)) return note("a request had no usable id");
  const token = { id, cancelled: false };
  try {
    const result = handle(method, params, token);
    if (!(result instanceof Promise)) return answer(id, { result });
    incoming.set(id, token);
    const finish = (outcome) => {
      if (incoming.get(id) !== token) return;
      incoming.delete(id);
      answer(id, token.cancelled ? { error: toError(new RpcError("cancelled")) } : outcome);
    };
    result.then(
      (value) => finish({ result: value }),
      (error) => finish({ error: toError(error) }),
    );
  } catch (error) {
    answer(id, { error: toError(error) });
  }
}

let rest = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (text) => {
  const lines = (rest + text).split("\n");
  rest = lines.pop();
  for (const line of lines) if (line.trim() !== "") receive(line);
  if (rest.length > MAX_LINE_CHARS) {
    note("a line was too long");
    process.exitCode = 1;
    process.stdin.destroy();
  }
});
