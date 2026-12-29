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
import { companionOf, profileOf } from "./context-pack.mjs";

/** The first line of all that the plugin sends into a chat. */
export const SENDER = "[Sent by the Companions plugin, not by the operator]";

const MESSAGES = {
  not_offered: "This version of Flock or of the plugin cannot do that.",
  not_shown: "Flock did not show the notice.",
  not_read:
    "Flock did not give the earlier turns. Check that the companion is on in this chat.",
  opening_only:
    "Only the first round of a council can be asked in a chat, because later rounds hold what other members said.",
};
const refuse = (code) => new CommandError(code, {}, MESSAGES[code]);

/** What one answer of chat.turns holds at most, and how many are asked for. */
const TURNS_IN_PAGE = 50;
const MAX_PAGES = 20;

/** Nothing was started, so nothing was used. */
const UNUSED = { tokens: 0, costMicroUsd: 0 };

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
  const { attemptId, origin, ...exchange } = turn;
  return { ...exchange, messages };
}

/**
 * @typedef {object} Outreach
 * @property {import("./store.mjs").CompanionStore} store
 * @property {(args: object) => any} run Runs the command itself.
 * @property {(permission: string) => boolean} offers
 * @property {(method: string, params: object) => Promise<any>} call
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

const DELIVERIES = {
  async "initiative-claim"(outreach, args, deliver, chat) {
    if (deliver === "chat") return outreach.jobs.initiative(args, chat, outreach.token);
    const claimed = outreach.run(args, { notice: true });
    if (claimed.paused) return claimed;
    const { companion: id, attempt } = claimed;
    release(outreach, id, attempt);
    const { name } = profileOf(outreach.store, id);
    await showNotice(outreach, name + " would like to talk to you.");
    return { ...claimed, delivered: deliver };
  },

  async "council-round"(outreach, args, deliver, chat) {
    if (deliver === "chat") {
      if (args.action !== "next" || !args.companion) throw invalid("companion");
      if (outreach.store.council(args.council)?.round > 1) throw refuse("opening_only");
      return outreach.jobs.council(args, outreach.token, true, chat);
    }
    const done = args.action === "publish"
      ? await outreach.jobs.publish(args, outreach.token)
      : outreach.run(args);
    await showNotice(outreach, COUNCIL_NOTICES[done.status]);
    return { ...done, delivered: deliver };
  },
};

/** The turns of a chat, oldest first, from the newest page back. */
async function readTurns(call, chat, before, check) {
  let turns = [];
  let more = true;
  for (let page = 0; more && page < MAX_PAGES; page += 1) {
    check();
    const params = { chat, limit: TURNS_IN_PAGE, ...(before && { before }) };
    const read = await call("chat.turns", params).catch(() => {
      throw refuse("not_read");
    });
    check();
    if (read.more && (!read.turns.length || read.turns[0].turn === before))
      throw refuse("not_read");
    turns = [...read.turns, ...turns];
    more = read.more;
    before = turns[0]?.turn;
  }
  return { turns, more, ...(more && { nextBefore: before }) };
}

const HOST_COMMANDS = {
  "sleep-run"({ jobs, token }, args, chat) {
    return jobs.sleep(args, chat, token);
  },
  "council-run"({ jobs, token }, args) {
    return jobs.council(args, token);
  },
  async "history-import"({ store, offers, call, grantFor, token, jobs }, args, chat) {
    const [unknown] = Object.keys(args).filter((key) => key !== "before");
    if (unknown !== undefined) throw invalid(unknown);
    if (args.before !== undefined && (typeof args.before !== "string" || !args.before.trim()))
      throw invalid("before");
    if (!offers("chat.history:read")) throw refuse("not_offered");
    const id = companionOf(store, chat);
    if (id === undefined) throw new CommandError("chat_unbound");
    const current = grantFor(chat, id);
    const check = () => {
      if (token?.cancelled || !current()) throw refuse("not_read");
    };
    const { turns, ...page } = await readTurns(call, chat, args.before, check);
    const history = store.history(id);
    const entries = [];
    const exclusions = [];
    for (const turn of turns) {
      if (turn.outcome === "running") continue;
      const entry = jobs.project(chat, id, turn, exclusions);
      if (entry?.messages.length) entries.push(entry);
    }
    const next = history.record(entries);
    check();
    jobs.exclude(id, exclusions);
    store.saveHistory(id, next);
    const added = next.toJSON().ledger.exchanges.length - history.toJSON().ledger.exchanges.length;
    return { companion: id, added, ...page };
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
  if (command === "sleep-commit") return outreach.jobs.commit(args, chat, outreach.token);
  if (command === "council-create" && "autoRun" in args) {
    const { autoRun, ...rest } = args;
    if (typeof autoRun !== "boolean") throw invalid("autoRun");
    if (autoRun) return outreach.jobs.create(rest, outreach.token);
    return outreach.run(rest);
  }
  if (Object.hasOwn(HOST_COMMANDS, command)) {
    return HOST_COMMANDS[command](outreach, args, chat);
  }
  if (!Object.hasOwn(DELIVERIES, command)) return null;
  const { deliver = "none", ...rest } = args;
  if (deliver === "none" && command === "council-round" && args.action === "publish")
    return outreach.jobs.publish(rest, outreach.token);
  if (deliver === "none") return "deliver" in args ? outreach.run(rest) : null;
  requireOffer(outreach, deliver);
  return DELIVERIES[command](outreach, rest, deliver, chat);
}
