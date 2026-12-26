// What the plugin asks the host to do beyond its own files: to start a turn in a
// chat, to show a notice, and to read a chat's earlier turns.
//
// - A notice is fixed text with at most a companion's name in it. It can show
//   over any window, so no memory and nothing that was said goes into one.
// - What is sent into a chat says that the operator did not write it. The host
//   stores it like a message of the operator's, so by that line the ledger knows
//   to leave it out: otherwise it would lift a Stop and pass for evidence.
// - After the operator's Stop the host refuses to start anything in the chat.
//   That is an answer and not a failure: the companion waits for the operator.

import { settle } from "../src/budget/budget.mjs";
import { CommandError, invalid } from "./commands.mjs";
import { characterOf, companionOf, profileOf } from "./context-pack.mjs";
import { fromForm } from "./forms.mjs";

/** The first line of all that the plugin sends into a chat. */
export const SENDER = "[Sent by the Companions plugin, not by the operator]";

const MESSAGES = {
  not_offered: "This version of Flock or of the plugin cannot do that.",
  not_sent:
    "Flock did not send the message. Check that the companion is on in its chat.",
  not_shown: "Flock did not show the notice.",
  not_read:
    "Flock did not give the earlier turns. Check that the companion is on in this chat.",
  member_without_chat:
    "This member is in no chat. Bind it to a chat of its own first.",
  opening_only:
    "Only the first round of a council can be asked in a chat, because later rounds hold what other members said.",
};
const refuse = (code) => new CommandError(code, {}, MESSAGES[code]);

/** What one answer of chat.turns holds at most, and how many are asked for. */
const TURNS_IN_PAGE = 50;
const MAX_PAGES = 20;

/** Nothing was started, so nothing was used. */
const UNUSED = { tokens: 0, costMicroUsd: 0 };
const STOPPED = { reason: "operator_stop", until: null };

const speakFirst = (directive) =>
  [
    SENDER,
    "You may speak first now. Write one short message to the operator that fits your character and your conversation so far. Do not mention this note.",
    directive,
  ].join("\n");

const askForView = (topic, directive) =>
  [
    SENDER,
    "The operator holds a council and asks for your own view of its topic. The other members answer in other places.",
    `Topic: ${JSON.stringify(topic)}`,
    directive,
  ].join("\n");

const COUNCIL_NOTICES = {
  ended: "A council has ended.",
  paused: "A council is paused.",
  running: "A council has taken a step.",
};

/**
 * A turn as the ledger takes it. Annotations are for whoever shows the reply,
 * and what the plugin sent itself was said by nobody.
 */
export function toExchange(turn) {
  if (
    turn.messages.some(
      ({ author, text }) =>
        author === "operator" &&
        text?.includes(SENDER) &&
        /\[companions:internal=(sleep|council)\]/.test(text),
    )
  )
    return null;
  const messages = turn.messages
    .filter(
      ({ author, text }) => author !== "operator" || !text?.includes(SENDER),
    )
    .map(({ annotations: _, ...message }) => message);
  return { ...turn, messages };
}

/**
 * @typedef {object} Outreach
 * @property {import("./store.mjs").CompanionStore} store
 * @property {(args: object) => any} run Runs the command itself.
 * @property {(permission: string) => boolean} offers
 * @property {(method: string, params: object) => Promise<any>} call
 * @property {(error: any) => string} codeOf The host's word for a refusal.
 */

function requireOffer({ offers }, deliver) {
  if (deliver !== "chat" && deliver !== "notice") {
    throw invalid("deliver");
  }
  if (!offers(deliver === "chat" ? "chat.send" : "notify")) {
    throw refuse("not_offered");
  }
}

const showNotice = ({ call }, text) =>
  call("notify.show", { text }).catch(() => {
    throw refuse("not_shown");
  });

function release({ store }, id, attempt) {
  const budget = settle(store.autonomy(id).budget, { attempt, usage: UNUSED });
  store.saveAutonomy(id, { budget });
}

/** Whether the text went out. False means that the operator pressed Stop. */
async function sendTo({ call, codeOf }, chat, text) {
  try {
    await call("chat.send", { chat, text });
    return true;
  } catch (error) {
    if (codeOf(error) === "stopped") return false;
    throw refuse("not_sent");
  }
}

const DELIVERIES = {
  async "initiative-claim"(outreach, args, deliver) {
    const { store, run } = outreach;
    const claimed = run(args);
    if (claimed.paused) return claimed;
    const { companion: id, chat, attempt } = claimed;
    if (deliver === "notice") {
      // No model runs for a notice.
      release(outreach, id, attempt);
      const { name } = profileOf(store, id);
      await showNotice(outreach, `${name} would like to talk to you.`);
      return { ...claimed, delivered: deliver };
    }
    const { directive } = characterOf(store, id);
    const text = `${speakFirst(directive)}\n[companions:attempt=${attempt}]`;
    const isSent = await outreach.jobs.send(
      { kind: "initiative", id, chat, attempt },
      text,
    );
    if (isSent) return { ...claimed, delivered: deliver };
    return { companion: id, paused: STOPPED };
  },

  async "council-round"(outreach, args, deliver) {
    const { store, run } = outreach;
    if (deliver === "notice") {
      const done = run(args);
      await showNotice(outreach, COUNCIL_NOTICES[done.status]);
      return { ...done, delivered: deliver };
    }
    const {
      council: id,
      action,
      companion,
    } = fromForm(store, args, CommandError);
    if (action !== "next") throw invalid("deliver");
    // Its chat has to be known before a turn is taken for it.
    if (companion === undefined) throw invalid("companion");
    if (store.council(id)?.round > 1) throw refuse("opening_only");
    const known = store.index.chats.find((one) => one.companion === companion);
    if (!known) throw refuse("member_without_chat");
    const asked = run(args);
    if (!asked.request) return asked;
    const { turn, character } = asked.request;
    const { text: topic } = store
      .council(id)
      .entries.findLast(({ kind }) => kind === "topic");
    let isSent = false;
    try {
      const text = askForView(topic, character.directive);
      isSent = await sendTo(outreach, known.chat, text);
    } finally {
      if (!isSent) {
        run({ council: id, action: "discard", turn, usage: UNUSED });
      }
    }
    if (isSent) return { ...asked, delivered: deliver };
    const { request: _, ...council } = asked;
    return { ...council, companion, paused: STOPPED };
  },
};

/** The turns of a chat, oldest first, from the newest page back. */
async function readTurns(call, chat) {
  let turns = [];
  let more = true;
  for (let page = 0; more && page < MAX_PAGES; page += 1) {
    const before = turns[0]?.turn;
    const params = { chat, limit: TURNS_IN_PAGE, ...(before && { before }) };
    const read = await call("chat.turns", params).catch(() => {
      throw refuse("not_read");
    });
    turns = [...read.turns, ...turns];
    more = read.more && read.turns.length > 0;
  }
  return { turns, more };
}

const HOST_COMMANDS = {
  "sleep-run"({ jobs }, args, chat) {
    return jobs.sleep(args, chat);
  },
  "council-run"({ jobs }, args) {
    return jobs.council(args);
  },
  /** Records the turns that this chat had before the companion came to it. */
  async "history-import"(outreach, args, chat) {
    const { store, offers, call } = outreach;
    const [unknown] = Object.keys(args);
    if (unknown !== undefined) throw invalid(unknown);
    if (!offers("chat.history:read")) throw refuse("not_offered");
    const id = companionOf(store, chat);
    if (id === undefined) throw new CommandError("chat_unbound");
    const { turns, more } = await readTurns(call, chat);
    // The operator can have released the chat in the meantime.
    if (companionOf(store, chat) !== id) throw new CommandError("chat_unbound");
    const history = store.history(id);
    const { exchanges } = history.toJSON().ledger;
    // The host no longer knows how an old turn ended, and the ledger does.
    const isNew = ({ lineage, turn, outcome, messages }) =>
      outcome !== "running" &&
      messages.length > 0 &&
      !exchanges.some((one) => one.lineage === lineage && one.turn === turn);
    const added = turns.map(toExchange).filter((one) => one && isNew(one));
    store.saveHistory(id, history.record(added));
    return { companion: id, added: added.length, more };
  },
};

export const HOST_COMMAND_IDS = Object.keys(HOST_COMMANDS);

/**
 * Runs a command that needs the host, or returns null for any other one. The
 * answer waits for the host's.
 * @param {Outreach} outreach
 * @param {string} command
 * @param {Record<string, unknown>} args
 * @param {string} [chat]
 * @returns {Promise<any> | null}
 */
export function reachOut(outreach, command, args, chat) {
  if (command === "council-create" && "autoRun" in args) {
    const { autoRun, ...rest } = args;
    if (typeof autoRun !== "boolean") throw invalid("autoRun");
    if (autoRun) return outreach.jobs.create(rest);
    return outreach.run(rest);
  }
  if (Object.hasOwn(HOST_COMMANDS, command)) {
    return HOST_COMMANDS[command](outreach, args, chat);
  }
  if (!Object.hasOwn(DELIVERIES, command)) return null;
  const { deliver = "none", ...rest } = args;
  if (deliver === "none") return "deliver" in args ? outreach.run(rest) : null;
  requireOffer(outreach, deliver);
  return DELIVERIES[command](outreach, rest, deliver);
}
