// What the operator can do with the companions. Every command comes from the
// operator, because only the app's own controls can invoke one, so every memory
// written here has the operator as its author.
//
// A command is `run(context, args, chat)`. It works on the companion that
// `args.companion` names, or else on the one bound to `chat`. It saves before it
// answers, and one that is refused has saved nothing.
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

import {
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
import { MemoryBook } from "../src/memory/memory-book.mjs";
import { findSecret } from "../src/memory/secrets.mjs";
import {
  cancelSleep,
  commitSleep,
  describeReport,
  finishBatch,
  nextBatch,
  phaseOf,
  refuseIfChanged,
  startSleep,
  undoSleep,
} from "../src/sleep/sleep.mjs";
import {
  addDrift,
  intentDirective,
  resetTrait,
  scoresOf,
  selectIntent,
  setTrait,
} from "../src/traits/traits.mjs";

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
  unknown_council: "No council has this id.",
  memory_not_in_use: "The companion does not have this memory in use.",
};

/** A refusal. `details` names arguments and ids, never what was said. */
export class CommandError extends Error {
  constructor(code, details = {}) {
    super(MESSAGES[code]);
    this.name = "CommandError";
    this.code = code;
    this.details = details;
  }
}

const invalid = (argument) => new CommandError("invalid_params", { argument });

/** An unknown argument is refused: a misspelt one would be ignored in silence. */
function readArgs(args, required, optional = []) {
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
function readPersonas(value) {
  if (!Array.isArray(value)) throw invalid("personas");
  return value.map((persona) => ({
    locator: persona?.locator,
    fingerprint: personaFingerprint(persona),
  }));
}

/** The companion bound to a chat, or undefined. */
export function companionOf(store, chat) {
  return store.index.chats.find((bound) => bound.chat === chat)?.companion;
}

export function profileOf(store, id) {
  return store.index.profiles.find((profile) => profile.id === id);
}

function pick(store, args, chat) {
  const id = args.companion ?? companionOf(store, chat);
  if (id === undefined) throw new CommandError("companion_required");
  if (!profileOf(store, id)) throw new CommandError("unknown_companion");
  return id;
}

const bookOf = (history) => MemoryBook.open(history.toJSON().memories);

const HERE = { provider: "here", account: "here" };

/**
 * The memories and the messages that are in use, each with its text. Only a
 * context tells them, because the history withholds more than the book knows.
 * This one has no limit, is for nobody but this file and never leaves it.
 */
function inUse(history) {
  const id = history.toJSON().companion;
  const persona = {
    locator: "here",
    fingerprint: personaFingerprint({ name: "", instructions: "" }),
  };
  const { text, items } = history.context({
    companions: [{ id, persona, disclosures: [HERE] }],
    personas: [persona],
    ...HERE,
    limit: Number.MAX_SAFE_INTEGER,
  });
  return withTexts(text, items);
}

/** Joins every line of a context with the item it comes from. */
function withTexts(text, items) {
  const lines = text.split("\n");
  return items.map((item, place) => {
    const record = JSON.parse(lines[place]);
    return { item, line: lines[place], said: record.memory ?? record.text };
  });
}

const placeOf = ({ lineage, turn, messageId }) => ({
  lineage,
  turn,
  messageId,
});

/** Letters and digits only, as the memory book compares two statements. */
const wording = (text) =>
  text
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]|\p{DI}/gu, "")
    .toUpperCase();

/**
 * The messages in use that still have the old words in them. The host cannot
 * say yet which replies saw a memory, so the operator is shown at least these
 * and can forget them too.
 */
function stillSaid(history, oldText) {
  const old = wording(oldText);
  return inUse(history)
    .filter(
      ({ item, said }) => "messageId" in item && wording(said).includes(old),
    )
    .slice(0, MAX_PLACES)
    .map(({ item }) => placeOf(item));
}

/** A memory as the operator sees it: stale too when its evidence is gone. */
function describe(memory, used) {
  const isStale = memory.status === "active" && !used.has(memory.id);
  return isStale ? { ...memory, status: "stale" } : memory;
}

function usedMemories(history) {
  return new Set(
    inUse(history).flatMap(({ item }) =>
      "memory" in item ? [item.memory] : [],
    ),
  );
}

/** What is in use, as sleep reads it. */
const readable = (history) =>
  inUse(history).map(({ item, line, said }) => ({
    source: "memory" in item ? { memory: item.memory } : item.source,
    author: JSON.parse(line).author,
    text: said,
  }));

const traitsOf = (store, id) =>
  scoresOf(store.autonomy(id).traits, usedMemories(store.history(id)));

/** Who speaks, for whoever builds the prompt. */
function characterOf(store, id, requested) {
  const { role, style, boundaries } = profileOf(store, id);
  const scores = traitsOf(store, id);
  const intent = selectIntent({ scores, requested });
  return {
    role,
    style,
    boundaries,
    traits: scores.map(({ trait, score }) => ({ trait, score })),
    intent,
    directive: intentDirective(intent),
  };
}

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
function endSleep(store, id, { sleep, history, steps }, changes = {}) {
  const { traits, skipped } = addDrift(store.autonomy(id).traits, steps);
  store.saveHistory(id, history);
  store.saveAutonomy(id, { ...changes, sleep, traits });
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
    everyMinutes,
    lastAt,
    stopped: isStopped(initiative, exchanges),
    next: enabled ? nextOpportunity(initiative, exchanges) : null,
    decision: checkInitiative(initiative, {
      ...initiativeFrom(store, id, now),
      // Whether a cap has room for a real turn is only known with its size.
      maximum: { tokens: 0, costMicroUsd: 0 },
    }),
  };
}

const initiativeFrom = (store, id, now) => ({
  now,
  exchanges: exchangesOf(store, id),
  hasChat: store.index.chats.some(({ companion }) => companion === id),
  budget: store.autonomy(id).budget,
});

/** The memories of a companion that are in use, with their texts. */
const ownMemories = (store, id) =>
  inUse(store.history(id)).flatMap(({ item, said }) =>
    "memory" in item ? [{ memory: item.memory, text: said }] : [],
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
function pageOf(list, describeOne) {
  const page = [];
  let size = 0;
  for (const one of list) {
    const line = describeOne(one);
    size += Buffer.byteLength(JSON.stringify(line));
    if (size > PAGE_BYTES && page.length > 0) break;
    page.push(line);
  }
  return page;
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
    const attempt = randomUUID();
    const next = requestTurn(council, { id: attempt, companion, maximum, now });
    const { request, waiting } = next;
    if (!request) {
      const saved = saveCouncil(context, before, next.council);
      return waiting ? { ...saved, paused: waiting } : saved;
    }
    const { companion: id, provider, account } = request;
    const { companions } = store.index;
    requirePersona(companions, { id, personas: readPersonas(args.personas) });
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
    const own = ownMemories(store, member.companion);
    const after = publishTurn(council, { turn: args.turn, own, now });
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

const COMMANDS = {
  "companion-create"({ store }, args) {
    const name = readName(readArgs(args, ["name"]).name);
    const id = randomUUID();
    store.saveIndex({
      companions: addCompanion(store.index.companions, { id }),
      profiles: [...store.index.profiles, { id, name }],
    });
    return { companion: id, name };
  },

  "companion-list"({ store }, args) {
    readArgs(args, []);
    const { companions, profiles, chats } = store.index;
    return {
      companions: profiles.map(({ id, name }) => {
        const { persona, disclosures } = companions.find(
          (companion) => companion.id === id,
        );
        const { ledger, memories } = store.history(id).toJSON();
        return {
          companion: id,
          name,
          persona: persona?.locator ?? null,
          accounts: disclosures,
          chats: chats
            .filter(({ companion }) => companion === id)
            .map(({ chat }) => chat),
          turns: ledger.exchanges.length,
          memories: memories.memories.length,
        };
      }),
    };
  },

  /** Links the persona at `args.persona`, binds `chat`, or does both. */
  "companion-bind"({ store }, args, chat) {
    readArgs(args, ["companion"], ["persona", "personas"]);
    const id = pick(store, args, chat);
    let { companions, chats } = store.index;
    if (args.persona === undefined && chat === undefined) {
      throw invalid("persona");
    }
    if (args.persona !== undefined) {
      const personas = readPersonas(args.personas);
      const persona = personas.find(({ locator }) => locator === args.persona);
      if (!persona) throw invalid("persona");
      companions = linkPersona(companions, { id, persona, personas });
    }
    if (chat !== undefined) {
      const bound = companionOf(store, chat);
      if (bound !== undefined && bound !== id) {
        throw new CommandError("chat_taken", { companion: bound });
      }
      if (bound === undefined) chats = [...chats, { chat, companion: id }];
    }
    store.saveIndex({ companions, chats });
    return { companion: id };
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
    const said = stillSaid(next, old.text);
    store.saveHistory(companion, next);
    return { companion, memory: id, replaced: memory, stillSaid: said };
  },

  /** Forgets a memory, whole messages, or both. */
  "memory-forget"({ store }, args, chat) {
    readArgs(args, [], ["companion", "memory", "messages"]);
    const { memory, messages = [] } = args;
    if (memory === undefined && args.messages === undefined) {
      throw invalid("memory");
    }
    const companion = pick(store, args, chat);
    const history = store.history(companion);
    // A misspelt id would be a mark for nothing and look like success.
    const old = memory === undefined ? null : bookOf(history).inspect(memory);
    const memories = old ? [memory] : [];
    const next = history.revoke({ memories, messages });
    const said = old ? stillSaid(next, old.text) : [];
    store.saveHistory(companion, next);
    return { companion, forgotten: memories, stillSaid: said };
  },

  /** One memory with its evidence, or all of them page by page. */
  "memory-inspect"({ store }, args, chat) {
    readArgs(args, [], ["companion", "memory", "after"]);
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
    const memories = [];
    let size = 0;
    for (const memory of all) {
      const { id, author, kind, text, status, replacedBy } = describe(
        memory,
        used,
      );
      const line = { id, author, kind, text, status, replacedBy };
      size += Buffer.byteLength(JSON.stringify(line));
      if (size > PAGE_BYTES && memories.length > 0) break;
      memories.push(line);
    }
    return { companion, memories, more: memories.length < all.length };
  },

  /**
   * What this provider account would be told now. A line with a secret in it is
   * left out and named in `withheld`.
   */
  "context-preview"({ store, settings, limits }, args, chat) {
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
    const { text, items, omitted } = store.history(id).context({
      companions: store.index.companions,
      personas: readPersonas(args.personas),
      provider: args.provider,
      account: args.account,
      limit,
    });
    const told = [];
    const withheld = [];
    for (const entry of withTexts(text, items)) {
      const secret = findSecret(entry.said);
      if (!secret) told.push(entry);
      else if ("memory" in entry.item) {
        withheld.push({ memory: entry.item.memory, secret });
      } else withheld.push({ ...placeOf(entry.item), secret });
    }
    return {
      companion: id,
      name: profileOf(store, id).name,
      character: characterOf(store, id, args.intent),
      text: told.map(({ line }) => `${line}\n`).join(""),
      items: told.map(({ item }) => item),
      omitted,
      withheld,
    };
  },

  /** Changes what is named of the profile, and shows all of it. */
  "companion-profile"({ store }, args, chat) {
    const { companion, ...changes } = readArgs(
      args,
      [],
      ["companion", "name", "role", "style", "boundaries"],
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

  "sleep-start"({ store, now }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    const used = readable(store.history(id));
    const run = { id: randomUUID(), now, used };
    const sleep = startSleep(store.autonomy(id).sleep, run);
    store.saveAutonomy(id, { sleep });
    return { companion: id, ...describeSleep(sleep) };
  },

  /** The next batch for this provider account, if the budget has room. */
  "sleep-next"({ store, now }, args, chat) {
    readArgs(
      args,
      ["personas", "provider", "account"],
      ["companion", "maximum"],
    );
    const id = pick(store, args, chat);
    const { provider, account, maximum } = args;
    const { companions } = store.index;
    const personas = readPersonas(args.personas);
    requirePersona(companions, { id, personas });
    requireDisclosure(companions, { id, provider, account });
    const history = store.history(id);
    const { sleep, budget } = store.autonomy(id);
    const used = readable(history);
    const refused = refuseIfChanged(sleep, { now, used, history });
    if (refused) return endSleep(store, id, refused);
    const attempt = randomUUID();
    const next = nextBatch(sleep, { attempt, used });
    const origin = "sleep";
    const taken = reserve(budget, { attempt, origin, now, maximum });
    if (!taken.decision.allowed) {
      const { allowed: _, ...paused } = taken.decision;
      return { companion: id, ...describeSleep(sleep), paused };
    }
    store.saveAutonomy(id, { sleep: next.sleep, budget: taken.budget });
    const { batch, batches, items } = next;
    return { companion: id, attempt, batch, batches, items };
  },

  /** `result` has `summaries`, texts, and `drift`, steps of traits. */
  "sleep-finish"({ store, now }, args, chat) {
    readArgs(args, ["attempt", "result", "usage"], ["companion"]);
    const id = pick(store, args, chat);
    const { attempt, result, usage } = args;
    const history = store.history(id);
    const known = store.autonomy(id);
    const sleep = finishBatch(known.sleep, { attempt, result });
    const budget = settle(known.budget, { attempt, usage });
    const used = readable(history);
    const refused = refuseIfChanged(known.sleep, { now, used, history });
    if (refused) return endSleep(store, id, refused, { budget });
    store.saveAutonomy(id, { sleep, budget });
    return { companion: id, ...describeSleep(sleep) };
  },

  /** Writes the summaries, or ends as refused when something was forgotten. */
  "sleep-commit"({ store, now }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    const history = store.history(id);
    const used = readable(history);
    const { sleep } = store.autonomy(id);
    return endSleep(store, id, commitSleep(sleep, { now, used, history }));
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
  "sleep-show"({ store }, args, chat) {
    readArgs(args, [], ["companion"]);
    const id = pick(store, args, chat);
    const { sleep } = store.autonomy(id);
    const reports = sleep.reports.slice(-MAX_REPORTS).reverse();
    return {
      companion: id,
      ...describeSleep(sleep),
      reports: reports.map(describeReport),
    };
  },

  "initiative-show"({ store, now }, args, chat) {
    readArgs(args, [], ["companion"]);
    return describeInitiative(store, pick(store, args, chat), now);
  },

  "initiative-set"({ store, now }, args, chat) {
    readArgs(args, [], ["companion", "enabled", "everyMinutes"]);
    const { enabled, everyMinutes } = args;
    if (enabled === undefined && everyMinutes === undefined) {
      throw invalid("enabled");
    }
    const id = pick(store, args, chat);
    const { initiative } = store.autonomy(id);
    store.saveAutonomy(id, {
      initiative: setInitiative(initiative, { enabled, everyMinutes, now }),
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
  "initiative-claim"({ store, now }, args, chat) {
    readArgs(args, [], ["companion", "maximum"]);
    const id = pick(store, args, chat);
    const attempt = randomUUID();
    const { decision, ...taken } = claimInitiative(
      store.autonomy(id).initiative,
      { ...initiativeFrom(store, id, now), attempt, maximum: args.maximum },
    );
    if (!decision.allowed) {
      const { allowed: _, ...paused } = decision;
      return { companion: id, paused };
    }
    store.saveAutonomy(id, taken);
    const { intent } = characterOf(store, id);
    const { chats } = store.index;
    const { chat: to } = chats.findLast(({ companion }) => companion === id);
    return { companion: id, chat: to, attempt, intent };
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
    const own = ownMemories(store, owner).find((one) => one.memory === memory);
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
      readArgs(args, []);
      const all = store.councils.toReversed();
      const councils = pageOf(all, (one) =>
        describeCouncil(openCouncil(context, one.id).council, now),
      );
      return { councils, more: councils.length < all.length };
    }
    const { council } = openCouncil(context, args.council);
    if (args.turn !== undefined) {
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
        answer,
      };
    }
    let { entries } = council;
    if (args.after !== undefined) {
      const place = entries.findIndex(({ id }) => id === args.after);
      if (place < 0) throw invalid("after");
      entries = entries.slice(place + 1);
    }
    const page = pageOf(entries, (one) => describeEntry(council, one, now));
    return {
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
      entries: page,
      more: page.length < entries.length,
    };
  },
};

/**
 * @param {{ store: import("./store.mjs").CompanionStore,
 *   settings: { contextBytes: number }, limits: { max: number },
 *   now: number }} context
 */
export function runCommand(context, name, args, chat) {
  if (!Object.hasOwn(COMMANDS, name)) throw new CommandError("unknown_command");
  return COMMANDS[name](context, args, chat);
}

export const COMMAND_IDS = Object.keys(COMMANDS);
