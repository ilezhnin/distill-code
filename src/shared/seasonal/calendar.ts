const MONTHLY_EVENTS = [
  "winter-wonderland",
  "valentines",
  "saint-patrick",
  "sakura",
  "spring-festival",
  "summer-solstice",
  "tanabata",
  "perseids",
  "harvest",
  "halloween",
  "flock-lantern-festival",
  "christmas-and-new-year",
] as const;

const HOLIDAYS = [
  "lunar-new-year",
  "easter",
  "april-fools",
  "cosmonautics-day",
  "earth-day",
  "programmers-day",
  "talk-like-a-pirate-day",
  "flock-anniversary",
  "friday-the-13th",
] as const;

export const SEASONAL_EVENT_IDS = [...MONTHLY_EVENTS, ...HOLIDAYS] as const;

export type SeasonalEventId = (typeof SEASONAL_EVENT_IDS)[number];
export type SeasonalStage =
  | "ambient"
  | "buildup"
  | "celebration"
  | "new-year-countdown"
  | "new-year"
  | "afterglow";

export interface SeasonalEvent {
  readonly id: SeasonalEventId;
  readonly stage: SeasonalStage;
}

export interface SeasonalCalendar {
  readonly current: SeasonalEvent | null;
  readonly upcoming: {
    /** Epoch milliseconds of the next local calendar boundary that changes the selection. */
    readonly at: number;
    readonly event: SeasonalEvent | null;
  } | null;
}

interface EventWindow extends SeasonalEvent {
  readonly start: number;
  readonly end: number;
  readonly priority: number;
}

function localDate(year: number, month: number, day: number, hour = 0): Date {
  // setFullYear also handles years 0–99 literally.
  const date = new Date(0);
  date.setFullYear(year, month, day);
  date.setHours(hour, 0, 0, 0);
  return date;
}

/** Western Gregorian Easter, using Oudin’s integer computus.
 * https://aa.usno.navy.mil/faq/easter
 */
function easterDate(year: number): Date {
  const century = Math.trunc(year / 100);
  const goldenNumberIndex = year % 19;
  const centuryCorrection = Math.trunc((century - 17) / 25);
  const leapCenturies = Math.trunc(century / 4);
  const moon =
    (century -
      leapCenturies -
      Math.trunc((century - centuryCorrection) / 3) +
      19 * goldenNumberIndex +
      15) %
    30;
  const correction = Math.trunc(moon / 28);
  const epact =
    moon -
    correction *
      (1 -
        correction *
          Math.trunc(29 / (moon + 1)) *
          Math.trunc((21 - goldenNumberIndex) / 11));
  const weekday =
    (year + Math.trunc(year / 4) + epact + 2 - century + leapCenturies) % 7;
  const offset = epact - weekday;
  const month = 3 + Math.trunc((offset + 40) / 44);
  return localDate(year, month - 1, offset + 28 - 31 * Math.trunc(month / 4));
}

// Civil day of year for the first day of the first lunar month, 1901–2100.
// Source: Hong Kong Observatory, Government of the Hong Kong SAR, via DATA.GOV.HK.
// https://www.hko.gov.hk/en/gts/time/conversion1_text.htm
const LUNAR_NEW_YEAR_DAYS: readonly number[] = [
  50,
  39,
  29,
  47,
  35,
  25,
  44,
  33,
  22,
  41, // 1901–1910
  30,
  49,
  37,
  26,
  45,
  34,
  23,
  42,
  32,
  51, // 1911–1920
  39,
  28,
  47,
  36,
  24,
  44,
  33,
  23,
  41,
  30, // 1921–1930
  48,
  37,
  26,
  45,
  35,
  24,
  42,
  31,
  50,
  39, // 1931–1940
  27,
  46,
  36,
  25,
  44,
  33,
  22,
  41,
  29,
  48, // 1941–1950
  37,
  27,
  45,
  34,
  24,
  43,
  31,
  49,
  39,
  28, // 1951–1960
  46,
  36,
  25,
  44,
  33,
  21,
  40,
  30,
  48,
  37, // 1961–1970
  27,
  46,
  34,
  23,
  42,
  31,
  49,
  38,
  28,
  47, // 1971–1980
  36,
  25,
  44,
  33,
  51,
  40,
  29,
  48,
  37,
  27, // 1981–1990
  46,
  35,
  23,
  41,
  31,
  50,
  38,
  28,
  47,
  36, // 1991–2000
  24,
  43,
  32,
  22,
  40,
  29,
  49,
  38,
  26,
  45, // 2001–2010
  34,
  23,
  41,
  31,
  50,
  39,
  28,
  47,
  36,
  25, // 2011–2020
  43,
  32,
  22,
  41,
  29,
  48,
  37,
  26,
  44,
  34, // 2021–2030
  23,
  42,
  31,
  50,
  39,
  28,
  46,
  35,
  24,
  43, // 2031–2040
  32,
  22,
  41,
  30,
  48,
  37,
  26,
  45,
  33,
  23, // 2041–2050
  42,
  32,
  50,
  39,
  28,
  46,
  35,
  24,
  43,
  33, // 2051–2060
  21,
  40,
  29,
  48,
  36,
  26,
  45,
  34,
  23,
  42, // 2061–2070
  31,
  50,
  38,
  27,
  46,
  36,
  24,
  43,
  33,
  22, // 2071–2080
  40,
  29,
  48,
  37,
  26,
  45,
  34,
  24,
  41,
  30, // 2081–2090
  49,
  38,
  27,
  46,
  36,
  25,
  43,
  32,
  21,
  40, // 2091–2100
];

function lunarNewYearDate(year: number): Date | undefined {
  const dayOfYear = LUNAR_NEW_YEAR_DAYS[year - 1901];
  return dayOfYear === undefined ? undefined : localDate(year, 0, dayOfYear);
}

function calendarWindows(year: number): EventWindow[] {
  const windows: EventWindow[] = [];
  const add = (
    id: SeasonalEventId,
    stage: SeasonalStage,
    start: Date,
    end: Date,
    priority: number,
  ) => windows.push({ id, stage, start: +start, end: +end, priority });

  // Monthly themes are the baseline. December owns its stage transitions,
  // including the New Year carryover ahead of January’s baseline.
  MONTHLY_EVENTS.forEach((id, month) => {
    if (month !== 11) {
      add(
        id,
        "ambient",
        localDate(year, month, 1),
        localDate(year, month + 1, 1),
        0,
      );
    }
  });
  const winterStages = [
    [localDate(year, 0, 1), "new-year"],
    [localDate(year, 0, 2), "afterglow"],
    [localDate(year, 0, 8), null],
    [localDate(year, 11, 1), "ambient"],
    [localDate(year, 11, 15), "buildup"],
    [localDate(year, 11, 24), "celebration"],
    [localDate(year, 11, 27), "afterglow"],
    [localDate(year, 11, 31), "buildup"],
    [localDate(year, 11, 31, 23), "new-year-countdown"],
    [localDate(year + 1, 0, 1), null],
  ] as const;
  winterStages.forEach(([start, stage], index) => {
    const end = winterStages[index + 1]?.[0];
    if (stage && end) {
      add("christmas-and-new-year", stage, start, end, 1);
    }
  });

  const holiday = (id: SeasonalEventId, date: Date, priority = 3) => {
    const end = localDate(year, date.getMonth(), date.getDate() + 1);
    add(id, "celebration", date, end, priority);
  };

  const lunarNewYear = lunarNewYearDate(year);
  if (lunarNewYear) holiday("lunar-new-year", lunarNewYear, 5);
  if (year >= 1583) holiday("easter", easterDate(year), 4);
  holiday("april-fools", localDate(year, 3, 1));
  holiday("cosmonautics-day", localDate(year, 3, 12));
  holiday("earth-day", localDate(year, 3, 22));
  // Day 256, including leap years: https://www.prlib.ru/item/352186
  holiday("programmers-day", localDate(year, 0, 256));
  holiday("talk-like-a-pirate-day", localDate(year, 8, 19));
  holiday("flock-anniversary", localDate(year, 9, 21));
  MONTHLY_EVENTS.forEach((_, month) => {
    const thirteenth = localDate(year, month, 13);
    if (thirteenth.getDay() === 5) holiday("friday-the-13th", thirteenth, 2);
  });
  return windows;
}

function eventAt(
  windows: readonly EventWindow[],
  at: number,
): SeasonalEvent | null {
  const event = windows.find(({ start, end }) => start <= at && at < end);
  return event ? { id: event.id, stage: event.stage } : null;
}

/** Resolves automatic selection. Opt-outs remove both occurrences and boundaries. */
export function resolveSeasonalCalendar(
  now: Date,
  optedOut: readonly SeasonalEventId[] = [],
): SeasonalCalendar {
  if (!Number.isFinite(+now))
    throw new RangeError("Invalid seasonal calendar date");
  const year = now.getFullYear();
  const windows = [...calendarWindows(year), ...calendarWindows(year + 1)]
    .filter(({ id }) => !optedOut.includes(id))
    // Stable sort retains declaration order for equal priorities.
    .sort((a, b) => b.priority - a.priority);
  const current = eventAt(windows, +now);
  const boundaries = [
    ...new Set(windows.flatMap(({ start, end }) => [start, end])),
  ]
    .filter((at) => at > +now && at < +localDate(year + 2, 0, 1))
    .sort((a, b) => a - b);
  for (const at of boundaries) {
    const event = eventAt(windows, at);
    if (event?.id !== current?.id || event?.stage !== current?.stage) {
      return { current, upcoming: { at, event } };
    }
  }
  return { current, upcoming: null };
}
