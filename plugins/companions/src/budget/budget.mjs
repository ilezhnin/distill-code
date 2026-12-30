// What a companion may spend on work that nobody asked for, and when it may do
// it. The caps hold for one local day. Quiet hours are a window of local time.
//
// - What the operator starts is never refused and never counted.
// - Autonomous work reserves its largest possible cost before it starts and
//   settles what it really used. A reservation that is never settled, as after
//   a crash, counts in full.
// - What the provider did not report is unknown and not zero. Under a cap it
//   counts as reserved, and autonomous work pauses until the figure arrives or
//   the operator sets the limits again.
// - A refusal has a reason and, when it ends by itself, `until` in milliseconds
//   since 1970.
//
// A budget is frozen plain data, and every change returns new data. The caller
// gives the time. The time zone is the one of the machine.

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
export const METRICS = Object.freeze(["turns", "tokens", "costMicroUsd"]);
/** The metrics that only the provider can report. */
const REPORTED = ["tokens", "costMicroUsd"];
const AUTONOMOUS = ["sleep", "initiative", "council"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
/** How long a settled attempt stays in the ledger. */
const KEPT_DAYS = 40;

/** Every metric is there. null is "no cap" for a limit, "unknown" for a use. */
function readAmounts(value, name) {
  const amounts = readObject(value, name, METRICS);
  return Object.freeze(
    Object.fromEntries(
      METRICS.map((metric) => {
        const amount = amounts[metric];
        return [metric, amount === null ? null : readWhole(amount, metric, 0)];
      }),
    ),
  );
}

/** Turns can always be counted, so they always have a cap. */
function readLimits(value) {
  const limits = readAmounts(value, "limits");
  if (limits.turns === null) throw invalid("turns");
  return limits;
}

function readQuietHours(value) {
  if (value === null) return null;
  const { start, end } = readObject(value, "quietHours", ["start", "end"]);
  for (const [name, time] of Object.entries({ start, end })) {
    if (typeof time !== "string" || !TIME.test(time)) throw invalid(name);
  }
  // It could mean the whole day as well as nothing.
  if (start === end) throw invalid("end");
  return Object.freeze({ start, end });
}

function readEntry(value) {
  const { attempt, origin, day, amounts, settled, estimated, accepted } =
    readObject(value, "entry", [
      "attempt",
      "origin",
      "day",
      "amounts",
      "settled",
      "estimated",
      "accepted",
    ]);
  if (typeof day !== "string" || !DAY.test(day)) throw invalid("day");
  return Object.freeze({
    attempt: readId(attempt, "attempt"),
    origin: readOneOf(origin, "origin", AUTONOMOUS),
    day,
    amounts: readAmounts(amounts, "amounts"),
    settled: readFlag(settled, "settled"),
    estimated: readList(estimated, "estimated", (metric) =>
      readOneOf(metric, "estimated", REPORTED),
    ),
    accepted: readFlag(accepted, "accepted"),
  });
}

/**
 * An entry is one autonomous attempt. `estimated` names what its provider did
 * not report, and `accepted` says that the operator set the limits after that.
 */
export function readBudget(saved) {
  const { version, limits, quietHours, entries } = readObject(saved, "budget", [
    "version",
    "limits",
    "quietHours",
    "entries",
  ]);
  const list = readList(entries, "entries", readEntry);
  if (new Set(list.map(({ attempt }) => attempt)).size !== list.length) {
    throw invalid("attempt");
  }
  return Object.freeze({
    version: readVersion(version, VERSION),
    limits: readLimits(limits),
    quietHours: readQuietHours(quietHours),
    entries: list,
  });
}

export const createBudget = () =>
  readBudget({
    version: VERSION,
    limits: { turns: 10, tokens: null, costMicroUsd: null },
    quietHours: null,
    entries: [],
  });

/** Changes the limits that are named. It also ends a pause for a lost figure. */
export function setLimits(budget, limits) {
  return readBudget({
    ...budget,
    limits: { ...budget.limits, ...readObject(limits, "limits", METRICS) },
    entries: budget.entries.map((entry) => ({
      ...entry,
      accepted: entry.accepted || entry.estimated.length > 0,
    })),
  });
}

/** @param {{ start: string, end: string } | null} quietHours "22:00" and such. */
export function setQuietHours(budget, quietHours) {
  return readBudget({ ...budget, quietHours });
}

const pad = (number) => String(number).padStart(2, "0");

function dayOf(now) {
  const date = new Date(now);
  return `${String(date.getFullYear()).padStart(4, "0")}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The local midnight `days` after the start of the day of `now`. */
function midnight(now, days) {
  const date = new Date(now);
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
  ).getTime();
}

/** When the quiet hours that `now` falls into end, or null outside of them. */
export function quietUntil({ quietHours }, now) {
  if (!quietHours) return null;
  const { start, end } = quietHours;
  function quiet(at) {
    const date = new Date(at);
    if (!Number.isFinite(date.getTime())) throw invalid("now");
    const time = pad(date.getHours()) + ":" + pad(date.getMinutes());
    return start > end
      ? time >= start || time < end
      : time >= start && time < end;
  }
  if (!quiet(now)) return null;
  // Walk real minutes across repeated and nonexistent local times.
  let until = (Math.floor(now / 60_000) + 1) * 60_000;
  while (quiet(until)) until += 60_000;
  return until;
}

/** What a day has used, reservations included. One unknown makes all unknown. */
function usedOn(budget, day, metric) {
  let used = 0;
  for (const entry of budget.entries) {
    if (entry.day !== day) continue;
    if (entry.amounts[metric] === null) return null;
    used += entry.amounts[metric];
  }
  return used;
}

function readMaximum(value) {
  const { tokens = null, costMicroUsd = null } = readObject(
    value,
    "maximum",
    REPORTED,
  );
  return readAmounts({ turns: 1, tokens, costMicroUsd }, "maximum");
}

/**
 * Says whether one more turn may start now.
 * @param {object} request
 * @param {"operator" | "sleep" | "initiative" | "council"} request.origin
 * @param {number} request.now
 * @param {{ tokens?: number, costMicroUsd?: number }} [request.maximum] The most
 *   the turn can use. A metric with a cap has to be here.
 * @returns {{ allowed: true } | { allowed: false, reason: string, metric?: string, until: number | null }}
 */
export function admit(
  budget,
  { origin, now, maximum = {}, quietSleep = false, notice = false },
) {
  if (origin === "operator") return { allowed: true };
  readOneOf(origin, "origin", AUTONOMOUS);
  const most = readMaximum(maximum);
  const refuse = (reason, until, metric) => ({
    allowed: false,
    reason,
    ...(metric && { metric }),
    until,
  });

  const quiet = quietUntil(budget, now);
  if (quiet !== null && !(origin === "sleep" && quietSleep))
    return refuse("quiet_hours", quiet);

  const capped = METRICS.filter((metric) =>
    budget.limits[metric] !== null && (!notice || metric === "turns"));
  if (!notice) {
    for (const metric of REPORTED)
      if (most[metric] === 0) return refuse("bound_missing", null, metric);
  }
  for (const { estimated, accepted } of budget.entries) {
    const metric = !accepted && estimated.find((one) => capped.includes(one));
    if (metric) return refuse("usage_unknown", null, metric);
  }
  for (const metric of capped) {
    const limit = budget.limits[metric];
    if (most[metric] === null) return refuse("bound_missing", null, metric);
    const used = usedOn(budget, dayOf(now), metric);
    const tomorrow = midnight(now, 1);
    if (used === null) return refuse("usage_unknown", tomorrow, metric);
    if (used + most[metric] > limit) {
      // What is over the cap alone does not fit tomorrow either.
      const until = most[metric] > limit ? null : tomorrow;
      return refuse("cap_reached", until, metric);
    }
  }
  return { allowed: true };
}

/**
 * Takes the room for one turn, if `admit` allows it. The budget comes back
 * unchanged when it does not, and for what the operator starts.
 */
export function reserve(
  budget,
  { attempt, origin, now, maximum = {}, quietSleep = false, notice = false },
) {
  readId(attempt, "attempt");
  const decision = admit(budget, { origin, now, maximum, quietSleep, notice });
  if (!decision.allowed || origin === "operator") return { budget, decision };
  const oldest = dayOf(midnight(now, -KEPT_DAYS));
  const kept = budget.entries.filter(
    ({ day, settled, estimated, accepted }) =>
      day >= oldest || !settled || (estimated.length > 0 && !accepted),
  );
  const entry = {
    attempt,
    origin,
    day: dayOf(now),
    amounts: readMaximum(maximum),
    settled: false,
    estimated: [],
    accepted: false,
  };
  return {
    budget: readBudget({ ...budget, entries: [...kept, entry] }),
    decision,
  };
}

/**
 * Replaces a reservation with what was used, also when that is more. A figure
 * that is missing can be told later. One that is known does not change.
 * @param {{ attempt: string, notStarted?: boolean, usage: { tokens?: number | null, costMicroUsd?: number | null } }} told
 */
export function settle(budget, { attempt, usage, notStarted = false }) {
  const told = readMaximum(usage);
  const known = budget.entries.find((entry) => entry.attempt === attempt);
  if (!known) {
    throw new Refusal("unknown_attempt", "No autonomous turn has this id.");
  }
  const open = known.settled ? known.estimated : REPORTED;
  const arrived = open.filter((metric) => told[metric] !== null);
  // Cancellation can settle estimates before the broker proves non-start.
  // Never erase a turn with reported consumption.
  const refund =
    notStarted === true &&
    known.amounts.turns === 1 &&
    REPORTED.every(
      (metric) =>
        told[metric] === 0 &&
        (open.includes(metric) || known.amounts[metric] === 0),
    );
  if (known.settled && arrived.length === 0 && !refund) return budget;
  const settled = {
    ...known,
    amounts: {
      ...known.amounts,
      ...(refund && { turns: 0 }),
      ...Object.fromEntries(arrived.map((metric) => [metric, told[metric]])),
    },
    settled: true,
    estimated: open.filter((metric) => told[metric] === null),
  };
  return readBudget({
    ...budget,
    entries: budget.entries.map((entry) => (entry === known ? settled : entry)),
  });
}

/** The caps, what today has used of them, and whether anything may start. */
export function reportBudget(budget, now) {
  const next = admit(budget, {
    origin: "sleep",
    now,
    quietSleep: false,
  });
  return {
    limits: budget.limits,
    used: Object.fromEntries(
      METRICS.map((metric) => [metric, usedOn(budget, dayOf(now), metric)]),
    ),
    resetsAt: midnight(now, 1),
    quietHours: budget.quietHours,
    paused: next.allowed ? null : next,
  };
}
