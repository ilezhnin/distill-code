// What a council is as saved data, and the only reader of it.
//
// A council is frozen plain data. Every change is one new council that is saved
// as one file, so what a change does happens as a whole or not at all. `seq`
// counts the changes that have an order: whatever has the lower number came
// first, and the order of a publication and a revocation is read from it.
//
//   entries    what the room shows, for good: nothing rewrites or removes one
//   turns      the requests to members, and an answer until it is published
//   grants     which memory is shared here, and with whom
//   marks      which entries a revocation took out of use
//   coverages  which single entry the operator let back in, and for whom
//   relations  what one member noted about another, with the entries it rests on
//
// An input is `{ entry }` or `{ grant }`: what a member was given to answer from.
// Every entry of a member names its inputs, so what rests on what is never lost.

import { createHash } from "node:crypto";

import { findSecret } from "../memory/secrets.mjs";
import {
  invalid,
  Refusal,
  readFlag,
  readId,
  readList,
  readObject,
  readOneOf,
  readVersion,
  readWhole,
} from "../refusal.mjs";

const VERSION = 1;

export const MIN_MEMBERS = 2;
export const MAX_MEMBERS = 6;
export const MAX_ROUNDS = 6;
export const MAX_TEXT = 6000;
export const MAX_DISSENT = 1000;
const MAX_NOTE = 500;
const MAX_MESSAGE = 4000;

export const ROUND_KINDS = ["opening", "critique", "dialogue", "synthesis"];
const TURN_KINDS = [...ROUND_KINDS, "reply"];
const OPERATOR_KINDS = ["topic", "message"];
const TURN_STATUS = ["asked", "held", "published", "discarded", "failed"];
const CONTROL_STATUS = ["running", "paused", "ended"];

/** Words of a member or the operator, kept exactly as they are. */
export function readProse(value, name, max) {
  if (
    typeof value !== "string" ||
    value.trim() === "" ||
    value.length > max ||
    !value.isWellFormed() ||
    /[^\P{Cc}\t\r\n]/u.test(value)
  ) {
    throw invalid(name);
  }
  const secret = findSecret(value);
  if (secret) {
    throw new Refusal("secret", "The text carries a secret.", {
      field: name,
      secret,
    });
  }
  return value;
}

export const readMessage = (value, name) => readProse(value, name, MAX_MESSAGE);

export const hashOf = (text) =>
  `sha256:${createHash("sha256").update(text).digest("hex")}`;

const orNull = (value, read) => (value === null ? null : read(value));
const readTime = (value, name) => readWhole(value, name, 0);
const readIds = (value, name) =>
  readList(value, name, (id) => readId(id, name));

/** A member is a companion at one provider account. Another account is another. */
export function readMember(value) {
  const { companion, provider, account } = readObject(value, "member", [
    "companion",
    "provider",
    "account",
  ]);
  return Object.freeze({
    companion: readId(companion, "companion"),
    provider: readId(provider, "provider"),
    account: readId(account, "account"),
  });
}

export const sameMember = (one, other) =>
  one.companion === other.companion &&
  one.provider === other.provider &&
  one.account === other.account;

export const memberOf = (council, companion) =>
  council.members.find((member) => member.companion === companion);

export function requireMember(council, companion, field = "companion") {
  const member = memberOf(council, companion);
  if (!member) {
    throw new Refusal("not_a_member", "The companion is not in this council.", {
      field,
    });
  }
  return member;
}

export function readMembers(value) {
  const members = readList(value, "members", readMember, MAX_MEMBERS);
  const ids = new Set(members.map(({ companion }) => companion));
  if (members.length < MIN_MEMBERS || ids.size !== members.length) {
    throw invalid("members");
  }
  return members;
}

export function readLimits(value) {
  const { rounds, turnsPerMember, minutes, tokens, costMicroUsd } = readObject(
    value,
    "limits",
    ["rounds", "turnsPerMember", "minutes", "tokens", "costMicroUsd"],
  );
  return Object.freeze({
    rounds: readWhole(rounds, "rounds", 1, MAX_ROUNDS),
    turnsPerMember: readWhole(turnsPerMember, "turnsPerMember", 1, 20),
    minutes: readWhole(minutes, "minutes", 1, 24 * 60),
    tokens: orNull(tokens, (one) => readWhole(one, "tokens", 0)),
    costMicroUsd: orNull(costMicroUsd, (one) =>
      readWhole(one, "costMicroUsd", 0),
    ),
  });
}

function readControl(value) {
  const { status, reason, ranMs, since, lastAt } = readObject(
    value,
    "control",
    ["status", "reason", "ranMs", "since", "lastAt"],
  );
  return Object.freeze({
    status: readOneOf(status, "status", CONTROL_STATUS),
    reason: orNull(reason, (one) => readId(one, "reason")),
    ranMs: readTime(ranMs, "ranMs"),
    since: readTime(since, "since"),
    lastAt: readTime(lastAt, "lastAt"),
  });
}

function readInput(value) {
  const { entry, grant } = readObject(value, "input", ["entry", "grant"]);
  if ((entry === undefined) === (grant === undefined)) throw invalid("input");
  return Object.freeze(
    entry === undefined
      ? { grant: readId(grant, "grant") }
      : { entry: readId(entry, "entry") },
  );
}

const readInputs = (value) => readList(value, "inputs", readInput);

function readAudience(value, author) {
  const proof = readObject(value, "approvedAudience", ["action", "members", "accounts", "hash"]);
  const members = readMembers(proof.members);
  const accounts = readMembers(proof.accounts);
  const action = readOneOf(proof.action, "action", ["operator_publish", "same_account"]);
  if (!author || !members.some((one) => sameMember(one, author)) ||
      accounts.length !== members.length ||
      members.some((member) => !accounts.some((one) => one.companion === member.companion)) ||
      (action === "same_account" && accounts.some((one) =>
        one.account !== accounts[0].account || one.provider !== accounts[0].provider)))
    throw invalid("approvedAudience");
  return Object.freeze({ members, accounts, action, hash: readId(proof.hash, "hash") });
}

function readEntry(value) {
  const entry = readObject(value, "entry", [
    "id",
    "seq",
    "at",
    "round",
    "author",
    "kind",
    "to",
    "text",
    "hash",
    "dissent",
    "inputs",
    "sources",
    "dissents",
    "approvedAudience",
  ]);
  const { author, kind, text } = entry;
  const kinds = author === null ? OPERATOR_KINDS : TURN_KINDS;
  const inputs = readInputs(entry.inputs);
  // What a member wrote rests on something, or nobody could take it back.
  if ((author === null) !== (inputs.length === 0)) {
    throw new Refusal("missing_provenance", "An entry names what it rests on.");
  }
  if (hashOf(text) !== entry.hash) throw invalid("hash");
  return Object.freeze({
    id: readId(entry.id, "id"),
    seq: readWhole(entry.seq, "seq", 1),
    at: readTime(entry.at, "at"),
    round: readWhole(entry.round, "round", 1, MAX_ROUNDS + 1),
    author: orNull(author, readMember),
    kind: readOneOf(kind, "kind", kinds),
    to: orNull(entry.to, (one) => readId(one, "to")),
    text: readProse(text, "text", MAX_TEXT),
    hash: entry.hash,
    ...(entry.approvedAudience !== undefined && {
      approvedAudience: readAudience(entry.approvedAudience, author),
    }),
    dissent: orNull(entry.dissent, (one) =>
      readProse(one, "dissent", MAX_DISSENT),
    ),
    inputs,
    sources: readIds(entry.sources, "sources"),
    dissents: readIds(entry.dissents, "dissents"),
  });
}

/** What a member brings back. Only a synthesis has `sources`, and needs them. */
export function readAnswer(value) {
  const {
    text,
    dissent = null,
    sources = [],
    relations = [],
  } = readObject(value, "answer", ["text", "dissent", "sources", "relations"]);
  return Object.freeze({
    text: readProse(text, "text", MAX_TEXT),
    dissent: orNull(dissent, (one) => readProse(one, "dissent", MAX_DISSENT)),
    sources: readIds(sources, "sources"),
    relations: readList(
      relations,
      "relations",
      (one) => {
        const { toward, note } = readObject(one, "relation", [
          "toward",
          "note",
        ]);
        return Object.freeze({
          toward: readId(toward, "toward"),
          note: readProse(note, "note", MAX_NOTE),
        });
      },
      MAX_MEMBERS,
    ),
  });
}

const readUsage = (value) => {
  const { tokens, costMicroUsd } = readObject(value, "usage", [
    "tokens",
    "costMicroUsd",
  ]);
  return Object.freeze({
    tokens: orNull(tokens, (one) => readWhole(one, "tokens", 0)),
    costMicroUsd: orNull(costMicroUsd, (one) =>
      readWhole(one, "costMicroUsd", 0),
    ),
  });
};

function readTurn(value) {
  const turn = readObject(value, "turn", [
    "id",
    "member",
    "round",
    "kind",
    "askedAt",
    "status",
    "reason",
    "fenced",
    "inputs",
    "answer",
    "usage",
  ]);
  const status = readOneOf(turn.status, "status", TURN_STATUS);
  // Only an answer that waits is kept here. A discarded one is gone.
  if ((status === "held") !== (turn.answer !== null)) throw invalid("answer");
  return Object.freeze({
    id: readId(turn.id, "turn"),
    member: readMember(turn.member),
    round: readWhole(turn.round, "round", 1, MAX_ROUNDS + 1),
    kind: readOneOf(turn.kind, "kind", TURN_KINDS),
    askedAt: readTime(turn.askedAt, "askedAt"),
    status,
    reason: orNull(turn.reason, (one) => readId(one, "reason")),
    fenced: readFlag(turn.fenced, "fenced"),
    inputs: readInputs(turn.inputs),
    answer: orNull(turn.answer, readAnswer),
    usage: readUsage(turn.usage),
  });
}

function readEnd(value) {
  const { seq, at, cause } = readObject(value, "ended", ["seq", "at", "cause"]);
  return Object.freeze({
    seq: readWhole(seq, "seq", 1),
    at: readTime(at, "at"),
    cause: readId(cause, "cause"),
  });
}

function readGrant(value) {
  const grant = readObject(value, "grant", [
    "id",
    "council",
    "owner",
    "memory",
    "text",
    "recipients",
    "seq",
    "at",
    "expiresAt",
    "ended",
  ]);
  const ended = orNull(grant.ended, readEnd);
  // The words of a share that ended are not kept in the council.
  if ((ended === null) !== (grant.text !== null)) throw invalid("text");
  return Object.freeze({
    id: readId(grant.id, "grant"),
    council: readId(grant.council, "council"),
    owner: readId(grant.owner, "owner"),
    memory: readId(grant.memory, "memory"),
    text: orNull(grant.text, (one) => readMessage(one, "text")),
    recipients: readList(grant.recipients, "recipients", readMember),
    seq: readWhole(grant.seq, "seq", 1),
    at: readTime(grant.at, "at"),
    expiresAt: orNull(grant.expiresAt, (one) => readTime(one, "expiresAt")),
    ended,
  });
}

function readMark(value) {
  const { seq, at, cause, grant, coverage, entries } = readObject(
    value,
    "mark",
    ["seq", "at", "cause", "grant", "coverage", "entries"],
  );
  return Object.freeze({
    seq: readWhole(seq, "seq", 1),
    at: readTime(at, "at"),
    cause: readId(cause, "cause"),
    grant: orNull(grant, (one) => readId(one, "grant")),
    coverage: orNull(coverage, (one) => readId(one, "coverage")),
    entries: readIds(entries, "entries"),
  });
}

function readCoverage(value) {
  const coverage = readObject(value, "coverage", [
    "id",
    "entry",
    "hash",
    "recipients",
    "seq",
    "at",
    "expiresAt",
    "marks",
    "ended",
  ]);
  return Object.freeze({
    id: readId(coverage.id, "coverage"),
    entry: readId(coverage.entry, "entry"),
    hash: readId(coverage.hash, "hash"),
    recipients: readList(coverage.recipients, "recipients", readMember),
    seq: readWhole(coverage.seq, "seq", 1),
    at: readTime(coverage.at, "at"),
    expiresAt: orNull(coverage.expiresAt, (one) => readTime(one, "expiresAt")),
    marks: readList(coverage.marks, "marks", (one) =>
      readWhole(one, "marks", 1),
    ),
    ended: orNull(coverage.ended, readEnd),
  });
}

function readRelation(value) {
  const { from, toward, note, evidence } = readObject(value, "relation", [
    "from",
    "toward",
    "note",
    "evidence",
  ]);
  const entries = readIds(evidence, "evidence");
  if (entries.length === 0) {
    throw new Refusal(
      "missing_provenance",
      "A relationship names the entries it rests on.",
    );
  }
  return Object.freeze({
    from: readId(from, "from"),
    toward: readId(toward, "toward"),
    note: readProse(note, "note", MAX_NOTE),
    evidence: entries,
  });
}

/** The ids of one list. Two of the same would make one of them unreachable. */
function idsOf(list) {
  const ids = new Set(list.map(({ id }) => id));
  if (ids.size !== list.length) throw invalid("id");
  return ids;
}

/** Everything that is named has to be there, and an entry rests on earlier ones. */
function checkLinks({
  id,
  entries,
  turns,
  grants,
  marks,
  coverages,
  relations,
}) {
  const known = idsOf(entries);
  const shared = idsOf(grants);
  idsOf(turns);
  idsOf(coverages);
  const need = (set, one, name) => {
    if (!set.has(one)) throw invalid(name);
  };
  const needAll = (inputs, set) => {
    for (const { entry, grant } of inputs) {
      if (entry === undefined) need(shared, grant, "grant");
      else need(set, entry, "entry");
    }
  };
  const earlier = new Set();
  for (const { id: entry, inputs, sources, dissents } of entries) {
    needAll(inputs, earlier);
    for (const one of [...sources, ...dissents]) need(earlier, one, "sources");
    earlier.add(entry);
  }
  for (const { id, text, dissent, sources, approvedAudience } of entries) {
    if (!approvedAudience) continue;
    const notes = relations.filter((one) => one.evidence.includes(id))
      .map(({ toward, note }) => ({ toward, note }));
    if (hashOf(JSON.stringify({ text, dissent, sources, relations: notes })) !== approvedAudience.hash)
      throw invalid("approvedAudience");
  }
  for (const { inputs } of turns) needAll(inputs, known);
  for (const { entries: marked } of marks) {
    for (const one of marked) need(known, one, "entries");
  }
  for (const { entry } of coverages) need(known, entry, "entry");
  for (const { evidence } of relations) {
    for (const one of evidence) need(known, one, "evidence");
  }
  // A share of another council has no meaning here.
  if (grants.some(({ council }) => council !== id)) throw invalid("council");
}

export function readCouncil(saved) {
  const council = readObject(saved, "council", [
    "version",
    "id",
    "createdAt",
    "seq",
    "round",
    "members",
    "limits",
    "control",
    "entries",
    "turns",
    "grants",
    "marks",
    "coverages",
    "relations",
  ]);
  const read = Object.freeze({
    version: readVersion(council.version, VERSION),
    id: readId(council.id, "council"),
    createdAt: readTime(council.createdAt, "createdAt"),
    seq: readWhole(council.seq, "seq", 0),
    round: readWhole(council.round, "round", 1, MAX_ROUNDS + 1),
    members: readMembers(council.members),
    limits: readLimits(council.limits),
    control: readControl(council.control),
    entries: readList(council.entries, "entries", readEntry),
    turns: readList(council.turns, "turns", readTurn),
    grants: readList(council.grants, "grants", readGrant),
    marks: readList(council.marks, "marks", readMark),
    coverages: readList(council.coverages, "coverages", readCoverage),
    relations: readList(council.relations, "relations", readRelation),
  });
  checkLinks(read);
  return read;
}

/** A council with these parts changed. */
export const change = (council, changes) =>
  readCouncil({ ...council, ...changes });

export const isOpen = ({ status }) => status === "asked" || status === "held";

export function requireEntry(council, id) {
  const entry = council.entries.find((one) => one.id === id);
  if (!entry) {
    throw new Refusal("unknown_entry", "The council has no such entry.");
  }
  return entry;
}

export function requireTurn(council, id) {
  const turn = council.turns.find((one) => one.id === id);
  if (!turn) throw new Refusal("unknown_turn", "The council has no such turn.");
  return turn;
}

/** Ends turns that wait. What a member answered is erased with them. */
export function closeTurns(council, ids, { status = "discarded", reason }) {
  if (ids.size === 0) return council;
  return change(council, {
    turns: council.turns.map((turn) =>
      ids.has(turn.id) && isOpen(turn)
        ? { ...turn, status, reason, fenced: true, answer: null }
        : turn,
    ),
  });
}

/** Closes a session for good, also one whose answer was published. */
export function fence(council, ids) {
  if (ids.size === 0) return council;
  return change(council, {
    turns: council.turns.map((turn) =>
      ids.has(turn.id) ? { ...turn, fenced: true } : turn,
    ),
  });
}
