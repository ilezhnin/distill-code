// What a companion is and knows, as this plugin reads it, and the context pack
// that the host puts before each prompt of a chat the companion keeps.
//
// The host refuses a pack that is over one of its bounds as a whole, so the
// character and the marker of the reply go first and the history gets the room
// that is left. The host counts Unicode characters and the UTF-8 bytes of JSON.
//
// A chat can go to another provider account at any time. So every block with
// memories or history names the accounts that may receive it, and the host leaves
// it out of a prompt for any other. The character names none and goes to all.
// While no account is allowed, the pack holds the character alone.

import { bondStatus, localDay, realExchange } from "../src/bond/bond.mjs";
import { accountLabels } from "../src/identity/identity.mjs";
import { findSecret } from "../src/memory/secrets.mjs";
import {
  intentDirective,
  scoresOf,
  selectIntent,
} from "../src/traits/traits.mjs";

/** The host's bounds: blocks of a pack, and characters of a block, of all. */
export const MAX_BLOCKS = 8;
export const MAX_PACK_BYTES = 240 * 1024;
const LEGACY = {
  MAX_BLOCK_CHARS: 8000,
  MAX_PACK_CHARS: 24_000,
  FULL_ENOUGH: 6000,
};
const EXPANDED = {
  MAX_BLOCK_CHARS: 32_000,
  MAX_PACK_CHARS: 96_000,
  FULL_ENOUGH: 24_000,
};
const characters = (blocks) =>
  blocks.reduce((sum, { text }) => sum + [...text].length, 0);

/** The companion bound to a chat, or undefined. */
export function companionOf(store, chat) {
  return store.index.chats.find((bound) => bound.chat === chat)?.companion;
}

export function profileOf(store, id) {
  return store.index.profiles.find((profile) => profile.id === id);
}

export function allowedAccountsOf(store, id) {
  const { disclosures } = store.index.companions.find((one) => one.id === id);
  return accountLabels(disclosures);
}

export const inUse = (history) =>
  history.project().select(Number.MAX_SAFE_INTEGER).entries;

export const placeOf = ({ lineage, turn, messageId }) => ({
  lineage,
  turn,
  messageId,
});

/** Takes the lines with a secret out and names them, without their text. */
export function withoutSecrets(entries) {
  const told = [];
  const withheld = [];
  for (const entry of entries) {
    const secret = findSecret(entry.said);
    if (!secret) told.push(entry);
    else if ("memory" in entry.item) {
      withheld.push({ memory: entry.item.memory, secret });
    } else withheld.push({ ...placeOf(entry.item), secret });
  }
  return { told, withheld };
}

export function usedMemories(history) {
  return new Set(history.project().memories.map(({ item }) => item.memory));
}

export const traitsOf = (store, id, used = usedMemories(store.history(id))) =>
  scoresOf(store.autonomy(id).traits, used);

/** Who speaks, for whoever builds the prompt. */
export function characterOf(store, id, requested, used) {
  const { role, style, prompt, goals, boundaries } = profileOf(store, id);
  const scores = traitsOf(store, id, used);
  const intent = selectIntent({ scores, requested });
  return {
    role,
    style,
    prompt,
    goals,
    boundaries,
    traits: scores.map(({ trait, score }) => ({ trait, score })),
    intent,
    directive: intentDirective(intent),
  };
}

function describeCharacter(
  name,
  { role, style, prompt, goals, boundaries, traits },
) {
  const leaning = traits.filter(({ score }) => score !== 0);
  return [
    `You are ${name}.`,
    role && `Role: ${role}`,
    style && `Style: ${style}`,
    prompt && `Instructions: ${prompt}`,
    goals.length > 0 && "Goals:",
    ...goals.map((one) => `- ${one}`),
    boundaries.length > 0 && "Boundaries:",
    ...boundaries.map((one) => `- ${one}`),
    leaning.length > 0 &&
      `Traits from -100 to 100: ${leaning.map(({ trait, score }) => `${trait} ${score}`).join(", ")}.`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Cuts a text into blocks, between two lines where that wastes little room. */
function toBlocks(label, text, { MAX_BLOCK_CHARS, FULL_ENOUGH }) {
  const blocks = [];
  const chars = [...text];
  for (let start = 0; start < chars.length; ) {
    let end = Math.min(start + MAX_BLOCK_CHARS, chars.length);
    if (end < chars.length) {
      const line = chars.lastIndexOf("\n", end - 1) + 1;
      if (line - start >= FULL_ENOUGH) end = line;
    }
    const part = chars.slice(start, end).join("").trim();
    if (part !== "") blocks.push(part);
    start = end;
  }
  return blocks.map((part, place) => ({
    label: place === 0 ? label : `${label}, part ${place + 1}`,
    text: part,
  }));
}

export function bondOf(store, id, now, used) {
  const { bond } = store.autonomy(id);
  if (!bond) return null;
  const history = store.history(id);
  return bondStatus(
    bond,
    history.toJSON().ledger.exchanges,
    used ?? usedMemories(history),
    now,
  );
}

export function presenceOf(store, id, now) {
  const { starters, returners, returnAfterMinutes } = profileOf(store, id);
  const hour = new Date(now).getHours();
  const period =
    hour < 5
      ? "night"
      : hour < 12
        ? "morning"
        : hour < 18
          ? "afternoon"
          : hour < 22
            ? "evening"
            : "night";
  let last = null;
  for (const exchange of store.history(id).toJSON().ledger.exchanges) {
    if (exchange.startedAt <= now && realExchange(exchange))
      last = Math.max(last ?? 0, exchange.startedAt);
  }
  const first = last === null;
  const returning = !first && now - last >= returnAfterMinutes * 60000;
  const absence = first ? "first meeting" : returning ? "returning" : "recent";
  const choices = first ? starters : returning ? returners : [];
  const day = localDay(now);
  const greeting = choices.length
    ? choices[Math.abs(day) % choices.length]
    : null;
  return { period, absence, greeting };
}

export function presenceKey(store, id, now) {
  if (!profileOf(store, id).timeAware && !store.autonomy(id).bond?.enabled)
    return null;
  if (!profileOf(store, id).timeAware) return String(localDay(now));
  const { period, absence } = presenceOf(store, id, now);
  return [localDay(now), period, absence].join("/");
}

function currentContext(store, id, now, used) {
  const enabled = store.autonomy(id).bond?.enabled;
  if (!enabled && !profileOf(store, id).timeAware) return null;
  const aware = profileOf(store, id).timeAware;
  const { period, absence, greeting } = aware ? presenceOf(store, id, now) : {};
  const stage = enabled && bondOf(store, id, now, used).stage;
  // Even maximal names, guidance and greeting together fit in 1024 characters.
  return [
    aware && "Local time: " + period + ". Absence: " + absence + ".",
    greeting && "Suggested greeting: " + greeting,
    stage && "Stage: " + stage.name,
    stage && stage.guidance,
  ]
    .filter(Boolean)
    .join("\n");
}

function recordBlocks(label, entries, { MAX_BLOCK_CHARS }) {
  const blocks = [];
  for (const row of entries) {
    let block = blocks.at(-1);
    if (!block || block.chars + 1 + row.chars > MAX_BLOCK_CHARS) {
      const title = blocks.length ? label + ", part " + (blocks.length + 1) : label;
      block = { label: title, rows: [], chars: 0, wire: 0 };
      blocks.push(block);
    }
    block.chars += row.chars + (block.rows.length ? 1 : 0);
    block.wire += row.wire + (block.rows.length ? 2 : 0); // JSON escapes each newline.
    block.rows.push(row.line);
  }
  return blocks;
}

/**
 * The pack of a companion as `context.set` takes it, and what is not in it:
 * `withheld` names lines with a secret, `omitted` counts what had no room.
 * @param {import("./store.mjs").CompanionStore} store
 * @param {string} id
 * @param {{ contextBytes: number }} settings
 */
export function buildPack(
  store,
  id,
  { contextBytes },
  now = Date.now(),
  { api = [1, 0], chat = "" } = {},
) {
  const limits = api[0] === 1 && api[1] >= 5 ? EXPANDED : LEGACY;
  const view = store.history(id).project(limits.MAX_BLOCK_CHARS);
  const used = new Set(view.memories.map(({ item }) => item.memory));
  const character = characterOf(store, id, undefined, used);
  const { name } = profileOf(store, id);
  const blocks = [
    ...toBlocks("Who you are", describeCharacter(name, character), limits),
    { label: "How to begin your reply", text: character.directive },
  ];
  const allowedAccounts = allowedAccountsOf(store, id);
  if (allowedAccounts.length === 0) {
    return { blocks, shared: false, withheld: [], omitted: null };
  }
  const current = currentContext(store, id, now, used);
  if (current)
    blocks.push({ label: "Current context", text: current, allowedAccounts });
  const room = limits.MAX_PACK_CHARS - characters(blocks);
  if (room < 0 || blocks.length > MAX_BLOCKS)
    throw new RangeError("The companion profile exceeds the host context limit.");
  const fit = (limit) => {
    // The history selects whole memories and exchanges, newest first.
    const { entries, omitted } = view.select(limit);
    const { told, withheld } = withoutSecrets(entries);
    const memories = told.filter(({ item }) => "memory" in item);
    const messages = told.filter(({ item }) => !("memory" in item));
    const personal = [
      ...recordBlocks("What you remember, one record in a line", memories, limits),
      ...recordBlocks("Recent conversation, oldest first", messages, limits),
    ];
    if (personal.length + blocks.length > MAX_BLOCKS ||
        personal.reduce((n, part) => n + part.chars, 0) > room) return null;
    const headers = personal.map(({ label }) => ({ label, text: "", allowedAccounts }));
    const params = { chat, blocks: [...blocks, ...headers], allowedAccounts };
    const bytes = Buffer.byteLength(JSON.stringify(params)) +
      personal.reduce((n, part) => n + part.wire, 0);
    if (bytes > MAX_PACK_BYTES) return null;
    for (const [i, part] of personal.entries()) headers[i].text = part.rows.join("\n");
    return { blocks: params.blocks, shared: true, withheld, omitted };
  };

  // Try once in the common case. At most 18 further probes for 192000 bytes.
  // Never cut the serialized JSON or drop an account restriction to make it fit.
  let high = Math.min(contextBytes, limits === LEGACY ? room : room * 4);
  let best = fit(high);
  if (best) return best;
  let low = 0;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = fit(mid);
    if (candidate) {
      best = candidate;
      low = mid + 1;
    } else high = mid;
  }
  if (!best) throw new RangeError("The context exceeds the host byte limit.");
  return best;
}
