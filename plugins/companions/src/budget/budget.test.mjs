// Run: node --test src/budget/budget.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  admit,
  createBudget,
  quietUntil,
  readBudget,
  reportBudget,
  reserve,
  setLimits,
  setQuietHours,
  settle,
} from "./budget.mjs";

/** Local time of an invented day. */
const at = (day, hours, minutes = 0) =>
  new Date(2026, 5, day, hours, minutes).getTime();
const NOON = at(10, 12);
const reopen = (budget) => readBudget(JSON.parse(JSON.stringify(budget)));

const ask = (budget, fields = {}) =>
  admit(budget, { origin: "sleep", now: NOON, ...fields });
function take(budget, attempt, fields = {}) {
  const taken = reserve(budget, {
    attempt,
    origin: "sleep",
    now: NOON,
    ...fields,
  });
  assert.deepEqual(taken.decision, { allowed: true });
  return reopen(taken.budget);
}

describe("caps", () => {
  it("count turns from the start, reservations included", () => {
    let budget = setLimits(createBudget(), { turns: 2 });
    budget = take(budget, "a1");
    budget = settle(budget, { attempt: "a1", usage: {} });
    budget = take(budget, "a2", { origin: "initiative" });
    const refused = {
      allowed: false,
      reason: "cap_reached",
      metric: "turns",
      until: at(11, 0),
    };
    assert.deepEqual(ask(budget), refused);
    const same = reserve(budget, {
      attempt: "a3",
      origin: "sleep",
      now: NOON,
    });
    assert.equal(same.budget, budget);
    assert.deepEqual(same.decision, refused);
    assert.deepEqual(ask(budget, { now: at(11, 0) }), { allowed: true });
  });

  it("never let two reservations share the same room", () => {
    let budget = setLimits(createBudget(), { tokens: 1000 });
    budget = take(budget, "a1", { maximum: { tokens: 600 } });
    const next = { maximum: { tokens: 600 } };
    assert.equal(ask(budget, next).reason, "cap_reached");
    budget = settle(budget, { attempt: "a1", usage: { tokens: 400 } });
    assert.deepEqual(ask(budget, next), { allowed: true });
  });

  it("charge all that was used, also over the cap", () => {
    let budget = setLimits(createBudget(), { costMicroUsd: 500 });
    budget = take(budget, "a1", { maximum: { costMicroUsd: 500 } });
    budget = settle(budget, { attempt: "a1", usage: { costMicroUsd: 900 } });
    assert.equal(reportBudget(budget, NOON).used.costMicroUsd, 900);
    const { reason } = ask(budget, { maximum: { costMicroUsd: 1 } });
    assert.equal(reason, "cap_reached");
  });

  it("say that a turn over the whole cap fits on no day", () => {
    const budget = setLimits(createBudget(), { tokens: 10 });
    const { reason, until } = ask(budget, { maximum: { tokens: 11 } });
    assert.deepEqual([reason, until], ["cap_reached", null]);
  });

  it("belong to the day on which the turn started", () => {
    let budget = setLimits(createBudget(), { tokens: 100 });
    const late = { now: at(10, 23, 59), maximum: { tokens: 90 } };
    budget = take(budget, "a1", late);
    budget = settle(budget, { attempt: "a1", usage: { tokens: 90 } });
    assert.equal(reportBudget(budget, at(11, 0, 1)).used.tokens, 0);
    assert.equal(reportBudget(budget, NOON).used.tokens, 90);
  });
});

describe("figures that are missing", () => {
  const capped = setLimits(createBudget(), { tokens: 1000 });
  const paused = {
    allowed: false,
    reason: "usage_unknown",
    metric: "tokens",
    until: null,
  };
  const maximum = { tokens: 100 };
  const unreported = () =>
    settle(take(capped, "a1", { maximum }), { attempt: "a1", usage: {} });

  it("refuse a turn whose size under a cap nobody can tell", () => {
    const { reason, metric } = ask(capped);
    assert.deepEqual([reason, metric], ["bound_missing", "tokens"]);
  });

  it("pause autonomous work and count as reserved, not as zero", () => {
    const budget = reopen(unreported());
    assert.deepEqual(ask(budget, { maximum }), paused);
    // Another day does not make the figure known.
    assert.deepEqual(ask(budget, { maximum, now: at(12, 12) }), paused);
    assert.equal(reportBudget(budget, NOON).used.tokens, 100);
    assert.deepEqual(reportBudget(budget, NOON).paused, paused);
  });

  it("end the pause when they arrive, and are taken once", () => {
    const late = { attempt: "a1", usage: { tokens: 70 } };
    const budget = settle(unreported(), late);
    assert.deepEqual(ask(budget, { maximum }), { allowed: true });
    assert.equal(reportBudget(budget, NOON).used.tokens, 70);
    const again = { attempt: "a1", usage: { tokens: 1 } };
    assert.equal(settle(budget, again), budget);
  });

  it("end the pause when the operator sets the limits again", () => {
    const lifted = setLimits(unreported(), { tokens: null });
    assert.deepEqual(ask(lifted), { allowed: true });
    const again = setLimits(unreported(), { tokens: 1000 });
    assert.deepEqual(ask(again, { maximum }), { allowed: true });
    // A turn that was still open then can pause it once more.
    let open = setLimits(take(capped, "a1", { maximum }), { tokens: 900 });
    open = settle(open, { attempt: "a1", usage: { tokens: null } });
    assert.deepEqual(ask(open, { maximum }), paused);
  });

  it("do not matter without a cap, until one is set for the same day", () => {
    let budget = take(createBudget(), "a1");
    budget = settle(budget, { attempt: "a1", usage: {} });
    assert.deepEqual(ask(budget), { allowed: true });
    assert.equal(reportBudget(budget, NOON).used.tokens, null);
    budget = setLimits(budget, { tokens: 1000 });
    const { reason, until } = ask(budget, { maximum });
    assert.deepEqual([reason, until], ["usage_unknown", at(11, 0)]);
  });
});

describe("quiet hours", () => {
  const night = setQuietHours(createBudget(), { start: "22:30", end: "07:00" });
  const siesta = setQuietHours(createBudget(), {
    start: "13:00",
    end: "15:00",
  });

  it("cover a window of local time, also over midnight", () => {
    for (const [budget, now, until] of [
      [night, at(10, 22, 29), null],
      [night, at(10, 22, 30), at(11, 7)],
      [night, at(11, 0), at(11, 7)],
      [night, at(11, 6, 59), at(11, 7)],
      [night, at(11, 7), null],
      [siesta, at(10, 12, 59), null],
      [siesta, at(10, 13), at(10, 15)],
      [siesta, at(10, 15), null],
      [createBudget(), at(10, 3), null],
    ]) {
      assert.equal(quietUntil(budget, now), until);
    }
  });

  it("pause autonomous work and say until when", () => {
    const now = at(10, 23);
    for (const origin of ["sleep", "initiative", "council"]) {
      assert.deepEqual(admit(night, { origin, now }), {
        allowed: false,
        reason: "quiet_hours",
        until: at(11, 7),
      });
    }
    const off = setQuietHours(night, null);
    assert.deepEqual(ask(off, { now }), { allowed: true });
  });

  it("refuse a window that cannot be read", () => {
    for (const window of [
      { start: "22:00", end: "22:00" },
      { start: "24:00", end: "07:00" },
      { start: "9:00", end: "10:00" },
      { start: "22:00" },
      "22:00-07:00",
    ]) {
      assert.throws(() => setQuietHours(createBudget(), window), {
        code: "invalid_input",
      });
    }
  });
});

describe("what the operator starts", () => {
  it("is never refused and never counted", () => {
    let budget = setLimits(createBudget(), { turns: 0, tokens: 0 });
    budget = setQuietHours(budget, { start: "00:00", end: "23:59" });
    assert.equal(ask(budget).allowed, false);
    const request = { attempt: "a1", origin: "operator", now: NOON };
    const taken = reserve(budget, request);
    assert.deepEqual(taken.decision, { allowed: true });
    assert.equal(taken.budget, budget);
  });
});

describe("the ledger", () => {
  it("refunds only the refused attempt after settling unknown usage", () => {
    const maximum = { tokens: 500, costMicroUsd: 12 };
    let budget = take(createBudget(), "older", { maximum });
    budget = settle(budget, { attempt: "older", usage: {} });
    budget = take(budget, "waiting", { maximum });
    budget = settle(budget, { attempt: "waiting", usage: {} });
    budget = take(budget, "newer", { maximum });
    const proof = {
      attempt: "waiting",
      usage: { tokens: 0, costMicroUsd: 0 },
      notStarted: true,
    };
    const after = reopen(settle(budget, proof));
    assert.deepEqual(after.entries[0], budget.entries[0]);
    assert.deepEqual(after.entries[2], budget.entries[2]);
    assert.deepEqual(after.entries[1], {
      ...budget.entries[1],
      amounts: { turns: 0, tokens: 0, costMicroUsd: 0 },
      estimated: [],
    });
    assert.equal(reportBudget(after, NOON).used.turns, 2);
    assert.equal(settle(after, proof), after);
  });

  it("keeps the turn without strict proof or with reported consumption", () => {
    const reserved = take(createBudget(), "a1");
    const usage = { tokens: 0, costMicroUsd: 0 };
    for (const notStarted of [undefined, false, "true", 1]) {
      const told = { attempt: "a1", usage, notStarted };
      const unknown = settle(reserved, { attempt: "a1", usage: {} });
      for (const before of [reserved, unknown]) {
        assert.equal(settle(before, told).entries[0].amounts.turns, 1);
      }
    }
    const reported = settle(reserved, { attempt: "a1", usage: { tokens: 5 } });
    const after = settle(reported, { attempt: "a1", usage, notStarted: true });
    assert.equal(after.entries[0].amounts.tokens, 5);
    assert.equal(after.entries[0].amounts.turns, 1);
  });

  it("refuses attempts it does not know or knows already", () => {
    const budget = take(createBudget(), "a1");
    const again = { attempt: "a1", origin: "sleep", now: NOON };
    assert.throws(() => reserve(budget, again), { code: "invalid_input" });
    assert.throws(() => settle(budget, { attempt: "a2", usage: {} }), {
      code: "unknown_attempt",
    });
    assert.throws(() => ask(budget, { origin: "errand" }), {
      code: "invalid_input",
    });
  });

  it("forgets settled turns of long ago, and nothing that is open", () => {
    let budget = take(createBudget(), "settled");
    budget = settle(budget, {
      attempt: "settled",
      usage: { tokens: 1, costMicroUsd: 1 },
    });
    budget = take(budget, "open");
    budget = take(budget, "new", { now: at(10 + 60, 12) });
    assert.deepEqual(
      budget.entries.map(({ attempt }) => attempt),
      ["open", "new"],
    );
  });

  it("always has a cap for turns and refuses other limits", () => {
    for (const limits of [
      { turns: null },
      { tokens: -1 },
      { tokens: 1.5 },
      { euros: 5 },
    ]) {
      assert.throws(() => setLimits(createBudget(), limits), {
        code: "invalid_input",
      });
    }
  });
});

it("audit_c10_regression", () => {
  for (const metric of ["tokens", "costMicroUsd"]) {
    const budget = setLimits(createBudget(), { [metric]: 0 });
    for (const origin of ["council", "sleep", "initiative"]) {
      const result = reserve(budget, { origin, attempt: "zero", now: NOON, maximum: { [metric]: 0 } });
      assert.equal(result.decision.allowed, false);
      assert.equal(result.budget, budget);
    }
  }
});

it("audit_c10_control", () => {
  const budget = take(setLimits(createBudget(), { tokens: 1 }), "one", { maximum: { tokens: 1 } });
  const done = settle(budget, { attempt: "one", usage: { tokens: 0 } });
  assert.equal(reportBudget(done, NOON).used.tokens, 0);
});

it("audit_c21_regression", () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = "America/Los_Angeles";
    for (const [start, end, expected] of [
      ["2026-11-01T01:05:00-08:00", "01:45", "2026-11-01T01:45:00-08:00"],
      ["2026-03-08T01:55:00-08:00", "02:30", "2026-03-08T03:00:00-07:00"],
    ]) {
      const budget = setQuietHours(createBudget(), { start: "00:30", end });
      const until = Date.parse(expected);
      assert.equal(quietUntil(budget, Date.parse(start)), until);
      assert.equal(quietUntil(budget, until - 1), until);
      assert.equal(quietUntil(budget, until), null);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

it("audit_c21_control", () => {
  const budget = setQuietHours(createBudget(), { start: "23:00", end: "06:00" });
  assert.equal(quietUntil(budget, at(9, 23)), quietUntil(budget, at(10, 5)));
  assert.equal(quietUntil(budget, at(10, 6)), null);
});
