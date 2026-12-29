// What a member may still be given, and what a revocation does to a council.
//
// - A publication and a revocation are each one saved change of the council, so
//   one of them is first. A revocation that is first finds the turn open: it is
//   discarded with its answer and its session is closed. A publication that is
//   first stands: the entry stays as it is and gains a mark.
// - A marked entry is given to nobody any more, and neither is anything that
//   rests on it, however far away. Marks never end.
// - The operator can let one marked entry back in, for named members, after
//   reading it. That is a coverage. It frees the exact text of that entry and
//   nothing else: not the memory, not what the entry was made of, not what was
//   made of it before. The entry keeps its inputs, so the next revocation of the
//   same memory still finds it and all that was written since.
// - A coverage ends when it expires, when the members change, when the operator
//   withdraws it and when a new mark reaches the entry. What was written from
//   the entry in the meantime is then marked too.

import { wording } from "../memory/memory-book.mjs";
import { Refusal, readId, readWhole } from "../refusal.mjs";
import {
  change,
  closeTurns,
  fence,
  hashOf,
  isOpen,
  requireEntry,
  requireMember,
  sameMember,
} from "./state.mjs";

/** Shorter words of a memory turn up by chance. */
const MIN_REPEATED = 8;

const isLive = ({ ended, expiresAt }, now) =>
  ended === null && (expiresAt === null || expiresAt > now);

const sameItem = (one, other) =>
  one.owner === other.owner && one.memory === other.memory;

const includesMember = (members, member) =>
  members.some((one) => sameMember(one, member));

/** The shares that let a member have an item now. */
export const grantsFor = ({ grants }, member, now) =>
  grants.filter(
    (grant) => isLive(grant, now) && includesMember(grant.recipients, member),
  );

const markedEntries = ({ marks }) =>
  new Set(marks.flatMap(({ entries }) => entries));

const liveCoverage = ({ coverages }, entry, now) =>
  coverages.find((one) => one.entry === entry && isLive(one, now));

const sameSet = (a, b) =>
  a.length === b.length && a.every((one) => includesMember(b, one));

function canForward(proof, members, audience) {
  return proof && sameSet(proof.members, members) && sameSet(proof.accounts, audience);
}

/** Coverage authorizes the text alone. Denials propagate even through coverage. */
export function usableEntries(council, member, now, audience) {
  const denied = new Set();
  const textOnly = new Set();
  const marked = markedEntries(council);
  const allowed = grantsFor(council, member, now);
  const usable = new Set();
  const live = new Set(
    council.grants
      .filter(
        (grant) =>
          isLive(grant, now) && allowed.some((one) => sameItem(one, grant)),
      )
      .map(({ id }) => id),
  );
  // Inputs are earlier entries, so one pass from the start settles them all.
  for (const entry of council.entries) {
    const { id, inputs, author, to, approvedAudience } = entry;
    if ((author === null && to !== null && to !== member.companion) ||
        inputs.some((input) => denied.has(input.entry)) ||
        (author && audience && !canForward(approvedAudience, council.members, audience))) {
      denied.add(id);
      continue;
    }
    const coverage = liveCoverage(council, id, now);
    const isCovered =
      coverage?.hash === hashOf(entry.text) &&
      includesMember(coverage.recipients, member) &&
      includesMember(council.members, member);
    const isSound =
      !marked.has(id) &&
      inputs.every(({ entry, grant }) =>
        entry === undefined ? live.has(grant) : usable.has(entry),
      );
    if (isCovered && !isSound) textOnly.add(id);
    if (isCovered || isSound) usable.add(id);
  }
  return { usable, textOnly };
}

/** Marked, and not let back in for anybody. */
export function excludedEntries(council, now) {
  const marked = [...markedEntries(council)];
  return new Set(marked.filter((id) => !liveCoverage(council, id, now)));
}

/** Refuses a turn that was given something it may not have any more. */
export function requireBasis(council, { member, inputs }, now, audience) {
  const { usable } = usableEntries(council, member, now, audience);
  const grants = new Set(grantsFor(council, member, now).map(({ id }) => id));
  const isSound = inputs.every(({ entry, grant }) =>
    entry === undefined ? grants.has(grant) : usable.has(entry),
  );
  if (!isSound) {
    throw new Refusal(
      "basis_revoked",
      "The turn was given something that is not shared any more.",
    );
  }
}

/** Every entry that rests on the roots. `passes` says where to go on. */
function dependents(council, { entries, grants }, passes = () => true) {
  const reached = new Set(entries);
  for (const one of council.entries) {
    const isReached = one.inputs.some(({ entry, grant }) =>
      entry === undefined ? grants.has(grant) : reached.has(entry),
    );
    if (isReached && passes(one)) reached.add(one.id);
  }
  return reached;
}

/** The turns, open or not, whose session was given any of this. */
const turnsWith = ({ turns }, entries, grants) =>
  turns.filter(({ inputs }) =>
    inputs.some(({ entry, grant }) =>
      entry === undefined ? grants.has(grant) : entries.has(entry),
    ),
  );

/** Closes the sessions that were given any of this, and discards open turns. */
function closeSessions(council, { entries, grants }, reason) {
  const given = turnsWith(council, entries, grants);
  const ids = new Set(given.map(({ id }) => id));
  return fence(closeTurns(council, ids, { reason }), ids);
}

/**
 * Ends shares. The operator's revocation, a forgotten memory and an owner that
 * left take the memory back from the whole council, whichever share is named.
 * An expiry ends the one share.
 */
export function endGrants(council, { ids, cause, now }) {
  let next = council;
  for (const id of ids) {
    const named = next.grants.find((grant) => grant.id === id);
    if (!named || named.ended !== null) continue;
    const roots = next.grants.filter((grant) =>
      cause === "expired" ? grant === named : sameItem(grant, named),
    );
    const grants = new Set(roots.map((grant) => grant.id));
    const entries = dependents(next, { entries: [], grants });
    const seq = next.seq + 1;
    const ended = { seq, at: now, cause };
    const mark = {
      seq,
      at: now,
      cause,
      grant: id,
      coverage: null,
      entries: [...entries],
    };
    next = change(next, {
      seq,
      grants: next.grants.map((grant) =>
        grants.has(grant.id) && grant.ended === null
          ? { ...grant, text: null, ended }
          : grant,
      ),
      marks: entries.size > 0 ? [...next.marks, mark] : next.marks,
      coverages: next.coverages.map((one) =>
        one.ended === null && entries.has(one.entry) ? { ...one, ended } : one,
      ),
    });
    next = closeSessions(next, { entries, grants }, cause);
  }
  return next;
}

/** Ends coverages, and marks what was written from their entries since. */
export function endCoverages(council, { ids, cause, now }) {
  let next = council;
  for (const id of ids) {
    const named = next.coverages.find((one) => one.id === id);
    if (!named || named.ended !== null) continue;
    const marked = markedEntries(next);
    const entries = dependents(
      next,
      { entries: [named.entry], grants: new Set() },
      // A marked one was out already, or has a coverage of its own.
      (entry) => !marked.has(entry.id),
    );
    const lost = [...entries].filter((entry) => entry !== named.entry);
    const seq = next.seq + 1;
    const mark = {
      seq,
      at: now,
      cause: "reauthorization_ended",
      grant: null,
      coverage: id,
      entries: lost,
    };
    next = change(next, {
      seq,
      coverages: next.coverages.map((one) =>
        one === named ? { ...one, ended: { seq, at: now, cause } } : one,
      ),
      marks: lost.length > 0 ? [...next.marks, mark] : next.marks,
    });
    next = closeSessions(
      next,
      { entries, grants: new Set() },
      "reauthorization_ended",
    );
  }
  return next;
}

/**
 * Ends what ended by itself since the last change.
 * @param {(owner: string, memory: string) => boolean} [isInUse] Whether the
 *   owner still has the memory. A forgotten or corrected one is taken back.
 */
export function settleShares(council, { now, isInUse = () => true }) {
  const open = council.grants.filter(({ ended }) => ended === null);
  const idsOf = (list) => list.map(({ id }) => id);
  const isGone = ({ owner, memory }) => !isInUse(owner, memory);
  const isExpired = (one) => !isLive(one, now);
  let next = endGrants(council, {
    ids: idsOf(open.filter(isGone)),
    cause: "forgotten",
    now,
  });
  next = endGrants(next, {
    ids: idsOf(open.filter(isExpired)),
    cause: "expired",
    now,
  });
  const lapsed = next.coverages.filter(
    (one) => one.ended === null && isExpired(one),
  );
  return endCoverages(next, { ids: idsOf(lapsed), cause: "expired", now });
}

/**
 * Lets one excluded entry back in for the named members.
 * @param {object} request
 * @param {string} request.hash The hash of the text that the operator read.
 * @param {readonly string[]} [request.to] All members when left out.
 * @param {number | null} [request.expiresAt]
 */
export function reauthorize(
  council,
  { id, entry, hash, to, expiresAt = null, now },
) {
  const { text } = requireEntry(council, readId(entry, "entry"));
  if (!markedEntries(council).has(entry)) {
    throw new Refusal("not_excluded", "The entry is not out of use.", {
      entry,
    });
  }
  if (liveCoverage(council, entry, now)) {
    throw new Refusal(
      "already_reauthorized",
      "The entry is reauthorized. Withdraw that first.",
      { entry },
    );
  }
  if (hash !== hashOf(text)) {
    throw new Refusal("text_not_confirmed", "This is not the entry's text.", {
      entry,
    });
  }
  const seq = council.seq + 1;
  const coverage = {
    id,
    entry,
    hash,
    recipients: readRecipients(council, to),
    seq,
    at: now,
    expiresAt: readExpiry(expiresAt, now),
    marks: council.marks
      .filter(({ entries }) => entries.includes(entry))
      .map((mark) => mark.seq),
    ended: null,
  };
  return change(council, {
    seq,
    coverages: [...council.coverages, coverage],
  });
}

/** Takes the reauthorization of one entry back. */
export function withdrawReauthorization(council, { entry, now }) {
  const coverage = liveCoverage(council, entry, now);
  if (!coverage) {
    throw new Refusal("not_reauthorized", "The entry is not reauthorized.", {
      entry,
    });
  }
  return endCoverages(council, { ids: [coverage.id], cause: "withdrawn", now });
}

/** Named members with the accounts they have now. */
export function readRecipients(council, to) {
  if (to === undefined) return council.members;
  if (!Array.isArray(to) || to.length === 0 || new Set(to).size < to.length) {
    throw new Refusal("invalid_input", "Name each recipient once.", {
      field: "to",
    });
  }
  return to.map((companion) => requireMember(council, companion, "to"));
}

export const readExpiry = (expiresAt, now) =>
  expiresAt === null ? null : readWhole(expiresAt, "expiresAt", now + 1);

/**
 * Looks for the member's own memories in its answer, word for word. A paraphrase
 * is not found: this is the second line, after what the request leaves out.
 * @param {readonly { memory: string, text: string }[]} own
 * @returns {{ grants: string[], unshared: string[] }} The shares that the answer
 *   used without being given them, and the memories that are not shared here.
 */
export function findRepeated(council, turn, own, now, automatic = false) {
  const { text, dissent, relations } = turn.answer;
  const combined = [text, dissent ?? "", ...relations.map(({ note }) => note)].join(" ");
  const said = wording(combined);
  const tokens = (value) => value.normalize("NFKD").match(/[\p{L}\p{N}]+/gu)?.map(wording) ?? [];
  const { companion: owner } = turn.member;
  // Text-only coverage cannot make an old underlying grant live again.
  const given = new Set(turn.inputs.map(({ grant }) => grant));
  const allowed = grantsFor(council, turn.member, now);
  const grants = [];
  const unshared = [];
  const runs = new Set();
  if (automatic) {
    const words = tokens(combined);
    for (let i = 4; i < words.length; i++)
      runs.add(words.slice(i - 4, i + 1).join(" "));
  }
  for (const { memory, text: words } of own) {
    const old = wording(words);
    // Automatic publication has no operator review, even for short memories.
    const parts = tokens(words);
    const overlap = automatic && parts.some((_, i) =>
      i >= 4 && runs.has(parts.slice(i - 4, i + 1).join(" ")),
    );
    if (old.length < (automatic ? 1 : MIN_REPEATED) || (!said.includes(old) && !overlap))
      continue;
    if (!memory) throw new Refusal("private_words", "Review the answer because it repeats recent conversation.");
    const item = { owner, memory };
    const share = allowed.find((grant) => sameItem(grant, item));
    if (!share) unshared.push(memory);
    else if (!given.has(share.id)) grants.push(share.id);
  }
  return { grants, unshared };
}

/** What a change did, for the operator and for whoever runs the sessions. */
export function compareCouncils(before, after, now) {
  const excluded = excludedEntries(before, now);
  const old = new Map(before.turns.map((turn) => [turn.id, turn]));
  const changed = after.turns.filter(({ id }) => old.has(id));
  return {
    excluded: [...excludedEntries(after, now)].filter(
      (id) => !excluded.has(id),
    ),
    discarded: changed
      .filter((turn) => isOpen(old.get(turn.id)) && !isOpen(turn))
      .map(({ id }) => id),
    fenced: changed
      .filter(({ id, fenced }) => fenced && !old.get(id).fenced)
      .map(({ id }) => id),
  };
}
