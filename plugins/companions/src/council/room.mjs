// The room of a council: several companions, one transcript, rounds.
//
//   request -> asked -> held -> published
//                |        |
//                +--------+--> discarded or failed
//
// - Inputs record what this room gives the member. The host chat can also
//   contain earlier conversation outside the room.
// - Round one is blind: a member is given no word of another one, whatever is in
//   the room already. Round two asks for the strongest objection, later ones are
//   a dialogue, and at the end one member writes the synthesis.
// - An answer is held until it is published. Nobody but the operator sees it.
// - A dissent is kept word for word. The synthesis names the entries that it
//   rests on, and this module puts every dissent beside it, so no author of a
//   synthesis can soften one or leave it out.
//
// This module starts no model. The caller sends a request and brings the answer.

import { invalid, Refusal } from "../refusal.mjs";
import {
  excludedEntries,
  findRepeated,
  requireBasis,
  settleShares,
  usableEntries,
} from "./confidentiality.mjs";
import {
  admitTurn,
  advance,
  checkClock,
  endCouncil,
  isLastRound,
  nextSpeaker,
  pendingFor,
  requireRunning,
  sayAsOperator,
  settleTurn,
  startControl,
} from "./control.mjs";
import { addRelations, itemsFor, relationsOf } from "./sharing.mjs";
import {
  change,
  closeTurns,
  hashOf,
  isOpen,
  readAnswer,
  readCouncil,
  requireMember,
  requireTurn,
} from "./state.mjs";

/** The most one request takes as JSON. The host limits a line to 256 KB. */
const MAX_REQUEST_BYTES = 160 * 1024;

const TASKS = {
  opening:
    "Give your own view of the topic. The other members answer at the same time and you do not see their answers.",
  critique:
    "Read the room and name the strongest objection to what was said, your own view included.",
  dialogue:
    "Answer the other members: say what convinces you, what does not, and what you would do together.",
  reply: "Answer the operator's message.",
  synthesis:
    "Sum up the council for the operator. Name in `sources` the entries that your summary rests on. Do not smooth over a disagreement: each dissent is shown beside your text in its author's own words.",
};

/**
 * @param {object} asked
 * @param {readonly { companion: string, provider: string, account: string }[]} asked.members
 *   The first one writes the synthesis.
 * @param {object} [asked.limits] What is left out has its default.
 */
export function createCouncil({
  id,
  topicId,
  topic,
  members,
  limits = {},
  now,
}) {
  const { rounds = 3 } = limits;
  const council = readCouncil({
    version: 1,
    id,
    createdAt: now,
    seq: 0,
    round: 1,
    members,
    limits: {
      rounds,
      turnsPerMember: rounds + 3,
      minutes: 60,
      tokens: null,
      costMicroUsd: null,
      ...limits,
    },
    control: startControl(now),
    entries: [],
    turns: [],
    grants: [],
    marks: [],
    coverages: [],
    relations: [],
  });
  return sayAsOperator(council, {
    id: topicId,
    text: topic,
    isTopic: true,
    now,
  });
}

/** Everything that ended by itself: shares, reauthorizations and the time. */
export const settleCouncil = (council, { now, isInUse }) =>
  checkClock(settleShares(council, { now, isInUse }), now);

const kindOf = (council) => {
  if (isLastRound(council)) return "synthesis";
  return { 1: "opening", 2: "critique" }[council.round] ?? "dialogue";
};

const sizeOf = (line) => Buffer.byteLength(JSON.stringify(line));

/** One entry as a member reads it. */
const tell = ({ id, author, to, text, dissent }, textOnly) =>
  JSON.stringify({
    entry: id,
    from: author?.companion ?? "operator",
    ...(to && { to }),
    text,
    ...(!textOnly.has(id) && dissent && { dissent }),
  });

/**
 * Builds the whole request of one turn from what the member may be given now.
 * `text` has one JSON record in a line, so nobody's words can pass for another
 * part of it. The operator's new words come first. When not all of the room
 * fits, the newest entries stay and `omitted` counts the rest.
 */
function buildRequest(council, { member, kind, now, fits, audience }) {
  const { usable, textOnly } = usableEntries(council, member, now, audience);
  const isBlind = council.round === 1;
  const seen = council.entries.filter(
    ({ id, author }) =>
      usable.has(id) &&
      (!isBlind || author === null || author.companion === member.companion),
  );
  // The topic is always there, also when the start of the room does not fit.
  const topic = council.entries.findLast((one) => one.kind === "topic");
  if (!topic || !usable.has(topic.id))
    throw new Refusal("basis_revoked", "The topic is unavailable to this member.");
  const pending = pendingFor(council, member).filter(({ id }) => usable.has(id));
  if (!pending.includes(topic)) pending.push(topic);
  const items = itemsFor(council, member, now);
  const lines = [
    ...pending.map((entry) => tell(entry, textOnly)),
    JSON.stringify({ task: TASKS[kind] }),
    ...items.map(({ owner, text }) =>
      JSON.stringify({ sharedBy: owner, memory: text }),
    ),
  ];
  const prefix = lines.join("\n") + "\n";
  const accepts = (text) =>
    sizeOf(text) <= MAX_REQUEST_BYTES && fits(text, kind, council.round);
  if (!accepts(prefix)) {
    throw new Refusal(
      "request_too_large",
      "The required council records exceed the message or wire size limit.",
    );
  }
  const earlier = seen.filter((entry) => !pending.includes(entry));
  const room = [];
  let tail = "";
  for (const entry of earlier.toReversed()) {
    const next = tell(entry, textOnly) + "\n" + tail;
    if (!accepts(prefix + next)) break;
    tail = next;
    room.push(entry);
  }
  // Only quote a relation when its evidence was itself included in this
  // request. A trimmed record cannot become a valid synthesis source.
  const entries = new Set([...pending, ...room.reverse()].map(({ id }) => id));
  const relations = relationsOf(council, member.companion, entries, textOnly);
  for (const { toward, note } of relations) {
    const next = tail + JSON.stringify({ toward, note }) + "\n";
    if (accepts(prefix + next)) tail = next;
  }
  return {
    text: prefix + tail,
    inputs: [
      ...items.map(({ grant }) => ({ grant })),
      ...[...entries].map((entry) => ({ entry })),
    ],
    omitted: earlier.length - room.length,
  };
}

/** The entries of members among the inputs of a turn. */
const wordsIn = (council, inputs) => {
  const given = new Set(inputs.map(({ entry }) => entry));
  return council.entries.filter(
    ({ id, author }) => author !== null && given.has(id),
  );
};

/**
 * Asks the next member. Without a `request` the council either ended, which its
 * control says, or has to wait, for what `waiting` names.
 * @param {object} asked
 * @param {string} asked.id The id of the turn and of its sealed session.
 * @param {string} [asked.companion] Who is to be asked, when it is its turn.
 */
export function requestTurn(council, { id, companion, maximum, now, fits = () => true, audience }) {
  const known = settleCouncil(council, { now });
  if (known !== council && known.control.status === "ended") {
    return { council: known };
  }
  requireRunning(known);
  const next = nextSpeaker(known, companion);
  if (!next) return { council: known, waiting: { reason: "turns_open" } };
  const { member, isReply } = next;
  const kind = isReply ? "reply" : kindOf(known);
  const admitted = admitTurn(known, { member, maximum });
  if (admitted.waiting) return { council: known, waiting: admitted.waiting };
  if (admitted.ended) {
    return { council: endCouncil(known, admitted.ended, now) };
  }
  const { text, inputs, omitted } = buildRequest(known, { member, kind, now, fits, audience });
  if (kind === "synthesis" && wordsIn(known, inputs).length === 0) {
    return { council: endCouncil(known, "nothing_to_sum_up", now) };
  }
  const turn = {
    id,
    member,
    round: known.round,
    kind,
    askedAt: now,
    status: "asked",
    reason: null,
    fenced: false,
    inputs,
    answer: null,
    usage: admitted.usage,
  };
  return {
    council: change(known, { turns: [...known.turns, turn] }),
    request: { turn: id, ...member, round: known.round, kind, text, omitted },
  };
}

function requireStatus(turn, status) {
  if (turn.status === status) return;
  throw new Refusal(`turn_${turn.status}`, "The turn is not in that state.", {
    turn: turn.id,
    ...(turn.reason && { reason: turn.reason }),
  });
}

const replaceTurn = (council, turn) =>
  change(council, {
    turns: council.turns.map((one) => (one.id === turn.id ? turn : one)),
  });

/**
 * Takes the answer of a member in, for the operator's eyes only. An answer with
 * a secret in it is not kept at all: the turn failed.
 */
export function holdAnswer(council, { turn: id, answer, usage = {}, now }) {
  const known = settleCouncil(council, { now });
  const turn = requireTurn(known, id);
  requireStatus(turn, "asked");
  requireBasis(known, turn, now);
  const settled = settleTurn(known, { turn: id, usage });
  let read;
  try {
    read = readAnswer(answer);
  } catch (error) {
    if (error.code !== "secret") throw error;
    return closeTurns(settled, new Set([id]), {
      status: "failed",
      reason: "secret",
    });
  }
  const given = new Set(wordsIn(known, turn.inputs).map((entry) => entry.id));
  const isSynthesis = turn.kind === "synthesis";
  if (
    isSynthesis !== read.sources.length > 0 ||
    new Set(read.sources).size !== read.sources.length ||
    read.sources.some((source) => !given.has(source))
  ) {
    throw new Refusal(
      "missing_provenance",
      "Only a synthesis names sources, and it names entries that it was given.",
    );
  }
  for (const { toward } of read.relations) {
    if (toward === turn.member.companion) throw invalid("toward");
    requireMember(known, toward, "toward");
  }
  return replaceTurn(settled, {
    ...requireTurn(settled, id),
    status: "held",
    answer: read,
  });
}

/** Ends an open turn that failed or that the operator does not want. */
export function dropTurn(council, { turn: id, usage = {}, now }) {
  const known = settleCouncil(council, { now });
  const turn = requireTurn(known, id);
  if (!isOpen(turn)) requireStatus(turn, "held");
  const settled = settleTurn(known, { turn: id, usage });
  return closeTurns(
    settled,
    new Set([id]),
    turn.status === "asked"
      ? { status: "failed", reason: "no_answer" }
      : { reason: "operator" },
  );
}

/**
 * Puts a held answer into the room, with everything it rests on. This is the
 * commit: a revocation that was saved before it has discarded the turn, and one
 * that comes after it finds the entry in the room.
 * @param {readonly { memory: string, text: string }[]} publication.own All
 *   memories of the member that are in use.
 */
export function publishTurn(
  council,
  { turn: id, own, now, automatic = false, audience },
) {
  const known = settleCouncil(council, { now });
  const turn = requireTurn(known, id);
  // First, because it says more than that the council ended or waits.
  requireStatus(turn, "held");
  requireRunning(known);
  requireBasis(known, turn, now, audience);
  const { grants, unshared } = findRepeated(known, turn, own, now, automatic);
  if (unshared.length > 0) {
    throw new Refusal(
      "private_words",
      "The answer repeats memories that are not shared here. Share them or discard it.",
      { turn: id, memories: unshared },
    );
  }
  const { member, round, kind, answer } = turn;
  if (automatic && (!audience || audience.length !== known.members.length ||
      audience.some(({ account, provider }) =>
        account !== audience[0].account || provider !== audience[0].provider))) {
    throw new Refusal("audience_review", "Review the answer and destination accounts before publishing.");
  }
  const dissents = kind === "synthesis" ? dissentsOf(known, now) : [];
  const given = new Set(turn.inputs.map(({ entry }) => entry));
  const seq = known.seq + 1;
  const entry = {
    id,
    seq,
    at: now,
    round,
    author: member,
    kind,
    to: null,
    text: answer.text,
    hash: hashOf(answer.text),
    ...(audience && { approvedAudience: {
      action: automatic ? "same_account" : "operator_publish",
      members: known.members,
      accounts: audience,
      hash: hashOf(JSON.stringify(answer)),
    } }),
    dissent: answer.dissent,
    inputs: [
      ...turn.inputs,
      ...grants.map((grant) => ({ grant })),
      ...dissents
        .filter((one) => !given.has(one))
        .map((one) => ({ entry: one })),
    ],
    sources: answer.sources,
    dissents,
  };
  const next = addRelations(known, {
    from: member.companion,
    relations: answer.relations,
    entry: id,
    publication: {
      seq,
      entries: [...known.entries, entry],
      turns: known.turns.map((one) => one.id === id
        ? { ...turn, status: "published", answer: null } : one),
    },
  });
  return advance(next, now);
}

/** Every dissent that is in use, also one that the author was not given. */
function dissentsOf(council, now) {
  const excluded = excludedEntries(council, now);
  return council.entries
    .filter(({ id, dissent }) => dissent !== null && !excluded.has(id))
    .map(({ id }) => id);
}

/** One entry for the operator: whole, with its mark and the words of dissent. */
export function describeEntry(council, entry, now) {
  const excluded = excludedEntries(council, now).has(entry.id);
  const marks = council.marks
    .filter(({ entries }) => entries.includes(entry.id))
    .map(({ seq, cause }) => ({ seq, cause }));
  const coverage = council.coverages.findLast((one) => one.entry === entry.id);
  return {
    ...entry,
    dissents: entry.dissents.map((id) => {
      const { author, dissent } = council.entries.find((one) => one.id === id);
      return { entry: id, companion: author.companion, text: dissent };
    }),
    excluded,
    note: marks.length > 0 ? "shared context later revoked" : null,
    marks,
    reauthorized: coverage
      ? {
          to: coverage.recipients,
          expiresAt: coverage.expiresAt,
          ended: coverage.ended?.cause ?? null,
        }
      : null,
  };
}
