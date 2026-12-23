import { describe, expect, it } from "vitest";
import { resolveSeasonalCalendar, SEASONAL_EVENT_IDS } from "./calendar";

const local = (year: number, month: number, day: number, hour = 0) =>
  new Date(year, month - 1, day, hour);

describe("seasonal calendar", () => {
  it.each(
    SEASONAL_EVENT_IDS.slice(0, 12).map(
      (id, month) => [month + 1, id] as const,
    ),
  )("uses the monthly baseline in month %s", (month, id) => {
    expect(resolveSeasonalCalendar(local(2026, month, 10)).current).toEqual({
      id,
      stage: "ambient",
    });
  });

  it.each([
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
  ] as const)("selects the observance on %s", (date, id) => {
    expect(resolveSeasonalCalendar(date).current).toEqual({
      id,
      stage: "celebration",
    });
  });

  it("resolves collisions and reveals the next eligible event on opt-out", () => {
    const aprilFoolsEaster = local(2018, 4, 1);
    expect(resolveSeasonalCalendar(aprilFoolsEaster).current?.id).toBe(
      "easter",
    );
    expect(
      resolveSeasonalCalendar(aprilFoolsEaster, ["easter"]).current?.id,
    ).toBe("april-fools");
    expect(
      resolveSeasonalCalendar(aprilFoolsEaster, ["easter", "april-fools"])
        .current?.id,
    ).toBe("sakura");

    const fridayProgrammersDay = local(2019, 9, 13);
    expect(resolveSeasonalCalendar(fridayProgrammersDay).current?.id).toBe(
      "programmers-day",
    );
    expect(
      resolveSeasonalCalendar(fridayProgrammersDay, ["programmers-day"]).current
        ?.id,
    ).toBe("friday-the-13th");
  });

  it.each([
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
  ] as const)("changes winter stage at local boundaries from %s", (from, stage, end, nextStage) => {
    const nextId =
      nextStage === "ambient" ? "winter-wonderland" : "christmas-and-new-year";
    expect(resolveSeasonalCalendar(from)).toEqual({
      current: { id: "christmas-and-new-year", stage },
      upcoming: { at: +end, event: { id: nextId, stage: nextStage } },
    });
    expect(resolveSeasonalCalendar(new Date(+end - 1)).current?.stage).toBe(
      stage,
    );
    expect(resolveSeasonalCalendar(end).current?.stage).toBe(nextStage);
  });

  it("uses the actual local midnights around the spring clock change", () => {
    const end = local(2026, 3, 14);
    // If only one event is enabled, intervening calendar boundaries cannot
    // affect the next change. March 13, 2026 is a Friday.
    const optedOut = SEASONAL_EVENT_IDS.filter(
      (id) => id !== "friday-the-13th",
    );
    expect(
      resolveSeasonalCalendar(local(2026, 3, 8), optedOut).upcoming?.at,
    ).toBe(+local(2026, 3, 13));
    expect(
      resolveSeasonalCalendar(local(2026, 3, 13), optedOut).upcoming,
    ).toEqual({ at: +end, event: null });
  });

  it("skips disabled boundaries and does not invent unavailable events", () => {
    expect(
      resolveSeasonalCalendar(local(2027, 1, 1), ["christmas-and-new-year"])
        .current?.id,
    ).toBe("winter-wonderland");
    expect(resolveSeasonalCalendar(local(2024, 2, 29)).current?.id).toBe(
      "valentines",
    );
    expect(resolveSeasonalCalendar(local(2024, 9, 13)).current?.id).toBe(
      "friday-the-13th",
    );
    expect(resolveSeasonalCalendar(local(2026, 11, 12)).current?.id).toBe(
      "flock-lantern-festival",
    );
    expect(
      resolveSeasonalCalendar(local(2026, 12, 1), SEASONAL_EVENT_IDS),
    ).toEqual({ current: null, upcoming: null });
    const onlyLunarNewYear = SEASONAL_EVENT_IDS.filter(
      (id) => id !== "lunar-new-year",
    );
    expect(
      resolveSeasonalCalendar(local(2101, 1, 1), onlyLunarNewYear),
    ).toEqual({ current: null, upcoming: null });
    expect(() => resolveSeasonalCalendar(new Date(NaN))).toThrow(RangeError);
  });
});
