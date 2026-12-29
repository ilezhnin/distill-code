// Who holds the council: the operator first, then its bounds.
//
// - What the operator says goes into the room at once and stands first in the
//   next request of whoever it is for. While one member is addressed and has
//   not been given the message, nobody else is asked.
// - Rounds, turns of a member, running time and spending have hard bounds. The
//   one that is reached ends the council and is its reason.
// - A council that ran when the plugin stopped is paused when the plugin is
//   back. Only the operator lets it go on. The time in between does not count.

import { invalid, Refusal, readObject } from "../refusal.mjs";
import { endCoverages, endGrants } from "./confidentiality.mjs";
import {
  change,
  closeTurns,
  hashOf,
  isOpen,
  readMembers,
  readMessage,
  requireMember,
  sameMember,
} from "./state.mjs";

const MINUTE = 60_000;
const METRICS = ["tokens", "costMicroUsd"];

export const startControl = (now) => ({
  status: "running",
  reason: null,
  ranMs: 0,
  since: now,
  lastAt: now,
});

const elapsed = ({ status, ranMs, since }, now) =>
  status === "running" ? ranMs + Math.max(0, now - since) : ranMs;

export const ranFor = ({ control }, now) => elapsed(control, now);

function setControl(council, status, reason, now) {
  const ranMs = elapsed(council.control, now);
  return change(council, {
    control: { status, reason, ranMs, since: now, lastAt: now },
  });
}

/** Remembers that the council was alive, for the case that the plugin stops. */
export const touch = (council, now) =>
  change(council, { control: { ...council.control, lastAt: now } });

export function requireOngoing({ control: { status, reason } }) {
  if (status === "ended") {
    throw new Refusal("council_ended", "The council has ended.", { reason });
  }
}

export function requireRunning(council) {
  requireOngoing(council);
  const { status, reason } = council.control;
  if (status === "paused") {
    throw new Refusal("council_paused", "The council waits for the operator.", {
      reason,
    });
  }
}

const openTurns = ({ turns }, fits = () => true) =>
  new Set(turns.filter((one) => isOpen(one) && fits(one)).map(({ id }) => id));

/** Ends the council for good. The room stays, and open turns are discarded. */
export function endCouncil(council, reason, now) {
  requireOngoing(council);
  const closed = closeTurns(council, openTurns(council), {
    reason: "council_ended",
  });
  return setControl(closed, "ended", reason, now);
}

export function pauseCouncil(council, now) {
  requireRunning(council);
  return setControl(council, "paused", "operator", now);
}

export function resumeCouncil(council, now) {
  requireOngoing(council);
  if (council.control.status !== "paused") {
    throw new Refusal("council_running", "The council is not paused.");
  }
  return setControl(council, "running", null, now);
}

/**
 * What a saved council is when the plugin starts. No answer can come any more
 * to what was asked before. An answer that was held is still there.
 */
export function pauseAfterRestart(council) {
  const { status, lastAt } = council.control;
  if (status === "ended") return council;
  const closed = closeTurns(
    council,
    openTurns(council, (turn) => turn.status === "asked"),
    { reason: "restarted" },
  );
  return status === "paused"
    ? closed
    : setControl(closed, "paused", "restarted", lastAt);
}

/** Ends a council that ran for as long as it may. */
export function checkClock(council, now) {
  if (council.control.status !== "running") return council;
  const isOver = ranFor(council, now) >= council.limits.minutes * MINUTE;
  return isOver ? endCouncil(council, "time_reached", now) : council;
}

const turnsOf = ({ turns }, { companion }) =>
  turns.filter(({ member }) => member.companion === companion);

/** The entries that a member was given in a turn that counts. */
function received(council, member) {
  const counted = turnsOf(council, member).filter(
    (turn) => isOpen(turn) || turn.status === "published",
  );
  return new Set(
    counted.flatMap(({ inputs }) => inputs.map(({ entry }) => entry)),
  );
}

/** What the operator said and this member was not given yet, oldest first. */
export function pendingFor(council, member) {
  const seen = received(council, member);
  return council.entries.filter(
    ({ id, author, to }) =>
      author === null &&
      (to === null || to === member.companion) &&
      !seen.has(id),
  );
}

export const isLastRound = ({ round, limits }) => round > limits.rounds;

/** Whether a member has given its word for this round. */
const hasSpoken = (council, member) =>
  turnsOf(council, member).some(
    ({ round, kind, status }) =>
      round === council.round && kind !== "reply" && status === "published",
  );

/** Whose word this round needs. One member writes the synthesis. */
const speakersOf = (council) =>
  isLastRound(council) ? council.members.slice(0, 1) : council.members;

/** Goes to the next round once everybody has spoken, or ends after the last. */
export function advance(council, now) {
  const isDone = speakersOf(council).every((member) =>
    hasSpoken(council, member),
  );
  if (council.control.status === "ended" || !isDone) return council;
  return isLastRound(council)
    ? endCouncil(council, "rounds_reached", now)
    : change(council, { round: council.round + 1 });
}

/**
 * Who is asked next, and whether for the round or only to answer the operator.
 * null means that open turns have to end first.
 * @param {string} [companion] The caller's choice, among those whose turn it is.
 */
export function nextSpeaker(council, companion) {
  if (companion !== undefined) requireMember(council, companion);
  const isBusy = (member) => turnsOf(council, member).some(isOpen);
  const [first] = council.members
    .flatMap((member) =>
      pendingFor(council, member)
        .filter(({ to }) => to !== null)
        .map(({ seq }) => ({ seq, member })),
    )
    .sort((one, other) => one.seq - other.seq);
  if (first) {
    const { member } = first;
    if (companion !== undefined && companion !== member.companion) {
      throw new Refusal(
        "operator_first",
        "The operator's message to another member goes first.",
        { companion: member.companion },
      );
    }
    if (isBusy(member)) return null;
    const isDue =
      speakersOf(council).includes(member) && !hasSpoken(council, member);
    return { member, isReply: !isDue };
  }
  const due = speakersOf(council).filter(
    (member) => !hasSpoken(council, member),
  );
  const asked = due.filter(
    (one) => companion === undefined || one.companion === companion,
  );
  if (asked.length === 0) {
    throw new Refusal("not_its_turn", "The member has no turn in this round.");
  }
  const member = asked.find((one) => !isBusy(one));
  return member ? { member, isReply: false } : null;
}

function readMaximum(value) {
  const { tokens = null, costMicroUsd = null } = readObject(
    value,
    "maximum",
    METRICS,
  );
  return { tokens, costMicroUsd };
}

/**
 * Takes the room for one more turn within the council's own bounds.
 * @param {{ tokens?: number, costMicroUsd?: number }} [request.maximum] The most
 *   the turn can use. It counts in full until the real figure is told.
 * @returns {{ usage: object } | { ended: string } | { waiting: object }}
 */
export function admitTurn(council, { member, maximum = {} }) {
  const usage = readMaximum(maximum);
  // What still runs is not cut off by a turn that nobody can start.
  const isIdle = openTurns(council).size === 0;
  const stop = (reason) =>
    isIdle ? { ended: reason } : { waiting: { reason: "turns_open" } };
  if (turnsOf(council, member).length >= council.limits.turnsPerMember) {
    return stop("turns_reached");
  }
  for (const metric of METRICS) {
    if (usage[metric] !== null && (!Number.isSafeInteger(usage[metric]) || usage[metric] <= 0))
      return { waiting: { reason: "bound_missing", metric } };
    const limit = council.limits[metric];
    if (limit === null) continue;
    if (usage[metric] === null) {
      return { waiting: { reason: "bound_missing", metric } };
    }
    const used = council.turns.reduce(
      (total, turn) => total + (turn.usage[metric] ?? 0),
      0,
    );
    if (used + usage[metric] > limit) return stop("budget_reached");
  }
  return { usage };
}

/** Replaces what a turn had reserved. A figure nobody reported stays as it was. */
export function settleTurn(council, { turn, usage }) {
  const told = readMaximum(usage);
  return change(council, {
    turns: council.turns.map((one) =>
      one.id === turn
        ? {
            ...one,
            usage: {
              tokens: told.tokens ?? one.usage.tokens,
              costMicroUsd: told.costMicroUsd ?? one.usage.costMicroUsd,
            },
          }
        : one,
    ),
  });
}

/**
 * Puts the operator's words into the room, also while the council is paused. A
 * synthesis that is on its way did not see them, so it is written again.
 * @param {{ id: string, text: string, to?: string, isTopic?: boolean, now: number }} said
 */
export function sayAsOperator(council, { id, text, to, isTopic, now }) {
  requireOngoing(council);
  if (to !== undefined) requireMember(council, to, "to");
  const seq = council.seq + 1;
  const entry = {
    id,
    seq,
    at: now,
    round: council.round,
    author: null,
    kind: isTopic ? "topic" : "message",
    to: to ?? null,
    text: readMessage(text, "text"),
    hash: hashOf(text),
    dissent: null,
    inputs: [],
    sources: [],
    dissents: [],
  };
  const outdated = openTurns(council, ({ kind }) => kind === "synthesis");
  return change(closeTurns(council, outdated, { reason: "steered" }), {
    seq,
    entries: [...council.entries, entry],
  });
}

/**
 * Replaces the list of members. Every reauthorization ends, because it was given
 * for the members of that time. Who left takes the memories it owned along, and
 * a member at another account gets nothing that was shared with the old one.
 */
export function changeMembers(council, { members: value, now }) {
  requireOngoing(council);
  const members = readMembers(value);
  const isKept = (member) => members.some((one) => sameMember(one, member));
  if (
    members.length === council.members.length &&
    council.members.every(isKept)
  ) {
    throw invalid("members");
  }
  const left = council.members.filter((member) => !isKept(member));
  const stays = new Set(members.map(({ companion }) => companion));
  let next = closeTurns(
    council,
    openTurns(council, ({ member }) => !isKept(member)),
    { reason: "member_changed" },
  );
  next = endCoverages(next, {
    ids: next.coverages.map(({ id }) => id),
    cause: "members_changed",
    now,
  });
  next = endGrants(next, {
    ids: next.grants
      .filter(({ owner }) => !stays.has(owner))
      .map(({ id }) => id),
    cause: "owner_left",
    now,
  });
  // A later return to this membership cannot reinstate an old approval.
  const entries = next.entries.map(({ approvedAudience, ...entry }) => entry);
  next = change(next, { members, entries });
  // The round may have waited for nobody but who left.
  return advance(fenceMembers(next, left), now);
}

/** The sessions of who left are closed, whatever became of their turns. */
function fenceMembers(council, left) {
  return change(council, {
    turns: council.turns.map((turn) =>
      left.some((member) => sameMember(member, turn.member))
        ? { ...turn, fenced: true }
        : turn,
    ),
  });
}
