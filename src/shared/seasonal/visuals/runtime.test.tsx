import { act, cleanup, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  resolveSeasonalCalendar,
  SEASONAL_EVENT_IDS,
  type SeasonalEventId,
  updateSeasonalPreferences,
  useSeasonalThemes,
} from "..";
import { bloom } from "./events/bloom";
import { light } from "./events/light";
import { nature } from "./events/nature";
import { play } from "./events/play";
import { sky } from "./events/sky";
import { studio } from "./events/studio";
import { halloween } from "./halloween";
import {
  SeasonalAtmosphere,
  SeasonalOrnament,
  SeasonalToastOrnament,
  SeasonalVisualRuntime,
} from "./runtime";
import { sakura } from "./sakura";
import type { SeasonalVisualTheme } from "./theme";
import { christmasAndNewYear, winterWonderland } from "./winter";

vi.mock("./halloween", { spy: true });
vi.mock("./sakura", { spy: true });
vi.mock("./winter", { spy: true });
vi.mock("./events/bloom", { spy: true });
vi.mock("./events/light", { spy: true });
vi.mock("./events/nature", { spy: true });
vi.mock("./events/play", { spy: true });
vi.mock("./events/sky", { spy: true });
vi.mock("./events/studio", { spy: true });

/** The artwork each calendar event must resolve to, named by its scenes. */
const artwork: Readonly<
  Record<SeasonalEventId, readonly [SeasonalVisualTheme, ...string[]]>
> = {
  "winter-wonderland": [winterWonderland, "bullfinch"],
  valentines: [
    bloom.valentines,
    "valentines-love-letter",
    "valentines-snail-meeting",
  ],
  "saint-patrick": [
    bloom["saint-patrick"],
    "saint-patrick-fourth-leaf",
    "saint-patrick-empty-shoes",
  ],
  sakura: [sakura, "sakura-blossoms", "sakura-gust"],
  "spring-festival": [
    bloom["spring-festival"],
    "spring-festival-maypole-bees",
    "spring-festival-dandelion-flight",
  ],
  "summer-solstice": [
    sky["summer-solstice"],
    "solstice-sun-gate",
    "solstice-bee-visit",
  ],
  tanabata: [sky.tanabata, "tanabata-wish-on-wind", "tanabata-magpie-bridge"],
  perseids: [sky.perseids, "perseids-goose", "perseids-observatory"],
  harvest: [light.harvest, "harvest-mouse", "harvest-scarecrow"],
  halloween: [halloween, "blinking-eyes", "pumpkin-vigil"],
  "flock-lantern-festival": [
    light["flock-lantern-festival"],
    "lantern-kindling",
    "lantern-relay",
  ],
  "christmas-and-new-year": [christmasAndNewYear, "bullfinch"],
  "lunar-new-year": [light["lunar-new-year"], "lunar-dragon", "lunar-plum"],
  easter: [nature.easter, "hare-hides-egg", "chick-hatches"],
  "april-fools": [play["april-fools"], "spring-can", "stowaway-paper-fish"],
  "cosmonautics-day": [
    nature["cosmonautics-day"],
    "liftoff",
    "capsule-returns",
  ],
  "earth-day": [nature["earth-day"], "maple-key-grows", "hatchling-meets-tide"],
  "programmers-day": [
    studio["programmers-day"],
    "carry-the-one",
    "duck-untangles",
  ],
  "talk-like-a-pirate-day": [
    play["talk-like-a-pirate-day"],
    "kraken-courtesy",
    "buried-treasure",
  ],
  "flock-anniversary": [
    studio["flock-anniversary"],
    "room-on-the-wire",
    "candle-courier",
  ],
  "friday-the-13th": [
    play["friday-the-13th"],
    "cat-under-ladder",
    "mending-mirror",
  ],
};

function expectOnlyTheme(id: SeasonalEventId) {
  const resolved = SEASONAL_EVENT_IDS.filter(
    (event) => vi.mocked(artwork[event][0]).mock.calls.length > 0,
  );
  expect(resolved).toEqual([id]);
}

const observers: TestIntersectionObserver[] = [];

class TestIntersectionObserver {
  readonly observed = new Set<Element>();

  constructor(private callback: IntersectionObserverCallback) {
    observers.push(this);
  }

  observe(node: HTMLElement) {
    node.checkVisibility = () => true;
    this.observed.add(node);
    const rect = new DOMRectReadOnly(0, 0, 100, 7);
    this.callback(
      [
        {
          target: node,
          isIntersecting: true,
          intersectionRatio: 1,
          boundingClientRect: rect,
          intersectionRect: rect,
          rootBounds: rect,
          time: performance.now(),
        },
      ],
      this as unknown as IntersectionObserver,
    );
  }

  unobserve(node: Element) {
    this.observed.delete(node);
  }

  readonly disconnect = vi.fn(() => {
    this.observed.clear();
  });
}

function observedCount() {
  return observers.reduce(
    (count, observer) => count + observer.observed.size,
    0,
  );
}

let hidden: boolean;
let reduced: boolean;

beforeEach(() => {
  // jsdom queues a zero-delay cross-window storage event after each write.
  // Keep those tasks out of the clock used to assert seasonal timer ownership.
  const preferences = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => preferences.get(key) ?? null,
    setItem: (key: string, value: string) => {
      preferences.set(key, value);
    },
  });
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "performance"],
  });
  vi.clearAllMocks();
  hidden = false;
  reduced = false;
  observers.length = 0;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(Math, "random").mockReturnValue(0.5);
  vi.stubGlobal("matchMedia", () => ({
    matches: reduced,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function enableWinter() {
  updateSeasonalPreferences({
    mode: "manual",
    manualEvent: "winter-wonderland",
    frequencyMinutes: [1, 2],
  });
}

function CalendarStatus() {
  return <output>{useSeasonalThemes().current?.id}</output>;
}

function Surfaces({ draft = "" }: { draft?: string }) {
  return (
    <>
      <SeasonalVisualRuntime>
        <div>
          <SeasonalAtmosphere chat />
          <SeasonalOrnament slot="ledge" />
          <SeasonalOrnament slot="avatar" />
          <SeasonalOrnament slot="composer" />
          <textarea aria-label="Draft" defaultValue={draft} />
        </div>
        <div>
          <SeasonalOrnament slot="composer" />
        </div>
      </SeasonalVisualRuntime>
      <SeasonalToastOrnament />
    </>
  );
}

it("registers every calendar event in exactly one artwork map", () => {
  const registered = [
    "winter-wonderland",
    "christmas-and-new-year",
    "halloween",
    "sakura",
    ...[bloom, sky, light, nature, play, studio].flatMap((map) =>
      Object.keys(map),
    ),
  ];
  expect(registered.sort()).toEqual([...SEASONAL_EVENT_IDS].sort());
});

it.each(
  SEASONAL_EVENT_IDS,
)("renders %s on manual selection and plays its scene", (id) => {
  updateSeasonalPreferences({
    mode: "manual",
    manualEvent: id,
    frequencyMinutes: [1, 1],
  });
  const { container } = render(<Surfaces />);
  const has = (name: string) => Boolean(container.querySelector(name));
  const playing = () =>
    container.querySelectorAll(".seasonal-scene-anchor:not(:empty)").length;
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  const [theme, ...sceneIds] = artwork[id];
  expectOnlyTheme(id);
  expect(theme).toHaveBeenLastCalledWith("celebration");
  const scenes = theme("celebration").scenes ?? [];
  expect(scenes.map((scene) => scene.id)).toEqual(sceneIds);

  expect(has(".seasonal-atmosphere > *")).toBe(true);
  for (const slot of ["composer", "ledge", "avatar"]) {
    expect(
      has(`[data-seasonal-slot="${slot}"] > .seasonal-surface-art > *`),
    ).toBe(true);
  }
  expect(has('[data-seasonal-slot="toast"] > *')).toBe(true);

  // Math.random is fixed at 0.5, which picks the middle of the scene pool.
  const scene = scenes[Math.floor(scenes.length / 2)];
  expect(vi.getTimerCount()).toBe(1);
  advance(59_999);
  expect(playing()).toBe(0);
  advance(1);
  expect(playing()).toBe(1);
  advance(scene.durationMs - 1);
  expect(playing()).toBe(1);
  advance(1);
  expect(playing()).toBe(0);
  expect(vi.getTimerCount()).toBe(1);

  act(() => updateSeasonalPreferences({ intensity: 0 }));
  expect(has("[class^=seasonal-]")).toBe(false);
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(SEASONAL_EVENT_IDS)("renders %s when the calendar selects it", (id) => {
  const noon = Array.from(
    { length: 365 },
    (_, day) => new Date(2026, 0, day + 1, 12),
  ).find((date) => resolveSeasonalCalendar(date).current?.id === id);
  if (!noon) throw new Error(`The 2026 calendar never selects ${id}`);

  vi.setSystemTime(noon);
  updateSeasonalPreferences({ mode: "automatic" });
  const { container } = render(<Surfaces />);
  expectOnlyTheme(id);
  expect(artwork[id][0]).toHaveBeenLastCalledWith(
    resolveSeasonalCalendar(noon).current?.stage,
  );
  expect(container.querySelector(".seasonal-atmosphere > *")).toBeTruthy();
});

it("applies independent decoration switches and removes every visual on Off", () => {
  enableWinter();
  const { container, getByRole } = render(<Surfaces />);
  const composer = getByRole("textbox");
  const has = (name: string) => Boolean(container.querySelector(name));
  expect(has(".seasonal-atmosphere")).toBe(true);
  expect(has('[data-seasonal-slot="avatar"]')).toBe(true);
  expect(has('[data-seasonal-slot="toast"]')).toBe(true);

  act(() =>
    updateSeasonalPreferences({
      atmosphere: false,
      avatarDecoration: false,
      surfaceDecoration: false,
    }),
  );
  expect(has(".seasonal-atmosphere")).toBe(false);
  expect(has('[data-seasonal-slot="avatar"]')).toBe(false);
  expect(has('[data-seasonal-slot="toast"]')).toBe(false);
  expect(has(".seasonal-scene-anchor")).toBe(true);
  expect(vi.getTimerCount()).toBe(1);

  act(() => updateSeasonalPreferences({ mode: "off" }));
  expect(has("[class^=seasonal-]")).toBe(false);
  expect(observedCount()).toBe(0);
  expect(observers).toHaveLength(1);
  expect(observers[0].disconnect).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  expect(getByRole("textbox")).toBe(composer);
});

it("uses one visible-time interval across split composers and streaming rerenders", () => {
  enableWinter();
  const { container, rerender } = render(<Surfaces />);
  const scenes = () => container.querySelectorAll(".winter-bullfinch").length;
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  expect(observedCount()).toBe(2);
  expect(vi.getTimerCount()).toBe(1);

  advance(40_000);
  rerender(<Surfaces draft="Streaming update" />);
  hidden = true;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(vi.getTimerCount()).toBe(0);
  advance(300_000);
  expect(scenes()).toBe(0);
  expect(observedCount()).toBe(0);
  hidden = false;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  advance(49_999);
  expect(scenes()).toBe(0);
  advance(1);
  expect(scenes()).toBe(1);
  advance(4_400);
  expect(scenes()).toBe(0);
  advance(89_999);
  expect(scenes()).toBe(0);
  advance(1);
  expect(scenes()).toBe(1);

  expect(vi.getTimerCount()).toBe(1);
  act(() => updateSeasonalPreferences({ optedOut: ["winter-wonderland"] }));
  expect(scenes()).toBe(0);
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("holds static art and releases scene callbacks with reduced motion", () => {
  reduced = true;
  enableWinter();
  const { container } = render(<Surfaces />);
  act(() => vi.advanceTimersByTime(300_000));
  expect(container.querySelector(".winter-cap")).toBeTruthy();
  expect(container.querySelector(".winter-bullfinch")).toBeNull();
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps only the automatic calendar after excluding an active scene in Strict Mode", () => {
  vi.setSystemTime(new Date(2026, 0, 31, 23, 58, 28));
  updateSeasonalPreferences({ mode: "automatic", frequencyMinutes: [1, 2] });
  const { container, getByRole, unmount } = render(
    <StrictMode>
      <CalendarStatus />
      <Surfaces />
    </StrictMode>,
  );
  expect(observedCount()).toBe(2);
  expect(vi.getTimerCount()).toBe(2);

  act(() => vi.advanceTimersByTime(90_000));
  expect(container.querySelector(".winter-bullfinch")).toBeTruthy();
  expect(vi.getTimerCount()).toBe(2);

  act(() => updateSeasonalPreferences({ optedOut: ["winter-wonderland"] }));
  expect(getByRole("status")).toBeEmptyDOMElement();
  expect(container.querySelector("[class^=winter-]")).toBeNull();
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(1);

  hidden = true;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  act(() => vi.advanceTimersByTime(2_000));
  expect(getByRole("status")).toHaveTextContent("valentines");
  expect(vi.getTimerCount()).toBe(1);

  act(() => updateSeasonalPreferences({ mode: "off" }));
  expect(vi.getTimerCount()).toBe(0);

  // Re-enable an eligible scene and unmount while both timers are pending.
  vi.setSystemTime(new Date(2026, 0, 31, 12));
  hidden = false;
  act(() => updateSeasonalPreferences({ mode: "automatic", optedOut: [] }));
  expect(vi.getTimerCount()).toBe(2);
  unmount();
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("releases an active scene at the scheduled automatic event boundary", () => {
  vi.setSystemTime(new Date(2026, 0, 31, 23, 58, 28));
  updateSeasonalPreferences({ mode: "automatic", frequencyMinutes: [1, 2] });

  const { container, getByRole, unmount } = render(
    <>
      <CalendarStatus />
      <Surfaces />
    </>,
  );
  const composerAnchors = () =>
    new Set(
      container.querySelectorAll(
        '[data-seasonal-slot="composer"] > .seasonal-scene-anchor',
      ),
    );
  const playing = () =>
    container.querySelectorAll(".seasonal-scene-anchor:not(:empty)");
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

  expect(getByRole("status")).toHaveTextContent("winter-wonderland");
  expect(observers).toHaveLength(1);
  const [winter] = observers;
  expect(composerAnchors().size).toBe(2);
  expect(winter.observed).toEqual(composerAnchors());
  advance(90_000);
  expect(container.querySelector(".winter-bullfinch")).toBeTruthy();
  expect(vi.getTimerCount()).toBe(2);

  advance(2_000);
  expect(getByRole("status")).toHaveTextContent("valentines");
  expect(container.querySelector("[class^=winter-]")).toBeNull();
  expect(playing()).toHaveLength(0);
  expect(winter.disconnect).toHaveBeenCalledOnce();
  expect(winter.observed.size).toBe(0);
  expect(observers).toHaveLength(2);
  const valentines = observers[1];
  expect(valentines.disconnect).not.toHaveBeenCalled();
  expect(composerAnchors().size).toBe(2);
  expect(valentines.observed).toEqual(composerAnchors());
  // The shared calendar and the new scene delay are the only pending timers.
  expect(vi.getTimerCount()).toBe(2);

  advance(89_999);
  expect(playing()).toHaveLength(0);
  advance(1);
  expect(playing()).toHaveLength(1);
  expect(playing()[0].querySelector(".bloom-snail-meeting")).toBeTruthy();
  advance(8_199);
  expect(playing()).toHaveLength(1);
  advance(1);
  expect(playing()).toHaveLength(0);
  expect(vi.getTimerCount()).toBe(2);

  act(() => updateSeasonalPreferences({ mode: "off" }));
  expect(getByRole("status")).toBeEmptyDOMElement();
  expect(composerAnchors().size).toBe(0);
  expect(valentines.disconnect).toHaveBeenCalledOnce();
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);

  act(() => updateSeasonalPreferences({ mode: "automatic" }));
  expect(getByRole("status")).toHaveTextContent("valentines");
  expect(observers).toHaveLength(3);
  const reopened = observers[2];
  expect(composerAnchors().size).toBe(2);
  expect(reopened.observed).toEqual(composerAnchors());
  expect(vi.getTimerCount()).toBe(2);
  unmount();
  expect(reopened.disconnect).toHaveBeenCalledOnce();
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("hands Christmas and New Year visuals over at local midnight", () => {
  const now = new Date(2026, 11, 31, 23, 59, 59);
  const { current, upcoming } = resolveSeasonalCalendar(now);
  expect(current?.stage).toBe("new-year-countdown");
  if (!upcoming?.event) throw new Error("Expected the New Year stage");
  expect(upcoming.event.stage).toBe("new-year");

  vi.setSystemTime(now);
  updateSeasonalPreferences({ mode: "automatic" });
  const { container, getByRole, unmount } = render(<Surfaces />);
  const composer = getByRole("textbox");
  const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  expect(christmasAndNewYear).toHaveBeenLastCalledWith(current?.stage);

  advance(upcoming.at - +now - 1);
  expect(christmasAndNewYear).toHaveBeenLastCalledWith(current?.stage);
  advance(1);
  expect(christmasAndNewYear).toHaveBeenLastCalledWith(upcoming.event.stage);
  expect(container.querySelector(".seasonal-atmosphere")).toBeTruthy();
  expect(getByRole("textbox")).toBe(composer);

  unmount();
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
