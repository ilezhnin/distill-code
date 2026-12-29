// Run: node --test src/initiative/initiative.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createBudget, setLimits, setQuietHours } from "../budget/budget.mjs";
import {
  checkInitiative,
  claimInitiative,
  createInitiative,
  isStopped,
  readInitiative,
  setInitiative,
  stopInitiative,
} from "./initiative.mjs";

const HOUR = 3_600_000;
const START = new Date(2026, 5, 10, 8).getTime();
const at = (hours) => START + hours * HOUR;

const turn = (hours, outcome = "completed", author = "operator") => ({
  lineage: "chat-1",
  turn: `t${hours}`,
  ordinal: hours,
  startedAt: at(hours),
  outcome,
  messages: [{ id: `m${hours}`, author, revision: 1, text: "Hello" }],
});

const on = setInitiative(createInitiative(), {
  enabled: true,
  everyMinutes: 60,
  now: START,
});
const check = (initiative, now, fields = {}) =>
  checkInitiative(initiative, {
    now,
    exchanges: [],
    hasChat: true,
    budget: createBudget(),
    ...fields,
  });

describe("speaking first", () => {
  it("is off until the operator turns it on", () => {
    assert.deepEqual(check(createInitiative(), at(99)), {
      allowed: false,
      reason: "initiative_off",
      until: null,
    });
    assert.deepEqual(check(on, at(99)), { allowed: true });
    const off = setInitiative(on, { enabled: false, now: at(1) });
    assert.equal(check(off, at(99)).reason, "initiative_off");
  });

  it("waits after it was turned on and after the last word", () => {
    assert.deepEqual(check(on, START), {
      allowed: false,
      reason: "not_due",
      until: at(1),
    });
    assert.deepEqual(check(on, at(1)), { allowed: true });
    const exchanges = [turn(3)];
    assert.equal(check(on, at(3.5), { exchanges }).until, at(4));
    assert.deepEqual(check(on, at(4), { exchanges }), { allowed: true });
  });

  it("needs a chat, open hours and room in the budget", () => {
    const reasonOf = (fields) => check(on, at(4), fields).reason;
    assert.equal(reasonOf({ hasChat: false }), "no_chat");
    const quiet = setQuietHours(createBudget(), {
      start: "11:00",
      end: "13:00",
    });
    assert.equal(reasonOf({ budget: quiet }), "quiet_hours");
    const spent = setLimits(createBudget(), { turns: 0 });
    assert.equal(reasonOf({ budget: spent }), "cap_reached");
    const capped = setLimits(createBudget(), { tokens: 100 });
    assert.equal(reasonOf({ budget: capped }), "bound_missing");
    const fits = { budget: capped, maximum: { tokens: 100 } };
    assert.deepEqual(check(on, at(4), fits), { allowed: true });
  });

  it("is counted once it is taken, and then waits again", () => {
    const from = { exchanges: [], hasChat: true, budget: createBudget() };
    const taken = claimInitiative(on, { ...from, attempt: "a1", now: at(2) });
    assert.deepEqual(taken.decision, { allowed: true });
    assert.equal(taken.budget.entries[0].origin, "initiative");
    const saved = readInitiative(JSON.parse(JSON.stringify(taken.initiative)));
    assert.equal(check(saved, at(2.5)).until, at(3));
    const early = claimInitiative(saved, {
      ...from,
      budget: taken.budget,
      attempt: "a2",
      now: at(2.5),
    });
    assert.equal(early.decision.reason, "not_due");
    assert.equal(early.initiative, saved);
    assert.equal(early.budget, taken.budget);
  });
});

describe("Stop", () => {
  const stopped = stopInitiative(on, { now: at(2) });

  it("holds until the operator writes, however long that takes", () => {
    assert.equal(check(stopped, at(9999)).reason, "operator_stop");
    const before = [turn(1), turn(2)];
    assert.equal(isStopped(stopped, before), true);
    const alone = [...before, turn(3, "completed", "companion")];
    assert.equal(isStopped(stopped, alone), true);
    assert.equal(isStopped(stopped, [...alone, turn(4)]), false);
  });

  it("is not lifted by turning it off and on", () => {
    const off = setInitiative(stopped, { enabled: false, now: at(3) });
    const again = setInitiative(off, { enabled: true, now: at(4) });
    assert.equal(check(again, at(99)).reason, "operator_stop");
  });

  it("is found in the ledger too, also after a replay", () => {
    const cut = [turn(1), turn(2, "cancelled")];
    assert.equal(check(on, at(9), { exchanges: cut }).reason, "operator_stop");
    assert.equal(isStopped(on, [...cut, turn(3)]), false);
    assert.equal(isStopped(on, [...cut, turn(3), turn(4, "cancelled")]), true);
  });

  it("keeps the newest one", () => {
    assert.equal(stopInitiative(stopped, { now: at(1) }), stopped);
    assert.equal(stopInitiative(stopped, { now: at(5) }).stoppedAt, at(5));
  });
});

it("refuses settings it cannot keep", () => {
  for (const wrong of [
    { enabled: "yes" },
    { everyMinutes: 14 },
    { everyMinutes: 1e9 },
  ]) {
    assert.throws(() => setInitiative(on, { ...wrong, now: START }), {
      code: "invalid_input",
    });
  }
});

it("audit_c20_regression", () => {
  for (const metric of ["tokens", "costMicroUsd"]) {
    const budget = setLimits(createBudget(), { [metric]: 99 });
    assert.equal(check(on, START, { budget }).reason, "bound_missing");
    assert.equal(check(on, at(2), { budget }).metric, metric);
    assert.equal(check(on, at(2), { budget, maximum: { [metric]: 1 } }).allowed, true);
  }
});

it("audit_c20_control", () => {
  const budget = setLimits(createBudget(), { tokens: 0 });
  assert.equal(check(on, at(2), { budget, notice: true }).allowed, true);
  assert.equal(check(on, at(2), { budget: setLimits(budget, { tokens: null }) }).allowed, true);
});
