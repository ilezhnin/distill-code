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

import { randomUUID } from "node:crypto";

import {
  reportBudget,
  reserve,
  setLimits,
  setQuietHours,
  settle,
} from "../src/budget/budget.mjs";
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
  return {
    role,
    style,
    boundaries,
    traits: scores.map(({ trait, score }) => ({ trait, score })),
    intent: selectIntent({ scores, requested }),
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
