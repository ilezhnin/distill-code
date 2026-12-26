import assert from "node:assert/strict";
import { it } from "node:test";
import { bondStatus, localDay, readBond, setBond } from "./bond.mjs";

process.env.TZ = "America/Los_Angeles";
const date = (month, day) => new Date(2026, month - 1, day, 12).getTime();
const exchange = (startedAt) => ({
  startedAt,
  outcome: "completed",
  messages: [
    { author: "operator", text: "Hi" },
    { author: "companion", text: "Hello" },
  ],
});

it("uses calendar days across both clock changes and counts only real exchanges", () => {
  for (const [month, day, hours] of [
    [3, 8, 23],
    [11, 1, 25],
  ]) {
    const first = date(month, day - 1);
    const second = date(month, day);
    assert.equal(second - first, hours * 3600000);
    assert.equal(localDay(second) - localDay(first), 1);
    const bond = setBond(
      null,
      {
        enabled: true,
        score: 80,
        rules: { dailyXp: 25, graceDays: 1, decayPerDay: 5 },
      },
      first,
    );
    const later = date(month, day + 1);
    const events = [
      exchange(first - 1),
      exchange(first),
      exchange(first + 1),
      exchange(second),
      { ...exchange(later), outcome: "cancelled" },
      { ...exchange(later), messages: exchange(later).messages.slice(1) },
      {
        ...exchange(later),
        messages: [
          { author: "operator", text: " " },
          ...exchange(later).messages.slice(1),
        ],
      },
      exchange(date(month, day + 10)),
    ];
    const at = (d, state = bond) =>
      bondStatus(state, events, new Set(), date(month, day + d));
    assert.equal(at(1).streak, 2);
    assert.equal(at(1).activeDays, 2);
    assert.equal(at(1).xp, 50);
    assert.equal(at(1).level, 2);
    assert.equal(at(1).score, 80);
    assert.equal(at(2).streak, 0);
    assert.equal(at(3).score, 70);
    assert.equal(
      at(3, setBond(bond, { decayEnabled: false }, later)).score,
      80,
    );
    assert.equal(
      at(3, setBond(bond, { stage: "Familiar" }, date(month, day + 3))).score,
      30,
    );
  }
});

it("recomputes evidence, bounds score, and keeps XP and score anchors independent", () => {
  const since = date(2, 2);
  const now = date(2, 4);
  const bond = readBond({
    ...setBond(null, { score: 90 }, since),
    evaluations: [
      { run: "r", batch: 1, at: since, delta: 25, memories: ["one", "two"] },
    ],
  });
  const status = (value, evidence = ["one", "two"]) =>
    bondStatus(value, [exchange(since)], new Set(evidence), now);
  assert.equal(status(bond).score, 100);
  assert.equal(status(bond, ["one"]).score, 90);
  assert.equal(status(setBond(bond, { level: 3 }, now)).xp, 200);
  assert.equal(status(setBond(bond, { level: 3 }, now)).score, 100);
  const manual = setBond(bond, { score: 0 }, now);
  assert.equal(status(manual).score, 0);
  assert.equal(status(manual).xp, 10);
  assert.deepEqual(manual.evaluations, []);
  assert.equal(
    status(readBond({ ...manual, evaluations: bond.evaluations })).score,
    0,
  );
  assert.equal(
    status(
      readBond({
        ...manual,
        evaluations: [{ ...bond.evaluations[0], at: now, delta: -1 }],
      }),
    ).score,
    0,
  );
});

it("refuses ambiguous, out of order, malformed and secret rules", () => {
  const a = { min: 0, name: "First" };
  const b = { min: 20, name: "Second" };
  const m = { level: 1, xp: 0, label: "First" };
  const set = (rules) => setBond(null, { rules }, 100);
  for (const rules of [
    { stages: [] },
    { stages: [b] },
    { stages: [a, a] },
    { stages: [a, { ...b, min: 101 }] },
    { stages: [a, { ...b, name: "FIRST" }] },
    { stages: [a, { ...b, name: "x".repeat(41) }] },
    { stages: [{ ...a, guidance: ".".repeat(513) }] },
    { stages: [{ ...a, rubric: ".".repeat(1501) }] },
    { milestones: [m, { ...m, level: 2 }] },
    { milestones: [m, { ...m, xp: 5 }] },
    { dailyXp: 1001 },
    { graceDays: -1 },
    { decayPerDay: 26 },
    { baseXp: 1 },
  ])
    assert.throws(() => set(rules), { code: "invalid_input" });
  const secret = "password: hunter2-synthetic";
  for (const key of ["name", "guidance", "rubric"])
    assert.throws(() => set({ stages: [{ ...a, [key]: secret }] }), {
      code: "secret",
    });
  assert.throws(() => set({ milestones: [{ ...m, label: secret }] }), {
    code: "secret",
  });
  assert.throws(() => setBond(null, { xp: -1 }, 100), {
    code: "invalid_input",
  });
  assert.throws(() => setBond(null, { score: 101 }, 100), {
    code: "invalid_input",
  });
  const bond = set({ dailyXp: 1000, graceDays: 365, decayPerDay: 25 });
  assert.ok(
    bond.autoProgress && bond.decayEnabled && Object.isFrozen(bond.stages),
  );
});
