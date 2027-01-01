import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SEASONAL_EVENT_IDS } from "../../src/calendar/calendar.mjs";
import {
  DEFAULT_SEASONAL_PREFERENCES,
  readSeasonalPreferences,
  resolveSeasonalSelection,
} from "../../src/selection/selection.mjs";

const now = new Date(2026, 11, 30, 23, 59, 59);
const empty = { current: null, upcoming: null };

describe("seasonal selection", () => {
  it("defaults to off and ignores a saved manual choice while off", () => {
    assert.equal(DEFAULT_SEASONAL_PREFERENCES.mode, "off");
    assert.deepEqual(DEFAULT_SEASONAL_PREFERENCES.frequencyMinutes, [5, 10]);
    assert.deepEqual(resolveSeasonalSelection({}, now), empty);
    assert.deepEqual(
      resolveSeasonalSelection({ manualEvent: "sakura" }, now),
      empty,
    );
    assert.deepEqual(resolveSeasonalSelection({ mode: "manual" }, now), empty);
  });

  it("can pin every event and keeps an excluded choice without scheduling it", () => {
    for (const manualEvent of SEASONAL_EVENT_IDS) {
      const choice = { mode: "manual", manualEvent };
      const disabled = readSeasonalPreferences({
        ...choice,
        optedOut: [manualEvent],
      });
      assert.deepEqual(resolveSeasonalSelection(disabled, now), empty);
      assert.equal(disabled.manualEvent, manualEvent);
      assert.deepEqual(
        resolveSeasonalSelection({ ...disabled, optedOut: [] }, now),
        {
          current: { id: manualEvent, stage: "celebration" },
          upcoming: null,
        },
      );
    }
  });

  it("resolves automatic selection again after a transition or clock jump", () => {
    const settings = { mode: "automatic", manualEvent: "perseids" };
    const resolve = (date) => resolveSeasonalSelection(settings, date);
    const countdown = resolve(now).upcoming;
    assert.equal(resolve(now).current.stage, "afterglow");
    assert.equal(countdown.at, +now + 1000);
    assert.equal(
      resolve(new Date(countdown.at)).current.stage,
      "new-year-countdown",
    );
    assert.equal(
      resolve(new Date(2026, 11, 31, 12)).current.stage,
      "new-year-countdown",
    );
    assert.equal(
      resolve(new Date(countdown.at)).upcoming.at,
      +new Date(2027, 0, 1),
    );
    assert.equal(resolve(new Date(2027, 0, 1)).current.stage, "new-year");
    assert.equal(
      resolve(new Date(2027, 0, 8, 14)).current.id,
      "winter-wonderland",
    );
    assert.equal(resolve(new Date(2027, 1, 10, 14)).current.id, "valentines");
    assert.deepEqual(
      resolveSeasonalSelection(
        { ...settings, optedOut: ["christmas-and-new-year"] },
        now,
      ),
      {
        current: null,
        upcoming: {
          at: +new Date(2027, 0, 1),
          event: { id: "winter-wonderland", stage: "ambient" },
        },
      },
    );
  });

  it("round-trips independent options and removes duplicate exclusions in order", () => {
    const settings = {
      mode: "manual",
      manualEvent: "perseids",
      optedOut: ["halloween", "sakura"],
      atmosphere: false,
      surfaceDecoration: true,
      avatarDecoration: false,
      rareScenes: false,
      intensity: 0.7,
      frequencyMinutes: [6, 9],
      soundEnabled: true,
      volume: 0.2,
    };
    const saved = JSON.parse(JSON.stringify(settings));
    saved.optedOut.push("halloween");
    const preferences = readSeasonalPreferences(saved);
    saved.frequencyMinutes[0] = 1;
    assert.deepEqual(preferences, settings);
    assert.deepEqual(resolveSeasonalSelection(preferences, now), {
      current: { id: "perseids", stage: "celebration" },
      upcoming: null,
    });
  });

  it("rejects invalid preferences even when disabled", () => {
    for (const value of [
      null,
      [],
      { mode: "auto" },
      { manualEvent: "missing" },
      { optedOut: ["missing"] },
      { optedOut: "sakura" },
      { atmosphere: 0 },
      { soundEnabled: null },
      { volume: 1.1 },
      { intensity: -0.1 },
      { volume: NaN },
      { frequencyMinutes: [10, 5] },
      { frequencyMinutes: [0, 1] },
      { frequencyMinutes: [1, 121] },
      { frequencyMinutes: [5.5, 6] },
      { frequencyMinutes: [5] },
    ]) {
      assert.throws(() => resolveSeasonalSelection(value, now));
    }
  });
});
