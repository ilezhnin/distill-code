// What the operator can do with the companions. Every command comes from the
// operator, because only the app's own controls can invoke one, so every memory
// written here has the operator as its author.
//
// A command is `run(context, args, chat)`. It works on the companion that
// `args.companion` names, or else on the one bound to `chat`. It saves before it
// answers, and one that is refused has saved nothing. What a form of the app sends
// is brought into that shape first, see forms.mjs.
//
// Autonomous work, which is sleep and initiative, goes in two steps, because the
// plugin starts no model: one command takes the room in the budget and returns
// an `attempt`, and another brings back what came of it. When there is no room,
// the first one answers with `paused`, which has the reason and when it ends.
//
// A council goes the same way, one turn after the other: `council-round` gives
// the request for a member, takes its answer in, and publishes it. Before any
// command touches a council, whatever ended by itself is ended and saved: shares
// that expired or whose memory was forgotten, and the time of the council.

import { randomUUID } from "node:crypto";

import { bondStatus, setBond } from "../src/bond/bond.mjs";
import {
  admit,
  quietUntil,
  reportBudget,
  reserve,
  setLimits,
  setQuietHours,
  settle,
} from "../src/budget/budget.mjs";
import {
  compareCouncils,
  reauthorize,
  withdrawReauthorization,
} from "../src/council/confidentiality.mjs";
import {
  changeMembers,
  endCouncil,
  pauseCouncil,
  ranFor,
  requireOngoing,
  resumeCouncil,
  sayAsOperator,
  touch,
} from "../src/council/control.mjs";
import {
  createCouncil,
  describeEntry,
  dropTurn,
  holdAnswer,
  publishTurn,
  requestTurn,
  settleCouncil,
} from "../src/council/room.mjs";
import { revokeShare, shareMemory } from "../src/council/sharing.mjs";
import { requireTurn } from "../src/council/state.mjs";
import {
  addCompanion,
  allowDisclosure,
  linkPersona,
  personaFingerprint,
  requireDisclosure,
  requirePersona,
  unlinkPersona,
  withdrawDisclosure,
} from "../src/identity/identity.mjs";
import {
  checkInitiative,
  claimInitiative,
  isStopped,
  nextOpportunity,
  setInitiative,
  stopInitiative,
} from "../src/initiative/initiative.mjs";
import { MemoryBook, wording } from "../src/memory/memory-book.mjs";
import { findSecret } from "../src/memory/secrets.mjs";
import {
  cancelSleep,
  commitSleep,
  describeReport,
  evaluationRubric,
  finishBatch,
  nextBatch,
  phaseOf,
  refuseIfChanged,
  startSleep,
  undoSleep,
} from "../src/sleep/sleep.mjs";
import {
  addDrift,
  resetTrait,
  selectIntent,
  setTrait,
} from "../src/traits/traits.mjs";
import {
  bondOf,
  buildPack,
  characterOf,
  companionOf,
  inUse,
  placeOf,
  presenceOf,
  profileOf,
  traitsOf,
  usedMemories,
  withoutSecrets,
} from "./context-pack.mjs";
import { fromForm } from "./forms.mjs";

const MAX_NAME = 80;
const MAX_MEMORY = 4000;
/** How much of the memories one answer lists. The host limits a line. */
const PAGE_BYTES = 128 * 1024;
const MAX_PLACES = 100;
const MAX_REPORTS = 20;

const MESSAGES = {
  invalid_params: "An argument is missing, unknown or malformed.",
  unknown_command: "The plugin has no such command.",
  companion_required: "No companion is named, and the chat has none.",
  unknown_companion: "No companion has this id.",
  chat_taken: "The chat has another companion. Release it first.",
  chat_unbound: "The chat has no companion.",
  secret: "The text carries a secret.",
  council_member: "End the council before deleting this companion.",
  unknown_council: "No council has this id.",
  memory_not_in_use: "The companion does not have this memory in use.",
};

/** A refusal. `details` names arguments and ids, never what was said. */
export class CommandError extends Error {
  constructor(code, details = {}, message = MESSAGES[code]) {
    super(message);
    this.name = "CommandError";
    this.code = code;
    this.details = details;
  }
}

/** The operator reads this under the form, so it says which argument it is. */
export const invalid = (argument) =>
  new CommandError(
    "invalid_params",
    { argument },
    /^[A-Za-z]{1,40}$/.test(argument)
      ? `"${argument}" is missing or not valid.`
      : undefined,
  );

/** An unknown argument is refused: a misspelt one would be ignored in silence. */
export function readArgs(args, required, optional = []) {
  for (const name of Object.keys(args)) {
    if (!required.includes(name) && !optional.includes(name)) {
      throw invalid(name);
    }
  }
  for (const name of required) {
    if (args[name] === undefined) throw invalid(name);
  }
  return args;
}

function readName(value) {
  if (
    typeof value !== "string" ||
    value === "" ||
    value.length > MAX_NAME ||
    value !== value.trim() ||
    !value.isWellFormed() ||
    /\p{Cc}/u.test(value)
  ) {
    throw invalid("name");
  }
  const secret = findSecret(value);
  if (secret) throw new CommandError("secret", { argument: "name", secret });
  return value;
}

function readMemoryText(value) {
  if (typeof value !== "string" || value.length > MAX_MEMORY) {
    throw invalid("text");
  }
  return value;
}

/** The app lists its personas, and only this plugin knows their fingerprint. */
export function readPersonas(value) {
  if (!Array.isArray(value)) throw invalid("personas");
  return value.map((persona) => ({
    locator: persona?.locator,
    fingerprint: personaFingerprint(persona),
  }));
}

export function pick(store, args, chat) {
  const id = args.companion ?? companionOf(store, chat);
  if (id === undefined) throw new CommandError("companion_required");
  if (!profileOf(store, id)) throw new CommandError("unknown_companion");
  return id;
}

const bookOf = (history) => MemoryBook.open(history.toJSON().memories);

/**
 * The messages in use that still have the old words in them. The host cannot
 * say yet which replies saw a memory, so the operator is shown at least these
 * and can forget them too.
 */
function stillSaid(history, memories) {
  const old = memories.map(({ text }) => wording(text));
  return inUse(history)
    .filter(({ item, said }) => {
      if (!("messageId" in item)) return false;
      const words = wording(said);
      return old.some((text) => words.includes(text));
    })
    .slice(0, MAX_PLACES)
    .map(({ item }) => placeOf(item));
}

/** A memory as the operator sees it: stale too when its evidence is gone. */
function describe(memory, used) {
  const isStale = memory.status === "active" && !used.has(memory.id);
  return isStale ? { ...memory, status: "stale" } : memory;
}

/** What is in use, as sleep reads it. */
const readable = (history) =>
  inUse(history).map(({ item, author, said }) => ({
    source: "memory" in item ? { memory: item.memory } : item.source,
    author,
    text: said,
  }));

const exchangesOf = (store, id) => store.history(id).toJSON().ledger.exchanges;

function describeSleep(sleep) {
  const { run } = sleep;
  return {
    phase: phaseOf(sleep),
    run: run && {
      run: run.id,
      startedAt: run.startedAt,
      skipped: run.skipped,
      done: run.batches.filter(({ result }) => result !== null).length,
      batches: run.batches.length,
    },
  };
}

/**
 * Saves the end of a run and tells its report. The history goes first: when
 * only that is saved, the same command finishes the rest.
 */
function endSleep(
  store,
  id,
  { sleep, history, steps, evaluations = [] },
  changes = {},
) {
  if (evaluations.length) {
    const { bond } = store.autonomy(id);
    changes.bond = {
      ...bond,
      evaluations: [...bond.evaluations, ...evaluations],
    };
  }
  const { traits, skipped } = addDrift(store.autonomy(id).traits, steps);
  store.saveHistory(id, history);
  store.saveAutonomy(id, { ...changes, sleep, traits, review: null });
  const report = describeReport(sleep.reports.at(-1));
  return { companion: id, report, pinned: skipped };
}

function describeInitiative(store, id, now) {
  const { initiative } = store.autonomy(id);
  const exchanges = exchangesOf(store, id);
  const { enabled, everyMinutes, lastAt } = initiative;
  return {
    companion: id,
    enabled,
    deliver: initiative.deliver,
    everyMinutes,
    lastAt,
    stopped: isStopped(initiative, exchanges),
    next: enabled ? nextOpportunity(initiative, exchanges) : null,
    decision: checkInitiative(initiative, {
      ...initiativeFrom(store, id, now),
      notice: initiative.deliver === "notice",
    }),
  };
}

const initiativeFrom = (store, id, now) => ({
  now,
  exchanges: exchangesOf(store, id),
  hasChat: store.index.chats.some(({ companion }) => companion === id),
  budget: store.autonomy(id).budget,
});

/** Automatic publication also checks overlap with recent conversation. */
const ownWords = (store, id, includeMessages = false) =>
  inUse(store.history(id)).flatMap(({ item, said }) =>
    "memory" in item ? [{ memory: item.memory, text: said }]
      : includeMessages ? [{ text: said }] : [],
  );

/**
 * The council as it was and as it is now. What ended by itself in between is
 * saved as ended, also when the command is refused then.
 */
function openCouncil({ store, now }, id) {
  const before = store.council(id);
  if (!before) throw new CommandError("unknown_council");
  const known = new Map();
  const isInUse = (owner, memory) => {
    if (!store.history(owner)) return false;
    if (!known.has(owner)) known.set(owner, usedMemories(store.history(owner)));
    return known.get(owner).has(memory);
  };
  const council = settleCouncil(before, { now, isInUse });
  store.saveCouncil(council);
  return { before, council };
}

function describeCouncil(council, now) {
  const { id, control, round, limits, members, entries } = council;
  const { status, reason } = control;
  return {
    council: id,
    topic: entries.findLast(({ kind }) => kind === "topic").text,
    status,
    reason,
    round,
    limits,
    ranMs: ranFor(council, now),
    members,
  };
}

/** Saves a changed council and tells what the change took out of use. */
function saveCouncil({ store, now }, before, after) {
  store.saveCouncil(touch(after, now));
  const { status, reason } = after.control;
  return {
    council: after.id,
    status,
    reason,
    round: after.round,
    ...compareCouncils(before, after, now),
  };
}

/** The accounts of the members have to be allowed, like any other. */
function requireAccounts(store, members) {
  if (!Array.isArray(members)) throw invalid("members");
  for (const { companion: id, provider, account } of members.map(Object)) {
    if (!profileOf(store, id)) throw new CommandError("unknown_companion");
    requireDisclosure(store.index.companions, { id, provider, account });
  }
}

/** As much of a list as one answer takes, and at least one of it. */
function afterId(items, after) {
  if (after === undefined) return items;
  const index = items.findIndex(({ id }) => id === after);
  if (index < 0) throw invalid("after");
  return items.slice(index + 1);
}

function fitsResponse(context, result) {
  return Buffer.byteLength(JSON.stringify({ jsonrpc: "2.0", id: context.rpcId ?? Number.MAX_SAFE_INTEGER, result })) + 1 <= 256 * 1024;
}

function pageOf(list, describeOne, fits = () => true) {
  const page = [];
  let size = 0;
  for (const one of list) {
    const line = describeOne(one);
    size += Buffer.byteLength(JSON.stringify(line));
    if (size > PAGE_BYTES && page.length > 0) break;
    page.push(line);
    if (!fits(page)) {
      page.pop();
      if (!page.length) throw new CommandError("too_large", {}, "A record exceeds the host response limit.");
      break;
    }
  }
  return page;
}

function councilPage(context, base, field, records, describe, key) {
  const result = (page) => {
    const more = page.length < records.length;
    return {
      ...base,
      [field]: page,
      more,
      ...(more && { nextAfter: page.at(-1)[key] }),
    };
  };
  const page = pageOf(records, describe, (items) => fitsResponse(context, result(items)));
  return result(page);
}

/** What `council-round` does, by its `action`. */
const ROUND_ACTIONS = {
  /** The request for the next member, if both budgets have room for it. */
  next(context, args) {
    readArgs(
      args,
      ["council", "action", "personas"],
      ["companion", "maximum", "intent"],
    );
    const { store, now } = context;
    const { before, council } = openCouncil(context, args.council);
    const { companion, maximum } = args;
    const attempt = context.attempt ?? randomUUID();
    const next = requestTurn(council, {
      id: attempt, companion, maximum, now, fits: context.fits, audience: context.audience,
    });
    const { request, waiting } = next;
    if (!request) {
      const saved = saveCouncil(context, before, next.council);
      return waiting ? { ...saved, paused: waiting } : saved;
    }
    const { companion: id, provider, account } = request;
    const { companions } = store.index;
    if (
      !context.automatic ||
      companions.find((one) => one.id === id).persona !== null
    ) {
      requirePersona(companions, { id, personas: readPersonas(args.personas) });
    }
    requireDisclosure(companions, { id, provider, account });
    const taken = reserve(store.autonomy(id).budget, {
      attempt,
      origin: "council",
      now,
      maximum,
    });
    if (!taken.decision.allowed) {
      const { allowed: _, ...paused } = taken.decision;
      return {
        ...saveCouncil(context, before, council),
        companion: id,
        paused,
      };
    }
    const { name } = profileOf(store, id);
    const character = characterOf(store, id, args.intent);
    // The budget goes first: what is cut here has cost room and told nothing.
    store.saveAutonomy(id, { budget: taken.budget });
    return {
      ...saveCouncil(context, before, next.council),
      request: { ...request, name, character },
    };
  },

  /** Takes an answer in. Only `council-status` with this turn shows it. */
  hold(context, args) {
    readArgs(args, ["council", "action", "turn", "answer", "usage"]);
    const { turn, answer, usage } = args;
    const { before, council } = openCouncil(context, args.council);
    const { member } = requireTurn(council, turn);
    if (!context.automatic && context.store.autonomy(member.companion).attempts.some((one) => one.attempt === turn))
      throw new CommandError("busy", {}, "Wait for the reply to this council request.");
    const after = holdAnswer(council, {
      turn,
      answer,
      usage,
      now: context.now,
    });
    settleMember(context.store, council, { turn, usage });
    const { status, reason } = requireTurn(after, turn);
    return {
      ...saveCouncil(context, before, after),
      turn: { turn, status, reason },
    };
  },

  publish(context, args) {
    readArgs(args, ["council", "action", "turn"]);
    const { store, now } = context;
    const { before, council } = openCouncil(context, args.council);
    const { member } = requireTurn(council, args.turn);
    requireAccounts(store, council.members);
    const own = ownWords(store, member.companion, context.automatic);
    const after = publishTurn(council, {
      turn: args.turn,
      own,
      now,
      automatic: context.automatic,
      audience: context.audience,
    });
    return { ...saveCouncil(context, before, after), entry: args.turn };
  },

  /** For a turn that failed, and for an answer the operator does not want. */
  discard(context, args) {
    readArgs(args, ["council", "action", "turn"], ["usage"]);
    const { turn, usage } = args;
    const { before, council } = openCouncil(context, args.council);
    const after = dropTurn(council, { turn, usage, now: context.now });
    if (usage !== undefined) settleMember(context.store, council, args);
    return saveCouncil(context, before, after);
  },
};

function settleMember(store, council, { turn, usage }) {
  const { companion: id } = requireTurn(council, turn).member;
  const budget = settle(store.autonomy(id).budget, { attempt: turn, usage });
  store.saveAutonomy(id, { budget });
}

/** What `council-steer` does: the arguments it needs, those it can have. */
const STEER_ACTIONS = {
  say: [["text"], ["to"]],
  topic: [["text"], []],
  members: [["members"], []],
  pause: [[], []],
  resume: [[], []],
  end: [[], []],
};

function steer({ store, now }, council, { action, text, to, members }) {
  switch (action) {
    case "members":
      requireAccounts(store, members);
      return changeMembers(council, { members, now });
    case "pause":
      return pauseCouncil(council, now);
    case "resume":
      return resumeCouncil(council, now);
    case "end":
      return endCouncil(council, "operator", now);
    default: {
      const isTopic = action === "topic";
      return sayAsOperator(council, {
        id: randomUUID(),
        text,
        to,
        isTopic,
        now,
      });
    }
  }
}

/** How a view of the app shows a companion in a list. */
function toItem({ store, now }, { id, name, role, style, avatar }, place) {
  const history = store.history(id);
  const said = history.toJSON().ledger.exchanges.flatMap((one) => one.messages);
  const bound = store.index.chats.find(({ companion }) => companion === id);
  // A removed message stays in the ledger without its text.
  const messageCount = said.filter(({ text }) => text !== null).length;
  const quietMode = quietUntil(store.autonomy(id).budget, now) !== null;
  return {
    id,
    name,
    ...(avatar && { avatar }),
    subtitle: [...(role || style)].slice(0, 80).join(""),
    // The app's sidebar reads `count` and `quiet`.
    count: messageCount,
    quiet: quietMode,
    primary: place === 0,
    chatId: bound?.chat ?? null,
  };
}

const PROFILE_FIELDS = [
  "role",
  "style",
  "prompt",
  "goals",
  "boundaries",
  "timeAware",
  "returnAfterMinutes",
  "starters",
  "returners",
];

function bondFields(store, id, now) {
  // Show initial rules without creating a bond or starting its clock.
  const bond =
    bondOf(store, id, now) ??
    bondStatus(setBond(null, { enabled: false }, now), [], new Set(), now);
  const { stages, milestones, dailyXp, graceDays, decayPerDay } = bond;
  return {
    bondEnabled: bond.enabled,
    stage: bond.stage.name,
    score: bond.score,
    xp: bond.xp,
    level: bond.level,
    autoProgress: bond.autoProgress,
    decayEnabled: bond.decayEnabled,
    rulesJson: JSON.stringify(
      { stages, milestones, dailyXp, graceDays, decayPerDay },
      null,
      2,
    ),
  };
}

const COMMANDS = {
  "companion-create"({ store }, args) {
    readArgs(args, ["name"], PROFILE_FIELDS);
    const name = readName(args.name);
    const id = randomUUID();
    store.saveIndex({
      companions: addCompanion(store.index.companions, { id }),
      profiles: [...store.index.profiles, { id, ...args }],
    });
    return { companion: id, name };
  },

  "companion-avatar"({ store }, args) {
    const { avatar } = readArgs(args, ["companion", "avatar"]);
    const id = pick(store, args);
    const profiles = store.index.profiles.map((one) =>
      one.id === id ? { ...one, avatar } : one,
    );
    store.saveIndex({ profiles });
    return { companion: id, avatar };
  },

  "companion-detail"({ store, now }, args) {
    readArgs(args, ["companion"]);
    const id = pick(store, args);
    const profile = profileOf(store, id);
    const { budget, initiative } = store.autonomy(id);
    const { turns, tokens, costMicroUsd } = budget.limits;
    const hours = budget.quietHours;
    return {
      values: {
        name: profile.name,
        role: profile.role,
        style: profile.style,
        prompt: profile.prompt,
        goalList: profile.goals.join("\n"),
        boundaryList: profile.boundaries.join("\n"),
        timeAware: profile.timeAware,
        returnAfterMinutes: profile.returnAfterMinutes,
        starterList: profile.starters.join("\n"),
        returnerList: profile.returners.join("\n"),
        ...bondFields(store, id, now),
        turns,
        ...(tokens !== null && { tokens }),
        ...(costMicroUsd !== null && { costUsd: costMicroUsd / 1_000_000 }),
        quietTimes: hours ? `${hours.start}-${hours.end}` : "",
        enabled: initiative.enabled,
        deliver: initiative.deliver,
        everyMinutes: initiative.everyMinutes,
      },
    };
  },

  "companion-primary"({ store }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    const others = store.index.profiles.filter((one) => one.id !== id);
    store.saveIndex({ profiles: [profileOf(store, id), ...others] });
    return { companion: id, primary: true };
  },

  "companion-delete"({ store }, args, chat) {
    readArgs(args, ["companion"]);
    const id = store.index.pendingDeletes.includes(args.companion) ? args.companion : pick(store, args, chat);
    if (
      store.councils.some(
        ({ control, members }) =>
          control.status !== "ended" &&
          members.some((one) => one.companion === id),
      )
    )
      throw new CommandError("council_member");
    store.deleteCompanion(id);
    return { companion: id, deleted: true };
  },

  /** `items` is for a view of the app, and `companions` adds the details. */
  "companion-list"(context, args) {
    readArgs(args, [], ["after"]);
    const { store } = context;
    const { companions, profiles, chats, pendingDeletes } = store.index;
    if (profiles.length > 200) throw new CommandError("too_large", {}, "The gallery supports up to 200 companions.");
    const items = profiles.map((one, place) => toItem(context, one, place));
    const all = afterId(items, args.after);
    const result = { items, ...(pendingDeletes.length && { pendingDeletes }), companions: [] };
    for (const item of all) {
      const { id } = item;
      const { persona, disclosures } = companions.find((one) => one.id === id);
      const { ledger, memories } = store.history(id).toJSON();
      const attempts = store.autonomy(id).attempts;
      const detail = {
        ...item, companion: id, persona: persona?.locator ?? null,
        accounts: disclosures,
        chats: chats.filter(({ companion }) => companion === id).map(({ chat }) => chat),
        turns: ledger.exchanges.length, memories: memories.memories.length,
        memoryCount: usedMemories(store.history(id)).size,
        ...(attempts.length && { attempts }),
        ...(attempts.some((one) => one.state === "unresolved") && {
          warning: "Delivery unresolved. Refresh chat history to check for a matching completed turn.",
        }),
      };
      result.companions.push(detail);
      if (!fitsResponse(context, { ...result, nextAfter: id, more: true })) {
        result.companions.pop();
        if (!result.companions.length) throw invalid("after");
        result.nextAfter = result.companions.at(-1).id;
        result.more = true;
        break;
      }
    }
    return result;
  },

  /**
   * Links the persona at `args.persona`, binds `chat`, or does both. The app
   * sends the open chat with every command. So a command that names a persona
   * leaves that chat alone unless `bindChat` asks for it, and the members of a
   * council can all be set up from one chat.
   */
  "companion-bind"({ store }, args, chat) {
    readArgs(args, ["companion"], ["persona", "personas", "bindChat"]);
    const { persona: locator, bindChat = locator === undefined } = args;
    if (typeof bindChat !== "boolean") throw invalid("bindChat");
    const id = pick(store, args, chat);
    let { companions, chats } = store.index;
    if (locator === undefined && !bindChat) throw invalid("persona");
    if (bindChat && chat === undefined) {
      throw new CommandError(
        "invalid_params",
        { argument: "bindChat" },
        "No chat is open. Open one, or link the persona without a chat.",
      );
    }
    if (locator !== undefined) {
      if (args.personas === undefined) throw invalid("personaInstructions");
      const personas = readPersonas(args.personas);
      const persona = personas.find((one) => one.locator === locator);
      if (!persona) throw invalid("persona");
      companions = linkPersona(companions, { id, persona, personas });
    }
    if (bindChat) {
      const bound = companionOf(store, chat);
      if (bound !== undefined && bound !== id) {
        throw new CommandError("chat_taken", { companion: bound });
      }
      // The sidebar uses the first binding. An explicit selection moves it
      // there without unbinding earlier chats or touching their history.
      if (args.bindChat === true) {
        chats = [{ chat, companion: id }, ...chats.filter((one) => one.chat !== chat)];
      } else if (bound === undefined) {
        chats = [...chats, { chat, companion: id }];
      }
    }
    store.saveIndex({ companions, chats });
    return {
      companion: id,
      persona: companions.find((one) => one.id === id).persona?.locator ?? null,
      inThisChat: chat !== undefined && companionOf(store, chat) === id,
    };
  },

  /** `release` says what: the "chat" of this command or the "persona". */
  "companion-unbind"({ store }, args, chat) {
    const { release } = readArgs(args, ["release"], ["companion"]);
    const { companions, chats } = store.index;
    if (release === "persona") {
      const id = pick(store, args, chat);
      store.saveIndex({ companions: unlinkPersona(companions, { id }) });
      return { companion: id };
    }
    if (release !== "chat") throw invalid("release");
    if (args.companion !== undefined) throw invalid("companion");
    const id = companionOf(store, chat);
    if (id === undefined) throw new CommandError("chat_unbound");
    store.saveIndex({ chats: chats.filter((bound) => bound.chat !== chat) });
    return { companion: id };
  },

  "account-allow"({ store }, args, chat) {
    readArgs(args, ["provider", "account"], ["companion"]);
    const { provider, account } = args;
    const id = pick(store, args, chat);
    const asked = { id, provider, account };
    store.saveIndex({
      companions: allowDisclosure(store.index.companions, asked),
    });
    return { companion: id };
  },

  "account-withdraw"({ store }, args, chat) {
    readArgs(args, ["provider", "account"], ["companion"]);
    const { provider, account } = args;
    const id = pick(store, args, chat);
    const asked = { id, provider, account };
    store.saveIndex({
      companions: withdrawDisclosure(store.index.companions, asked),
    });
    return { companion: id };
  },

  "memory-remember"({ store }, args, chat) {
    readArgs(args, ["text"], ["companion", "kind", "sources"]);
    const { kind = "fact", sources = [] } = args;
    const text = readMemoryText(args.text);
    const companion = pick(store, args, chat);
    const id = randomUUID();
    const draft = { id, author: "operator", kind, text, sources };
    store.saveHistory(companion, store.history(companion).remember(draft));
    return { companion, memory: id };
  },

  /** `messages` names replies that go with the old wording. */
  "memory-correct"({ store }, args, chat) {
    readArgs(
      args,
      ["memory", "text"],
      ["companion", "kind", "sources", "messages"],
    );
    const { memory, sources = [], messages = [] } = args;
    const text = readMemoryText(args.text);
    const companion = pick(store, args, chat);
    const history = store.history(companion);
    const old = bookOf(history).inspect(memory);
    const id = randomUUID();
    const next = history.correct(
      {
        id,
        author: "operator",
        kind: args.kind ?? old.kind,
        text,
        sources,
        replaces: [memory],
      },
      { messages },
    );
    const said = stillSaid(next, [old]);
    store.saveHistory(companion, next);
    return { companion, memory: id, replaced: memory, stillSaid: said };
  },

  /** Forgets a memory, whole messages, or both. */
  "memory-forget"({ store }, args, chat) {
    readArgs(
      args,
      [],
      ["companion", "memory", "messages", "memoryIds", "pruneStale"],
    );
    const { memory, messages = [], memoryIds = [], pruneStale = false } = args;
    if (!Array.isArray(memoryIds)) throw invalid("memoryIds");
    if (typeof pruneStale !== "boolean") throw invalid("pruneStale");
    const companion = pick(store, args, chat);
    const history = store.history(companion);
    const book = bookOf(history);
    const ids = new Set(memoryIds);
    if (memory !== undefined) ids.add(memory);
    if (pruneStale) {
      const used = usedMemories(history);
      for (const one of book.all()) {
        if (describe(one, used).status === "stale") ids.add(one.id);
      }
    } else if (!ids.size && args.messages === undefined)
      throw invalid("memory");
    if (pruneStale && !ids.size && Array.isArray(messages) && !messages.length)
      return { companion, forgotten: [], stillSaid: [] };
    const memories = [...ids];
    const old = memories.map((id) => book.inspect(id));
    const next = history.revoke({ memories, messages });
    const said = old.length ? stillSaid(next, old) : [];
    store.saveHistory(companion, next);
    return { companion, forgotten: memories, stillSaid: said };
  },

  /** One memory with its evidence, or a filtered list page by page. */
  "memory-inspect"({ store }, args, chat) {
    readArgs(
      args,
      [],
      ["companion", "memory", "after", "query", "kind", "status"],
    );
    const { query = "", kind = "all", status = "all" } = args;
    if (typeof query !== "string") throw invalid("query");
    if (
      !["all", "fact", "preference", "event", "promise", "summary"].includes(
        kind,
      )
    )
      throw invalid("kind");
    if (!["all", "active", "stale", "replaced", "revoked", "archived"].includes(status))
      throw invalid("status");
    const needle = query.toLowerCase();
    const companion = pick(store, args, chat);
    const history = store.history(companion);
    const book = bookOf(history);
    const used = usedMemories(history);
    if (args.memory !== undefined) {
      return { companion, memory: describe(book.inspect(args.memory), used) };
    }
    let all = book.all();
    if (args.after !== undefined) {
      const { id } = book.inspect(args.after);
      all = all.slice(all.findIndex((memory) => memory.id === id) + 1);
    }
    const matches = all
      .map((one) => describe(one, used))
      .filter(
        (one) =>
          (kind === "all" || one.kind === kind) &&
          (status === "all" || one.status === status) &&
          one.text.toLowerCase().includes(needle),
      );
    const memories = pageOf(
      matches,
      ({ id, author, kind, text, status, replacedBy }) => ({
        id,
        author,
        kind,
        text,
        status,
        replacedBy,
      }),
    );
    return { companion, memories, more: memories.length < matches.length };
  },

  /**
   * What this provider account would be told now. A line with a secret in it is
   * left out and named in `withheld`. When no account is named, it is what the
   * app puts before the messages of a chat with this companion.
   */
  "context-preview"({ store, api, settings, limits, now }, args, chat) {
    if (args.account === undefined && args.provider === undefined) {
      readArgs(args, [], ["companion"]);
      const id = pick(store, args, chat);
      const { name } = profileOf(store, id);
      const { blocks, ...rest } = buildPack(store, id, settings, now, { api, chat });
      const text = blocks
        .map(({ label, text: said }) => `[${label}]\n${said}`)
        .join("\n\n");
      return { companion: id, name, text, ...rest };
    }
    readArgs(
      args,
      ["personas", "provider", "account"],
      ["companion", "contextBytes", "intent"],
    );
    const id = pick(store, args, chat);
    const limit = args.contextBytes ?? settings.contextBytes;
    if (!Number.isSafeInteger(limit) || limit < 0 || limit > limits.max) {
      throw invalid("contextBytes");
    }
    const { companions } = store.index;
    requirePersona(companions, { id, personas: readPersonas(args.personas) });
    requireDisclosure(companions, { id, provider: args.provider, account: args.account });
    const view = store.history(id).project();
    const used = new Set(view.memories.map(({ item }) => item.memory));
    const { entries, omitted } = view.select(limit);
    const { told, withheld } = withoutSecrets(entries);
    return {
      companion: id,
      name: profileOf(store, id).name,
      character: characterOf(store, id, args.intent, used),
      text: told.map(({ line }) => `${line}\n`).join(""),
      items: told.map(({ item }) => item),
      omitted,
      withheld,
    };
  },

  "companion-overview"({ store, api, now, settings }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    const profile = profileOf(store, id);
    const { persona, disclosures } = store.index.companions.find(
      (one) => one.id === id,
    );
    const { budget, sleep } = store.autonomy(id);
    const history = store.history(id);
    const used = usedMemories(history);
    const counts = {
      active: 0,
      stale: 0,
      replaced: 0,
      revoked: 0,
      archived: 0,
    };
    for (const memory of bookOf(history).all())
      counts[describe(memory, used).status]++;
    const { shared, omitted, withheld, blocks } = buildPack(
      store,
      id,
      settings,
      now,
      { api, chat },
    );
    return {
      companion: id,
      profile,
      primary: store.index.profiles[0].id === id,
      persona: persona?.locator ?? null,
      chats: store.index.chats
        .filter((one) => one.companion === id)
        .map((one) => one.chat),
      accounts: disclosures,
      presence: presenceOf(store, id, now),
      traits: traitsOf(store, id, used),
      bond: bondOf(store, id, now, used),
      budget: reportBudget(budget, now),
      initiative: describeInitiative(store, id, now),
      sleep: describeSleep(sleep),
      memory: { ...counts, exchanges: exchangesOf(store, id).length },
      context: {
        ...settings,
        shared,
        omitted,
        withheld: withheld.length,
        characters: blocks.reduce((sum, block) => sum + [...block.text].length, 0),
      },
    };
  },

  "bond-show"({ store, now }, args, chat) {
    readArgs(args, [], ["companion"]);
    const companion = pick(store, args, chat);
    return { companion, bond: bondOf(store, companion, now) };
  },

  "bond-set"({ store, now }, args, chat) {
    const { companion, ...changes } = args;
    const id = pick(store, args, chat);
    const bond = setBond(store.autonomy(id).bond, changes, now);
    store.saveAutonomy(id, { bond });
    return { companion: id, bond: bondOf(store, id, now) };
  },

  "bond-reset"({ store }, args, chat) {
    readArgs(args, [], ["companion"]);
    const companion = pick(store, args, chat);
    store.saveAutonomy(companion, { bond: null });
    return { companion, bond: null };
  },

  /** Changes what is named of the profile, and shows all of it. */
  "companion-profile"({ store }, args, chat) {
    const { companion, ...changes } = readArgs(
      args,
      [],
      ["companion", "name", ...PROFILE_FIELDS],
    );
    const id = pick(store, { companion }, chat);
    if (Object.keys(changes).length > 0) {
      const profiles = store.index.profiles.map((profile) =>
        profile.id === id ? { ...profile, ...changes } : profile,
      );
      store.saveIndex({ profiles });
    }
    const { id: _, ...profile } = profileOf(store, id);
    return { companion: id, ...profile };
  },

  "trait-show"({ store }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    return { companion: id, traits: traitsOf(store, id) };
  },

  "trait-set"({ store }, args, chat) {
    readArgs(args, ["trait", "score"], ["companion", "pinned"]);
    const { trait, score, pinned } = args;
    const id = pick(store, args, chat);
    const { traits } = store.autonomy(id);
    store.saveAutonomy(id, {
      traits: setTrait(traits, { trait, score, pinned }),
    });
    return { companion: id, traits: traitsOf(store, id) };
  },

  "trait-reset"({ store }, args, chat) {
    readArgs(args, ["trait"], ["companion"]);
    const id = pick(store, args, chat);
    const { traits } = store.autonomy(id);
    store.saveAutonomy(id, { traits: resetTrait(traits, args) });
    return { companion: id, traits: traitsOf(store, id) };
  },

  /** The intent that is asked for, or the one that the traits lead to. */
  "intent-select"({ store }, args, chat) {
    readArgs(args, [], ["companion", "intent"]);
    const id = pick(store, args, chat);
    const scores = traitsOf(store, id);
    return {
      companion: id,
      ...selectIntent({ scores, requested: args.intent }),
    };
  },

  "budget-show"({ store, now }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    return { companion: id, ...reportBudget(store.autonomy(id).budget, now) };
  },

  /** null lifts the cap of a metric, or ends the quiet hours. */
  "budget-set"({ store, now }, args, chat) {
    const { companion, quietHours, ...limits } = readArgs(
      args,
      [],
      ["companion", "turns", "tokens", "costMicroUsd", "quietHours"],
    );
    const id = pick(store, { companion }, chat);
    let { budget } = store.autonomy(id);
    if (quietHours !== undefined) budget = setQuietHours(budget, quietHours);
    if (Object.keys(limits).length > 0) budget = setLimits(budget, limits);
    if (budget === store.autonomy(id).budget) throw invalid("turns");
    store.saveAutonomy(id, { budget });
    return { companion: id, ...reportBudget(budget, now) };
  },

  /** What an attempt really used. A figure nobody reported is left out. */
  "budget-settle"({ store, now }, args, chat) {
    readArgs(args, ["attempt", "usage"], ["companion"]);
    const id = pick(store, args, chat);
    const { attempt, usage } = args;
    const budget = settle(store.autonomy(id).budget, { attempt, usage });
    store.saveAutonomy(id, { budget });
    return { companion: id, ...reportBudget(budget, now) };
  },

  "sleep-start"({ store, now, quietSleep, fits }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    const used = readable(store.history(id));
    const run = { id: randomUUID(), now, used, startedAt: now };
    if (fits) {
      const bond = bondOf(store, id, now);
      run.fits = (items, basis) => fits(items, evaluationRubric(bond, run, { basis }, store.history(id), now));
    }
    const sleep = startSleep(store.autonomy(id).sleep, run);
    if (
      quietSleep &&
      !sleep.run.batches.some(({ basis }) =>
        basis.some((source) => "session" in source),
      )
    )
      throw new CommandError(
        "nothing_new",
        {},
        "No new messages to summarize.",
      );
    store.saveAutonomy(id, { sleep });
    return { companion: id, ...describeSleep(sleep) };
  },

  /** The next batch for this provider account, if the budget has room. */
  "sleep-next"({ store, now, automatic, quietSleep, fits, attempt = randomUUID(), review }, args, chat) {
    readArgs(
      args,
      ["personas", "provider", "account"],
      ["companion", "maximum"],
    );
    const id = pick(store, args, chat);
    const { provider, account, maximum } = args;
    const { companions } = store.index;
    const personas = readPersonas(args.personas);
    if (!automatic) requirePersona(companions, { id, personas });
    requireDisclosure(companions, { id, provider, account });
    const history = store.history(id);
    const { sleep, budget, attempts } = store.autonomy(id);
    if (!automatic && attempts.some((one) => one.kind === "sleep"))
      throw new CommandError("busy", {}, "Resolve the previous sleep request first.");
    const used = readable(history);
    const refused = refuseIfChanged(sleep, { now, used, history });
    if (refused) return endSleep(store, id, refused);
    const next = nextBatch(sleep, { attempt, used });
    const origin = "sleep";
    const taken = reserve(budget, {
      attempt,
      origin,
      now,
      maximum,
      quietSleep,
    });
    if (!taken.decision.allowed) {
      const { allowed: _, ...paused } = taken.decision;
      return { companion: id, ...describeSleep(sleep), paused };
    }
    const { batch, batches, items } = next;
    const rubric = evaluationRubric(
      bondOf(store, id, now),
      sleep.run,
      sleep.run.batches[batch - 1],
      history,
      now,
    );
    if (fits && !fits(items, rubric))
      throw new CommandError("too_long", {}, "The current sleep batch exceeds the message limit. Cancel and replan.");
    store.saveAutonomy(id, { sleep: next.sleep, budget: taken.budget, ...(review && { review }) });
    return {
      companion: id,
      attempt,
      batch,
      batches,
      items,
      ...(rubric && { rubric }),
    };
  },

  /** `result` has `summaries`, texts, and `drift`, steps of traits. */
  "sleep-finish"({ store, now, automatic }, args, chat) {
    readArgs(args, ["attempt", "result", "usage"], ["companion"]);
    const id = pick(store, args, chat);
    const { attempt, result, usage } = args;
    const history = store.history(id);
    const known = store.autonomy(id);
    if (!automatic && known.attempts.some((one) => one.attempt === attempt))
      throw new CommandError("busy", {}, "Wait for the reply to this sleep request.");
    const sleep = finishBatch(known.sleep, { attempt, result });
    const budget = settle(known.budget, { attempt, usage });
    const used = readable(history);
    const refused = refuseIfChanged(known.sleep, { now, used, history });
    if (refused) return endSleep(store, id, refused, { budget });
    store.saveAutonomy(id, { sleep, budget });
    return { companion: id, ...describeSleep(sleep) };
  },

  /** Writes the summaries, or ends as refused when something was forgotten. */
  "sleep-commit"({ store, now, verifiedReview }, args, chat) {
    readArgs(args, ["run"], ["companion"]);
    const id = pick(store, args, chat);
    const history = store.history(id);
    const used = readable(history);
    const { sleep, review } = store.autonomy(id);
    const previous = sleep.reports.find((one) => one.run === args.run && one.outcome === "committed");
    if (previous && !sleep.run) return { companion: id, report: describeReport(previous) };
    if (sleep.run?.id !== args.run || (review && verifiedReview !== review.run)) throw invalid("run");
    const bond = bondOf(store, id, now);
    return endSleep(
      store,
      id,
      commitSleep(sleep, { now, used, history, bond }),
    );
  },

  "sleep-cancel"({ store, now }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    const history = store.history(id);
    const { sleep } = store.autonomy(id);
    return endSleep(store, id, cancelSleep(sleep, { now, history }));
  },

  "sleep-undo"({ store, now }, args, chat) {
    readArgs(args, ["run"], ["companion"]);
    const id = pick(store, args, chat);
    const { run } = args;
    const before = store.history(id);
    const { sleep: slept } = store.autonomy(id);
    const undone = undoSleep(slept, { run, now, history: before });
    store.saveHistory(id, undone.history);
    store.saveAutonomy(id, { sleep: undone.sleep });
    const report = undone.sleep.reports.find((one) => one.run === run);
    return { companion: id, report: describeReport(report) };
  },

  /** The sleep that is going on and the latest reports, newest first. */
  "sleep-show"({ store, now }, args, chat) {
    readArgs(args, [], ["companion", "batch"]);
    const id = pick(store, args, chat);
    const { sleep, budget } = store.autonomy(id);
    const scheduled = admit(budget, { now, origin: "sleep", quietSleep: true });
    const reports = sleep.reports.slice(-MAX_REPORTS).reverse();
    const batch = args.batch ?? 1;
    const current = sleep.run?.batches[batch - 1];
    if (args.batch !== undefined && (!Number.isSafeInteger(batch) || !current)) throw invalid("batch");
    const review = current?.result && {
      run: sleep.run.id, batch, origin: "generated", sources: current.basis,
      ...current.result,
      ...(batch < sleep.run.batches.length && { nextBatch: batch + 1 }),
    };
    return {
      companion: id,
      ...describeSleep(sleep),
      ...(review && { review }),
      scheduled,
      ...(scheduled.reason === "bound_missing" && {
        hint: "Clear the cap for scheduled sleep or start manually with a positive estimate.",
      }),
      reports: reports.map(describeReport),
    };
  },

  "initiative-show"({ store, now }, args, chat) {
    readArgs(args, [], ["companion"]);
    return describeInitiative(store, pick(store, args, chat), now);
  },

  "initiative-set"({ store, now }, args, chat) {
    readArgs(args, [], ["companion", "enabled", "everyMinutes", "deliver"]);
    const { enabled, everyMinutes, deliver } = args;
    if (
      enabled === undefined &&
      everyMinutes === undefined &&
      deliver === undefined
    ) {
      throw invalid("enabled");
    }
    const id = pick(store, args, chat);
    const { initiative } = store.autonomy(id);
    store.saveAutonomy(id, {
      initiative: setInitiative(initiative, {
        enabled,
        everyMinutes,
        deliver,
        now,
      }),
    });
    return describeInitiative(store, id, now);
  },

  /** Stop outside of a turn. Only the operator's next message ends it. */
  "initiative-stop"({ store, now }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    const { initiative } = store.autonomy(id);
    store.saveAutonomy(id, {
      initiative: stopInitiative(initiative, { now }),
    });
    return describeInitiative(store, id, now);
  },

  /** Takes the next opportunity to speak first, if there is one now. */
  "initiative-claim"({ store, now, targetChat, notice, attempt = randomUUID() }, args, chat) {
    readArgs(args, [], ["companion", "maximum"]);
    const id = pick(store, args, chat);
    const { decision, ...taken } = claimInitiative(
      store.autonomy(id).initiative,
      { ...initiativeFrom(store, id, now), attempt, notice, maximum: args.maximum },
    );
    if (!decision.allowed) {
      const { allowed: _, ...paused } = decision;
      return { companion: id, paused };
    }
    store.saveAutonomy(id, taken);
    const { intent } = characterOf(store, id);
    const { chats } = store.index;
    const { chat: to } = chats.findLast(({ companion }) => companion === id);
    return { companion: id, chat: targetChat ?? to, attempt, intent };
  },

  /** The first of `members` writes the synthesis. */
  "council-create"({ store, now }, args) {
    readArgs(args, ["topic", "members"], ["limits"]);
    const { topic, members, limits } = args;
    requireAccounts(store, members);
    const council = createCouncil({
      id: randomUUID(),
      topicId: randomUUID(),
      topic,
      members,
      limits,
      now,
    });
    store.saveCouncil(council);
    return describeCouncil(council, now);
  },

  "council-round"(context, args) {
    const { action } = args;
    if (typeof action !== "string" || !Object.hasOwn(ROUND_ACTIONS, action)) {
      throw invalid("action");
    }
    return ROUND_ACTIONS[action](context, args);
  },

  /** The operator's word, and the operator's hand on the council. */
  "council-steer"(context, args) {
    const { action } = args;
    if (typeof action !== "string" || !Object.hasOwn(STEER_ACTIONS, action)) {
      throw invalid("action");
    }
    const [required, optional] = STEER_ACTIONS[action];
    readArgs(args, ["council", "action", ...required], optional);
    const { before, council } = openCouncil(context, args.council);
    return saveCouncil(context, before, steer(context, council, args));
  },

  /** Shares one memory of `companion` with `to`, or with every member. */
  "council-grant"(context, args) {
    readArgs(args, ["council", "companion", "memory"], ["to", "expiresAt"]);
    const { store, now } = context;
    const { companion: owner, memory, to, expiresAt } = args;
    if (!profileOf(store, owner)) throw new CommandError("unknown_companion");
    const { before, council } = openCouncil(context, args.council);
    requireOngoing(council);
    const own = ownWords(store, owner).find((one) => one.memory === memory);
    if (!own) throw new CommandError("memory_not_in_use");
    const id = randomUUID();
    const { text } = own;
    const share = { id, owner, memory, text, to, expiresAt, now };
    const after = shareMemory(council, share);
    const { recipients } = after.grants.at(-1);
    return {
      ...saveCouncil(context, before, after),
      grant: id,
      to: recipients,
    };
  },

  /** Takes the memory of a share back, with all that was made of it. */
  "council-revoke"(context, args) {
    readArgs(args, ["council", "grant"]);
    const { grant } = args;
    const { before, council } = openCouncil(context, args.council);
    const after = revokeShare(council, { grant, now: context.now });
    return { ...saveCouncil(context, before, after), grant };
  },

  /**
   * Lets one excluded entry back in, or takes that back with `withdraw`. `hash`
   * is the one that `council-status` shows beside the text.
   */
  "council-reauthorize"(context, args) {
    readArgs(
      args,
      ["council", "entry"],
      ["hash", "to", "expiresAt", "withdraw"],
    );
    const { now } = context;
    const { entry, hash, to, expiresAt, withdraw = false } = args;
    if (typeof withdraw !== "boolean") throw invalid("withdraw");
    if (withdraw) readArgs(args, ["council", "entry", "withdraw"]);
    else if (hash === undefined) throw invalid("hash");
    const { before, council } = openCouncil(context, args.council);
    requireOngoing(council);
    const after = withdraw
      ? withdrawReauthorization(council, { entry, now })
      : reauthorize(council, {
          id: randomUUID(),
          entry,
          hash,
          to,
          expiresAt,
          now,
        });
    return { ...saveCouncil(context, before, after), entry };
  },

  /**
   * All councils, one council with its room page by page, or with `turn` the
   * answer that is held there.
   */
  "council-status"(context, args) {
    readArgs(args, [], ["council", "after", "turn"]);
    const { store, now } = context;
    if (args.council === undefined) {
      readArgs(args, [], ["after"]);
      const all = afterId(store.councils.toReversed(), args.after);
      return councilPage(context, {}, "councils", all,
        (one) => describeCouncil(openCouncil(context, one.id).council, now),
        "council");
    }
    const { council } = openCouncil(context, args.council);
    if (args.turn !== undefined) {
      if (args.after !== undefined) throw invalid("after");
      const { id, member, status, reason, answer } = requireTurn(
        council,
        args.turn,
      );
      return {
        council: council.id,
        turn: id,
        ...member,
        status,
        reason,
        ...(status === "held" && {
          reviewReason: "Review this answer and all destination accounts before publishing.",
          members: council.members,
        }),
        answer,
      };
    }
    let { entries } = council;
    if (args.after !== undefined) {
      const place = entries.findIndex(({ id }) => id === args.after);
      if (place < 0) throw invalid("after");
      entries = entries.slice(place + 1);
    }
    const base = {
      ...describeCouncil(council, now),
      turns: council.turns.map(
        ({ id, member, round, kind, status, reason, fenced }) => ({
          turn: id,
          companion: member.companion,
          round,
          kind,
          status,
          reason,
          fenced,
        }),
      ),
      grants: council.grants.map(({ text: _, council: __, ...one }) => one),
      relations: council.relations,
    };
    return councilPage(context, base, "entries", entries,
      (one) => describeEntry(council, one, now), "id");
  },
};

/**
 * @param {{ store: import("./store.mjs").CompanionStore,
 *   settings: { contextBytes: number }, limits: { max: number },
 *   api?: number[], now: number }} context
 */
export function runCommand(context, name, args, chat) {
  if (!Object.hasOwn(COMMANDS, name)) throw new CommandError("unknown_command");
  if ("bondEnabled" in args && name !== "bond-set") throw invalid("bondEnabled");
  const given = fromForm(context.store, args, CommandError);
  // A seeded form sends both ways of setting each value. Reapplying an
  // unchanged score or XP would erase evidence or restart its clock.
  if ("bondEnabled" in args && "score" in args && "xp" in args) {
    const id = pick(context.store, given, chat);
    const current = bondFields(context.store, id, context.now);
    for (const field of ["stage", "score", "level", "xp"]) {
      if (given[field] === current[field]) delete given[field];
    }
    if (given.stage === "") delete given.stage;
  }
  return COMMANDS[name](context, given, chat);
}

export const COMMAND_IDS = Object.keys(COMMANDS);
