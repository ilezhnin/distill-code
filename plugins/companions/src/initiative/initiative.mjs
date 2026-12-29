// When a companion may speak first. It is off until the operator turns it on.
//
// Every one of these has to agree: the operator has turned it on, no Stop is
// waiting for the operator's next message, a chat is bound, enough time has
// passed since either side last spoke first, and the budget with its quiet hours
// has room. The first that does not is named.
//
// Stop is read from two places. A turn of the ledger that ended as cancelled
// holds until the operator writes in a later turn, so a replay finds the same.
// `stoppedAt` is a Stop that was seen live or given outside of a turn.
//
// This module sends nothing. It says when, and counts what the caller sends.

import { admit, reserve } from "../budget/budget.mjs";
import {
  readFlag,
  readObject,
  readOneOf,
  readVersion,
  readWhole,
} from "../refusal.mjs";

const VERSION = 1;
const MINUTE = 60_000;
const MIN_MINUTES = 15;
const MAX_MINUTES = 7 * 24 * 60;

const readTime = (value, name) =>
  value === null ? null : readWhole(value, name, 0);

/**
 * `everyMinutes` is the least time between the last word and the next outreach.
 * `enabledAt`, `stoppedAt` and `lastAt` are times or null.
 */
export function readInitiative(saved) {
  const {
    version,
    enabled,
    deliver = "chat",
    everyMinutes,
    enabledAt,
    stoppedAt,
    lastAt,
  } = readObject(saved, "initiative", [
    "version",
    "enabled",
    "deliver",
    "everyMinutes",
    "enabledAt",
    "stoppedAt",
    "lastAt",
  ]);
  return Object.freeze({
    version: readVersion(version, VERSION),
    deliver: readOneOf(deliver, "deliver", ["chat", "notice"]),
    enabled: readFlag(enabled, "enabled"),
    everyMinutes: readWhole(
      everyMinutes,
      "everyMinutes",
      MIN_MINUTES,
      MAX_MINUTES,
    ),
    enabledAt: readTime(enabledAt, "enabledAt"),
    stoppedAt: readTime(stoppedAt, "stoppedAt"),
    lastAt: readTime(lastAt, "lastAt"),
  });
}

export const createInitiative = () =>
  readInitiative({
    version: VERSION,
    enabled: false,
    everyMinutes: 240,
    enabledAt: null,
    stoppedAt: null,
    lastAt: null,
  });

/** Turning it on does not lift a Stop. */
export function setInitiative(
  initiative,
  {
    enabled = initiative.enabled,
    everyMinutes = initiative.everyMinutes,
    deliver = initiative.deliver,
    now,
  },
) {
  const isTurnedOn = enabled === true && !initiative.enabled;
  return readInitiative({
    ...initiative,
    enabled,
    deliver,
    everyMinutes,
    enabledAt: isTurnedOn ? now : initiative.enabledAt,
  });
}

/** The operator pressed Stop. An older one never replaces a newer one. */
export function stopInitiative(initiative, { now }) {
  if ((initiative.stoppedAt ?? -1) >= now) return initiative;
  return readInitiative({ ...initiative, stoppedAt: now });
}

const isFromOperator = ({ messages }) =>
  messages.some(({ author }) => author === "operator");

/**
 * Whether a Stop still waits for the operator's next message.
 * @param {readonly import("../ledger/ledger.mjs").Exchange[]} exchanges Oldest first.
 */
export function isStopped({ stoppedAt }, exchanges) {
  const cancelled = exchanges.findLastIndex(
    ({ outcome }) => outcome === "cancelled",
  );
  if (cancelled !== -1) {
    const later = exchanges.slice(cancelled + 1);
    if (!later.some(isFromOperator)) return true;
  }
  return (
    stoppedAt !== null &&
    !exchanges.some(
      (exchange) => exchange.startedAt > stoppedAt && isFromOperator(exchange),
    )
  );
}

/** The first moment at which the companion may speak, budget aside. */
export function nextOpportunity(initiative, exchanges) {
  const { enabledAt, lastAt, everyMinutes } = initiative;
  const spoken = exchanges.reduce(
    (latest, { startedAt }) => Math.max(latest, startedAt),
    0,
  );
  return Math.max(enabledAt ?? 0, lastAt ?? 0, spoken) + everyMinutes * MINUTE;
}

/**
 * @param {object} from
 * @param {number} from.now
 * @param {readonly import("../ledger/ledger.mjs").Exchange[]} from.exchanges
 * @param {boolean} from.hasChat Whether a chat is bound to speak in.
 * @param {object} from.budget
 * @param {{ tokens?: number, costMicroUsd?: number }} [from.maximum]
 * @returns {{ allowed: true } | { allowed: false, reason: string, until: number | null }}
 */
export function checkInitiative(
  initiative,
  { now, exchanges, hasChat, budget, maximum, notice = false },
) {
  const refuse = (reason, until = null) => ({ allowed: false, reason, until });
  if (!initiative.enabled) return refuse("initiative_off");
  if (isStopped(initiative, exchanges)) return refuse("operator_stop");
  if (!hasChat) return refuse("no_chat");
  const decision = admit(budget, { origin: "initiative", now, maximum, notice });
  if (decision.reason === "bound_missing") return decision;
  const due = nextOpportunity(initiative, exchanges);
  if (now < due) return refuse("not_due", due);
  return decision;
}

/** Takes the opportunity: it is counted before anything is sent. */
export function claimInitiative(initiative, { attempt, ...from }) {
  const { now, maximum } = from;
  const decision = checkInitiative(initiative, from);
  if (!decision.allowed) return { initiative, budget: from.budget, decision };
  const taken = reserve(from.budget, {
    attempt,
    notice: from.notice,
    origin: "initiative",
    now,
    maximum,
  });
  return {
    initiative: readInitiative({ ...initiative, lastAt: now }),
    budget: taken.budget,
    decision,
  };
}
