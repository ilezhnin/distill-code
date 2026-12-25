// What the operator can do with the companions. Every command comes from the
// operator, because only the app's own controls can invoke one, so every memory
// written here has the operator as its author.
//
// A command is `run(context, args, chat)`. It works on the companion that
// `args.companion` names, or else on the one bound to `chat`. It saves before it
// answers, and one that is refused has saved nothing.

import { randomUUID } from "node:crypto";

import {
  addCompanion,
  allowDisclosure,
  linkPersona,
  personaFingerprint,
  unlinkPersona,
  withdrawDisclosure,
} from "../src/identity/identity.mjs";
import { MemoryBook } from "../src/memory/memory-book.mjs";
import { findSecret } from "../src/memory/secrets.mjs";

const MAX_NAME = 80;
const MAX_MEMORY = 4000;
/** How much of the memories one answer lists. The host limits a line. */
const PAGE_BYTES = 128 * 1024;
const MAX_PLACES = 100;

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
      ["companion", "contextBytes"],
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
      text: told.map(({ line }) => `${line}\n`).join(""),
      items: told.map(({ item }) => item),
      omitted,
      withheld,
    };
  },
};

/**
 * @param {{ store: import("./store.mjs").CompanionStore,
 *   settings: { contextBytes: number }, limits: { max: number } }} context
 */
export function runCommand(context, name, args, chat) {
  if (!Object.hasOwn(COMMANDS, name)) throw new CommandError("unknown_command");
  return COMMANDS[name](context, args, chat);
}

export const COMMAND_IDS = Object.keys(COMMANDS);
