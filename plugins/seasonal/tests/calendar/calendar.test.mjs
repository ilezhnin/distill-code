// Run from plugins/seasonal with node --test tests/calendar/*.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  resolveSeasonalCalendar,
  SEASONAL_EVENT_IDS,
} from "../../src/calendar/calendar.mjs";

const local = (year, month, day, hour = 0) =>
  new Date(year, month - 1, day, hour);
const only = (enabled) => SEASONAL_EVENT_IDS.filter((id) => id !== enabled);
const empty = { current: null, upcoming: null };

describe("local seasonal calendar", () => {
  it("audit_seasonal_11_control", () => {
    assert.equal(
      resolveSeasonalCalendar(new Date(8640000000000000)).upcoming,
      null,
    );
    assert.throws(
      () => resolveSeasonalCalendar(new Date(8640000000000001)),
      RangeError,
    );
    const now = local(2026, 3, 7);
    assert.equal(resolveSeasonalCalendar(now).upcoming.at, +local(2026, 3, 13));
  });

  for (const [month, id] of SEASONAL_EVENT_IDS.slice(0, 12).entries()) {
    it(`selects ${id} as the baseline for month ${month + 1}`, () => {
      assert.deepEqual(
        resolveSeasonalCalendar(local(2026, month + 1, 10)).current,
        {
          id,
          stage: "ambient",
        },
      );
    });
  }

  for (const [date, id] of [
    [local(1901, 2, 19), "lunar-new-year"],
    [local(2025, 1, 29), "lunar-new-year"],
    [local(2026, 2, 17), "lunar-new-year"],
    [local(2027, 2, 6), "lunar-new-year"],
    [local(2034, 2, 19), "lunar-new-year"],
    [local(2100, 2, 9), "lunar-new-year"],
    [local(2010, 4, 4), "easter"],
    [local(2024, 3, 31), "easter"],
    [local(2025, 4, 20), "easter"],
    [local(2026, 4, 1), "april-fools"],
    [local(2026, 4, 12), "cosmonautics-day"],
    [local(2026, 4, 22), "earth-day"],
    [local(2024, 9, 12), "programmers-day"],
    [local(2026, 9, 13), "programmers-day"],
    [local(2100, 9, 13), "programmers-day"],
    [local(2026, 9, 19), "talk-like-a-pirate-day"],
    [local(2026, 10, 21), "flock-anniversary"],
    [local(2026, 11, 13), "friday-the-13th"],
  ]) {
    it(`selects ${id} on ${date.toDateString()}`, () => {
      assert.deepEqual(resolveSeasonalCalendar(date).current, {
        id,
        stage: "celebration",
      });
    });
  }

  it("reveals the next eligible event when observances overlap", () => {
    for (const [date, first, second, baseline] of [
      [local(2018, 4, 1), "easter", "april-fools", "sakura"],
      [local(2019, 9, 13), "programmers-day", "friday-the-13th", "harvest"],
    ]) {
      assert.equal(resolveSeasonalCalendar(date).current.id, first);
      assert.equal(resolveSeasonalCalendar(date, [first]).current.id, second);
      const result = resolveSeasonalCalendar(date, [first, second]);
      assert.equal(result.current.id, baseline);
      assert.ok(
        result.upcoming.at >
          +local(date.getFullYear(), date.getMonth() + 1, date.getDate() + 1),
      );
    }
  });

  for (const [from, stage, end, nextStage] of [
    [local(2026, 12, 1), "ambient", local(2026, 12, 15), "buildup"],
    [local(2026, 12, 15), "buildup", local(2026, 12, 24), "celebration"],
    [local(2026, 12, 24), "celebration", local(2026, 12, 27), "afterglow"],
    [local(2026, 12, 27), "afterglow", local(2026, 12, 31), "buildup"],
    [
      local(2026, 12, 31),
      "buildup",
      local(2026, 12, 31, 23),
      "new-year-countdown",
    ],
    [
      local(2026, 12, 31, 23),
      "new-year-countdown",
      local(2027, 1, 1),
      "new-year",
    ],
    [local(2027, 1, 1), "new-year", local(2027, 1, 2), "afterglow"],
    [local(2027, 1, 2), "afterglow", local(2027, 1, 8), "ambient"],
  ]) {
    it(`ends winter stage ${stage} at ${end.toString()}`, () => {
      const id =
        nextStage === "ambient"
          ? "winter-wonderland"
          : "christmas-and-new-year";
      const current = { id: "christmas-and-new-year", stage };
      const event = { id, stage: nextStage };
      const expected = { current, upcoming: { at: +end, event } };
      assert.deepEqual(resolveSeasonalCalendar(from), expected);
      assert.deepEqual(resolveSeasonalCalendar(new Date(+end - 1)), expected);
      assert.deepEqual(resolveSeasonalCalendar(end).current, event);
    });
  }

  it("uses local midnights across both Pacific clock changes", () => {
    const previous = process.env.TZ;
    try {
      process.env.TZ = "America/Los_Angeles";
      for (const [start, friday, hours] of [
        [local(2026, 3, 8), local(2026, 3, 13), 5 * 24 - 1],
        [local(2026, 11, 1), local(2026, 11, 13), 12 * 24 + 1],
      ]) {
        const optedOut = only("friday-the-13th");
        const { upcoming } = resolveSeasonalCalendar(start, optedOut);
        assert.equal(upcoming.at, +friday);
        assert.equal(upcoming.at - start, hours * 3_600_000);
        assert.deepEqual(resolveSeasonalCalendar(friday, optedOut).upcoming, {
          at: +new Date(2026, friday.getMonth(), 14),
          event: null,
        });
      }
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it("skips disabled events and boundaries, including winter carryover", () => {
    assert.equal(
      resolveSeasonalCalendar(local(2027, 1, 1), ["christmas-and-new-year"])
        .current.id,
      "winter-wonderland",
    );
    assert.equal(
      resolveSeasonalCalendar(local(2024, 2, 29)).current.id,
      "valentines",
    );
    assert.equal(
      resolveSeasonalCalendar(local(2024, 9, 13)).current.id,
      "friday-the-13th",
    );
    assert.equal(
      resolveSeasonalCalendar(local(2026, 11, 12)).current.id,
      "flock-lantern-festival",
    );
    assert.deepEqual(
      resolveSeasonalCalendar(local(2026, 12, 1), SEASONAL_EVENT_IDS),
      empty,
    );
  });

  it("looks into the next year without extrapolating the lunar table", () => {
    const exclusions = only("lunar-new-year");
    assert.deepEqual(resolveSeasonalCalendar(local(1900, 1, 1), exclusions), {
      current: null,
      upcoming: {
        at: +local(1901, 2, 19),
        event: { id: "lunar-new-year", stage: "celebration" },
      },
    });
    assert.deepEqual(
      resolveSeasonalCalendar(local(2101, 1, 1), exclusions),
      empty,
    );
  });

  it("rejects invalid dates", () => {
    assert.throws(() => resolveSeasonalCalendar(new Date(NaN)), RangeError);
  });
});
