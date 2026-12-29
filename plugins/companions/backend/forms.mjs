// The app shows a command as a form, and a form has texts, numbers, choices and
// switches only. This turns what was typed there into the arguments a command
// takes: a companion can be named instead of given by its id, and a list or an
// object is put together from plain fields. Those fields have names of their own,
// because the host holds an argument to the type of the field with its name. An
// argument that already has its own shape passes as it is.

import { nextSpeaker } from "../src/council/control.mjs";

const MESSAGES = {
  ambiguous_companion:
    "More than one companion has this name. Use its ID instead.",
  account_required:
    "A member has no allowed provider account. Allow one for it first.",
  account_ambiguous:
    "A member has several allowed accounts. Write it as Name @ provider/account.",
};

/** @type {[target: string, fields: Record<string, string>][]} */
const AMOUNTS = [
  ["usage", { usedTokens: "tokens", usedCostMicroUsd: "costMicroUsd" }],
  ["maximum", { maxTokens: "tokens", maxCostMicroUsd: "costMicroUsd" }],
  ["limits", { rounds: "rounds", minutes: "minutes" }],
];

const refuse = (Refused, code) => new Refused(code, {}, MESSAGES[code]);

const parts = (text, separator) =>
  text
    .split(separator)
    .map((part) => part.trim())
    .filter((part) => part !== "");

/** The id of a companion that is named. What nobody is called stays as it is. */
function idOf(store, value, Refused) {
  if (typeof value !== "string") return value;
  const { profiles } = store.index;
  if (profiles.some(({ id }) => id === value)) return value;
  const wanted = value.trim().toLowerCase();
  const found = profiles.filter(({ name }) => name.toLowerCase() === wanted);
  if (found.length > 1) throw refuse(Refused, "ambiguous_companion");
  return found[0]?.id ?? value;
}

/** "Mira, Otto @ provider/account", each with its one allowed account. */
function membersOf(store, text, Refused) {
  return parts(text, ",").map((member) => {
    const [name, account] = member.split(/\s@\s/);
    const companion = idOf(store, name, Refused);
    const known = store.index.companions.find(({ id }) => id === companion);
    if (!known) throw new Refused("unknown_companion");
    const allowed = known.disclosures.filter(
      (one) =>
        account === undefined ||
        `${one.provider}/${one.account}` === account.trim(),
    );
    if (allowed.length === 0) throw refuse(Refused, "account_required");
    if (allowed.length > 1) throw refuse(Refused, "account_ambiguous");
    return { companion, ...allowed[0] };
  });
}

/**
 * The arguments of a command, whatever way they were given. An argument that is
 * given in both ways is refused.
 * @param {import("./store.mjs").CompanionStore} store
 * @param {Record<string, unknown>} args
 * @param {typeof import("./commands.mjs").CommandError} Refused What it throws.
 */
export function fromForm(store, args, Refused) {
  const next = { ...args };
  const put = (field, target, value) => {
    if (args[target] !== undefined) {
      throw new Refused("invalid_params", { argument: field });
    }
    delete next[field];
    next[target] = value;
  };
  if ("bondEnabled" in args) put("bondEnabled", "enabled", args.bondEnabled);
  if (typeof args.companion === "string")
    next.companion = idOf(store, args.companion, Refused);
  for (const prefix of ["", "used", "max"]) {
    const cost = prefix ? `${prefix}Cost` : "cost";
    const field = cost + "Usd";
    if (!(field in args)) continue;
    const value = args[field];
    // Parse decimals so binary rounding cannot lose a unit.
    const match =
      typeof value === "number" &&
      /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(value));
    if (value === null && !prefix) put(field, "costMicroUsd", null);
    else {
      const units = match && Number(match[1] + (match[2] ?? "").padEnd(6, "0"));
      if (!Number.isSafeInteger(units))
        throw new Refused("invalid_params", { argument: field });
      put(field, cost + "MicroUsd", units);
    }
  }
  for (const [field, metric] of [
    ["clearTokens", "tokens"],
    ["clearCost", "costMicroUsd"],
  ]) {
    if (!(field in args)) continue;
    // The sidebar sends the existing cap even when its removal is checked.
    const seeded =
      "turns" in args && next.companion &&
      next[metric] === store.autonomy(next.companion).budget.limits[metric];
    if (
      typeof args[field] !== "boolean" ||
      (args[field] && next[metric] != null && !seeded)
    )
      throw new Refused("invalid_params", { argument: field });
    delete next[field];
    if (args[field]) next[metric] = null;
  }
  for (const [key, target] of [
    ["starterList", "starters"],
    ["returnerList", "returners"],
  ]) {
    const text = args[key];
    if (typeof text === "string") {
      put(
        key,
        target,
        text.trim().toLowerCase() === "off" ? [] : parts(text, /\r?\n/),
      );
    }
  }
  if (typeof args.memoryIds === "string") {
    next.memoryIds = parts(args.memoryIds, /[,;\n]/);
  }
  if ("rulesJson" in args) {
    if (typeof args.rulesJson !== "string")
      throw new Refused("invalid_params", { argument: "rulesJson" });
    let rules;
    try {
      rules = JSON.parse(args.rulesJson);
    } catch {
      throw new Refused("invalid_params", { argument: "rulesJson" });
    }
    put("rulesJson", "rules", rules);
  }
  if (typeof args.goalList === "string") {
    put("goalList", "goals", parts(args.goalList, /[;\n]/));
  }
  for (const [target, fields] of AMOUNTS) {
    const given = Object.keys(fields).filter((field) => field in next);
    const value = given.map((field) => [fields[field], next[field]]);
    for (const field of given) put(field, target, Object.fromEntries(value));
  }
  const { answerText, dissent, summary, personaInstructions } = args;
  if (answerText !== undefined) {
    let sources;
    if (args.sources !== undefined) {
      if (typeof args.sources !== "string") throw new Refused("invalid_params", { argument: "sources" });
      sources = args.sources.split(/[,\n]/).map((one) => one.trim());
      if (sources.includes("") || new Set(sources).size !== sources.length)
        throw new Refused("invalid_params", { argument: "sources" });
      delete next.sources;
    }
    put("answerText", "answer", {
      text: answerText,
      ...(sources && { sources }),
      ...(dissent !== undefined && { dissent }),
    });
    delete next.dissent;
    // Nobody said what it used, which is not the same as nothing.
    next.usage ??= {};
  }
  if (summary !== undefined) {
    put("summary", "result", {
      summaries: [summary],
      drift: [],
      bondDelta: args.bondDelta,
    });
    delete next.bondDelta;
    next.usage ??= {};
  }
  if (typeof args.memberNames === "string")
    put("memberNames", "members", membersOf(store, args.memberNames, Refused));
  if (personaInstructions !== undefined) {
    const fail = () => { throw new Refused("invalid_params", { argument: "personaInstructions" }); };
    if (typeof personaInstructions !== "string") fail();
    const room = store.council(args.council);
    const members = next.members ?? room?.members;
    const target = next.companion ?? (args.action === "next" && room ? nextSpeaker(room)?.member.companion : undefined);
    const linked = store.index.companions.filter(({ id, persona }) =>
      persona && (target ? id === target : !members || members.some((one) => one.companion === id)));
    const locator = args.persona ?? linked[0]?.persona.locator;
    let personas;
    if (members && personaInstructions.trimStart().startsWith("[")) {
      try {
        personas = JSON.parse(personaInstructions);
      } catch {
        fail();
      }
      if (!Array.isArray(personas) ||
          personas.some((one) => typeof one?.locator !== "string" ||
            typeof one.name !== "string" || typeof one.instructions !== "string" ||
            Object.keys(one).length !== 3) ||
          new Set(personas.map((one) => one.locator)).size !== personas.length) fail();
    } else {
      if (!args.persona && linked.length > 1) fail();
      personas = locator ? [{ locator, name: locator, instructions: personaInstructions }] : [];
    }
    put("personaInstructions", "personas", personas);
  }
  if (typeof args.boundaryList === "string") {
    put("boundaryList", "boundaries", parts(args.boundaryList, /[;\n]/));
  }
  if (typeof args.quietTimes === "string") {
    const [start, end] = parts(args.quietTimes, "-");
    const isOff = ["", "off"].includes(args.quietTimes.trim().toLowerCase());
    put("quietTimes", "quietHours", isOff ? null : { start, end });
  }
  if (typeof args.sharedWith === "string") {
    const names = parts(args.sharedWith, ",");
    put(
      "sharedWith",
      "to",
      names.map((name) => idOf(store, name, Refused)),
    );
  }
  if (typeof args.to === "string") next.to = idOf(store, args.to, Refused);
  return next;
}
