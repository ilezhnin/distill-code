// Companion identity: a fixed UUID, the persona linked to it, and the provider
// accounts that may receive its context.
//
// A companion is plain data that survives JSON:
//
//   {
//     id: "<lowercase UUID>",
//     persona: { locator, fingerprint } | null,
//     disclosures: [{ provider, account }],
//   }
//
// Every function but personaFingerprint takes the complete list of companions,
// checks it and returns frozen data. Nothing here reads a file, a clock or a
// random source. The caller supplies new ids and the current personas, stores
// the result, and links or allows only what the operator chose: this module
// cannot tell who is asking. Before any context leaves for a provider the
// caller needs both answers: the companion from findCompanion or
// requirePersona, and requireDisclosure for the exact account.
//
// `personas` is everything the app lists now, as { locator, fingerprint }. Lists
// can be joined, a repeated entry counts once. A locator is the persona's id in
// the app, taken as it is. It can disappear or come to name another persona, so
// a link holds only while its locator is listed with the linked fingerprint and
// no other.

import { createHash } from "node:crypto";

// One spelling per UUID, so that two spellings cannot become two companions.
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const FINGERPRINT = /^sha256:[0-9a-f]{64}$/;

const REFUSALS = {
  "duplicate-id": "A companion with this id already exists.",
  "unknown-companion": "No companion has this id.",
  "already-linked": "The companion has a persona. Unlink it first.",
  "persona-taken": "Another companion is linked to this persona.",
  "persona-unlinked": "The companion has no persona.",
  "persona-missing": "The persona is not in the current list.",
  "persona-changed": "The persona is not the one that was linked.",
  "persona-ambiguous":
    "The current list has different personas at this locator.",
  "disclosure-not-allowed":
    "This provider account may not receive the companion's context.",
};

/**
 * Every refusal. `code` is "invalid-input" or a key of REFUSALS. `companionId`
 * is set when a persona link is the reason and names the companion concerned.
 * The message is fixed text: it never holds a persona path, an account or any
 * other value of the caller, so it cannot carry one into a log.
 */
export class IdentityError extends Error {
  constructor(code, { companionId, message = REFUSALS[code] } = {}) {
    super(message);
    this.name = "IdentityError";
    this.code = code;
    if (companionId) this.companionId = companionId;
  }
}

const invalid = (message) => new IdentityError("invalid-input", { message });

/**
 * What makes a persona that persona: its name and its instructions, exactly as
 * the app lists them. The app renames a persona without moving its file, so the
 * name counts. It can rewrite provider and model by itself, so they do not.
 */
export function personaFingerprint(persona) {
  const { name, instructions } = persona ?? {};
  if (typeof name !== "string" || typeof instructions !== "string") {
    throw invalid("A fingerprint needs a persona's name and instructions.");
  }
  // JSON keeps the border between the two texts.
  const exact = JSON.stringify([name, instructions]);
  return `sha256:${createHash("sha256").update(exact).digest("hex")}`;
}

/**
 * Checks stored companions and returns them as frozen copies. An unknown field
 * is refused, because a newer version may limit a permission with it.
 */
export function readCompanions(stored) {
  const companions = readList(stored, "Companions", readCompanion);
  const ids = new Set();
  const locators = new Set();
  for (const { id, persona } of companions) {
    if (ids.has(id)) throw new IdentityError("duplicate-id");
    ids.add(id);
    if (persona === null) continue;
    if (locators.has(persona.locator)) {
      throw new IdentityError("persona-taken", { companionId: id });
    }
    locators.add(persona.locator);
  }
  return companions;
}

/** Adds a companion with no persona and no permission, under an unused id. */
export function addCompanion(companions, { id }) {
  return readCompanions([
    ...readCompanions(companions),
    { id, persona: null, disclosures: [] },
  ]);
}

/**
 * Links a companion to the persona the operator confirmed. The persona must be
 * listed exactly like that, and no other companion may be linked to it or be in
 * doubt about it. When the persona changes, the operator confirms again:
 *
 *   linkPersona(unlinkPersona(companions, { id }), { id, persona, personas })
 */
export function linkPersona(companions, { id, persona, personas }) {
  const list = readCompanions(companions);
  const current = readPersonas(personas);
  const companion = pick(list, id);
  if (companion.persona) {
    throw new IdentityError("already-linked", { companionId: id });
  }
  const linked = { ...companion, persona: readPersona(persona) };
  verifyLink(linked, current);
  const { locator } = linked.persona;
  const holder = findCompanion(list, { locator, personas: current });
  if (holder) {
    throw new IdentityError("persona-taken", { companionId: holder.id });
  }
  return replace(list, linked);
}

/** Ends the link. The id and the permissions stay. */
export function unlinkPersona(companions, { id }) {
  const list = readCompanions(companions);
  return replace(list, { ...pick(list, id), persona: null });
}

/** The companion with this id, as long as its link holds. */
export function requirePersona(companions, { id, personas }) {
  const companion = pick(readCompanions(companions), id);
  return verifyLink(companion, readPersonas(personas));
}

/**
 * The companion linked to the persona at `locator`, or null when the persona is
 * unbound. Refuses when the link does not hold, and when an unbound persona has
 * the fingerprint of a link that does not hold: it may be that persona under a
 * new locator. Moved and edited at once it looks like any new persona, so a
 * chat that already has a companion must compare ids: null is no release.
 */
export function findCompanion(companions, { locator, personas }) {
  const list = readCompanions(companions);
  const current = readPersonas(personas);
  readText(locator, "A persona locator");
  const linked = list.find(({ persona }) => persona?.locator === locator);
  if (linked) return verifyLink(linked, current);
  // An equal persona is only a copy while the linked one is in place.
  const { fingerprint } = personaAt(locator, current);
  for (const companion of list) {
    if (companion.persona?.fingerprint === fingerprint) {
      verifyLink(companion, current);
    }
  }
  return null;
}

/** Lets one provider account receive the context of one companion. */
export function allowDisclosure(companions, { id, provider, account }) {
  const list = readCompanions(companions);
  const companion = pick(list, id);
  const asked = readDisclosure({ provider, account });
  if (companion.disclosures.some((known) => sameAccount(known, asked))) {
    return list;
  }
  const disclosures = [...companion.disclosures, asked];
  accountLabels(disclosures);
  return replace(list, { ...companion, disclosures });
}

/**
 * Ends one permission. Refuses one that does not exist, so that a misspelt
 * account never looks withdrawn.
 */
export function withdrawDisclosure(companions, { id, provider, account }) {
  const list = readCompanions(companions);
  const companion = permitted(list, { id, provider, account });
  const disclosures = companion.disclosures.filter(
    (known) => !sameAccount(known, { provider, account }),
  );
  return replace(list, { ...companion, disclosures });
}

/** The companion with this id, if its context may go to exactly this account. */
export function requireDisclosure(companions, asked) {
  const companion = permitted(readCompanions(companions), asked);
  accountLabels(companion.disclosures);
  return companion;
}

function permitted(companions, { id, provider, account }) {
  const companion = pick(companions, id);
  const asked = readDisclosure({ provider, account });
  if (!companion.disclosures.some((known) => sameAccount(known, asked))) {
    throw new IdentityError("disclosure-not-allowed");
  }
  return companion;
}

function pick(companions, id) {
  const companion = companions.find((candidate) => candidate.id === id);
  if (!companion) throw new IdentityError("unknown-companion");
  return companion;
}

function replace(companions, changed) {
  return readCompanions(
    companions.map((companion) =>
      companion.id === changed.id ? changed : companion,
    ),
  );
}

function sameAccount(left, right) {
  return left.provider === right.provider && left.account === right.account;
}

function verifyLink(companion, personas) {
  const { id: companionId, persona } = companion;
  if (!persona) throw new IdentityError("persona-unlinked", { companionId });
  const { fingerprint } = personaAt(persona.locator, personas, companionId);
  if (fingerprint !== persona.fingerprint) {
    throw new IdentityError("persona-changed", { companionId });
  }
  return companion;
}

function personaAt(locator, personas, companionId) {
  const found = personas.filter((persona) => persona.locator === locator);
  if (found.length === 0) {
    throw new IdentityError("persona-missing", { companionId });
  }
  const [first] = found;
  if (found.some(({ fingerprint }) => fingerprint !== first.fingerprint)) {
    throw new IdentityError("persona-ambiguous", { companionId });
  }
  return first;
}

// The readers take each value once and return frozen copies, so what was
// checked is what is used.

function readCompanion(value) {
  const { id, persona, disclosures } = readFields(value, "A companion", [
    "id",
    "persona",
    "disclosures",
  ]);
  if (typeof id !== "string" || !UUID.test(id)) {
    throw invalid("A companion id must be a lowercase UUID.");
  }
  return Object.freeze({
    id,
    persona: persona === null ? null : readPersona(persona),
    disclosures: readList(disclosures, "Disclosures", readDisclosure),
  });
}

function readPersonas(value) {
  return readList(value, "Personas", readPersona);
}

function readPersona(value) {
  const { locator, fingerprint } = readFields(value, "A persona", [
    "locator",
    "fingerprint",
  ]);
  if (typeof fingerprint !== "string" || !FINGERPRINT.test(fingerprint)) {
    throw invalid("A fingerprint must be sha256: and 64 lowercase hex digits.");
  }
  readText(locator, "A persona locator");
  return Object.freeze({ locator, fingerprint });
}

function readDisclosure(value) {
  const { provider, account } = readFields(value, "A disclosure", [
    "provider",
    "account",
  ]);
  // An absent account must never mean "any account".
  readText(provider, "A provider");
  readText(account, "An account");
  return Object.freeze({ provider, account });
}

function readList(value, name, read) {
  if (!Array.isArray(value)) throw invalid(`${name} must be an array.`);
  // Array.from also visits holes, which map would skip unchecked.
  return Object.freeze(Array.from(value, (item) => read(item)));
}

function readFields(value, name, fields) {
  const found = Object.keys(value ?? {});
  if (
    found.length !== fields.length ||
    !fields.every((field) => found.includes(field))
  ) {
    throw invalid(`${name} must have only these fields: ${fields.join(", ")}.`);
  }
  return value;
}

function readText(value, name) {
  if (
    typeof value !== "string" ||
    value === "" ||
    value !== value.trim() ||
    !value.isWellFormed() ||
    /\p{Cc}/u.test(value)
  ) {
    throw invalid(
      `${name} must be non-empty text without control characters or outer spaces.`,
    );
  }
}

/** Legacy grants stay editable even if the host cannot represent the list. */
export function accountLabels(disclosures) {
  const labels = new Set();
  for (const { provider, account } of disclosures) {
    const label = provider + ":" + account;
    if (provider.includes(":") || [...label].length > 128)
      throw invalid("Shorten provider and account to 128 characters including the separator.");
    labels.add(label);
  }
  if (labels.size > 32) throw invalid("Remove account grants until at most 32 remain.");
  return [...labels].sort();
}
