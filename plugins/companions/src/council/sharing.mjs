// What members share with each other in one council, and what they think of each
// other there.
//
// - A memory is private to its companion until the operator shares it. A share
//   names one memory, one council and the members that get it, each with its
//   provider account. It is kept in that council, so no other council can use
//   it: there it has to be shared again.
// - Its owner is always among the recipients. In a council a companion is not
//   given its own memories either, unless they are shared there.
// - A relationship is what one member noted about another in an answer. It rests
//   on that entry and goes out of use with it.

import { invalid, Refusal, readId } from "../refusal.mjs";
import {
  endGrants,
  grantsFor,
  readExpiry,
  readRecipients,
} from "./confidentiality.mjs";
import { change, requireMember } from "./state.mjs";

/**
 * Shares one memory in this council.
 * @param {object} share
 * @param {string} share.owner The companion that has the memory.
 * @param {readonly string[]} [share.to] All members when left out.
 * @param {number | null} [share.expiresAt]
 */
export function shareMemory(
  council,
  { id, owner, memory, text, to, expiresAt = null, now },
) {
  const holder = requireMember(council, owner);
  const named = readRecipients(council, to);
  const seq = council.seq + 1;
  const grant = {
    id,
    council: council.id,
    owner,
    memory,
    text,
    recipients: named.includes(holder) ? named : [holder, ...named],
    seq,
    at: now,
    expiresAt: readExpiry(expiresAt, now),
    ended: null,
  };
  return change(council, { seq, grants: [...council.grants, grant] });
}

/** Takes the memory of a share back from the whole council. */
export function revokeShare(council, { grant, now }) {
  const known = council.grants.find(({ id }) => id === readId(grant, "grant"));
  if (!known) {
    throw new Refusal("unknown_grant", "The council has no such share.");
  }
  if (known.ended !== null) {
    throw new Refusal("grant_ended", "The share has ended already.", {
      cause: known.ended.cause,
    });
  }
  return endGrants(council, { ids: [grant], cause: "revoked", now });
}

/** The memories that a member may be given now, each once. */
export function itemsFor(council, member, now) {
  const items = new Map();
  for (const { id, owner, memory, text } of grantsFor(council, member, now)) {
    items.set(`${owner} ${memory}`, { grant: id, owner, text });
  }
  return [...items.values()];
}

/** Adds what an answer says of other members. It rests on the answer's entry. */
export function addRelations(council, { from, relations, entry, publication }) {
  const added = relations.map(({ toward, note }) => {
    if (toward === from) throw invalid("toward");
    requireMember(council, toward, "toward");
    return { from, toward, note, evidence: [entry] };
  });
  return change(council, { ...publication, relations: [...council.relations, ...added] });
}

/**
 * The latest note of a member about each other one, as far as all the entries
 * behind it are usable. An older one that still holds takes the place of a newer
 * one that does not.
 * @param {ReadonlySet<string>} usable The ids of the usable entries.
 */
export function relationsOf({ relations }, from, usable, textOnly) {
  const latest = new Map();
  for (const one of relations) {
    if (one.from !== from) continue;
    if (one.evidence.every((id) => usable.has(id) && !textOnly.has(id))) latest.set(one.toward, one);
  }
  return [...latest.values()];
}
