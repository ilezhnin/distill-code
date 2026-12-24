import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  "winter-wonderland": [
    winterWonderland,
    "snowman-build",
    "bullfinch",
    "fox-pounce",
  ],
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
  "christmas-and-new-year": [
    christmasAndNewYear,
    "bullfinch",
    "sleigh-delivery",
    "snowman-build",
  ],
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
/** Anchors hidden by CSS alone, which an intersection observer never reports. */
const cssHidden = new Set<Element>();
/** The intersection ratio a new observation reports, or null to withhold it. */
let initialRatio: number | null;

class TestIntersectionObserver {
  readonly observed = new Set<Element>();

  constructor(private callback: IntersectionObserverCallback) {
    observers.push(this);
  }

  observe(node: HTMLElement) {
    node.checkVisibility = () => !cssHidden.has(node);
    this.observed.add(node);
    if (initialRatio !== null) this.report(node, initialRatio);
  }

  report(node: Element, intersectionRatio: number) {
    const rect = new DOMRectReadOnly(0, 0, 100, 7);
    this.callback(
      [
        {
          target: node,
          isIntersecting: intersectionRatio > 0,
          intersectionRatio,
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
  cssHidden.clear();
  initialRatio = 1;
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
        <nav>
          <SeasonalOrnament slot="sidebar-rim" />
        </nav>
        <header>
          <SeasonalOrnament slot="chat-rim" />
        </header>
        <div>
          <SeasonalAtmosphere chat />
          <SeasonalOrnament slot="chat-hang" />
          <SeasonalOrnament slot="avatar" />
          <SeasonalOrnament slot="composer" />
          <textarea aria-label="Draft" defaultValue={draft} />
        </div>
        <div>
          <SeasonalOrnament slot="composer" />
        </div>
      </SeasonalVisualRuntime>
      <div data-sonner-toast data-styled="true">
        <SeasonalToastOrnament />
      </div>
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
  expect(scenes.map((scene) => scene.id)).toEqual(
    expect.arrayContaining(sceneIds),
  );

  expect(has(".seasonal-atmosphere > *")).toBe(true);
  const surfaceArt = [
    ...container.querySelectorAll(
      "[data-seasonal-slot] > .seasonal-surface-art:not(:empty)",
    ),
  ].map((art) => art.parentElement?.dataset.seasonalSlot);
  const { ornaments } = theme("celebration");
  expect(surfaceArt).toEqual([
    "sidebar-rim",
    "chat-rim",
    ...(ornaments?.["chat-hang"] ? ["chat-hang"] : []),
    "avatar",
    "composer",
    "composer",
  ]);
  expect(has('[data-seasonal-slot="toast-rim"] > *')).toBe(true);
  const emblem = container.querySelector('[data-seasonal-slot="toast-emblem"]');
  expect(emblem?.firstElementChild).toBeTruthy();
  if (!emblem) throw new Error("Expected toast emblem");
  const { width, height } = getComputedStyle(emblem);
  expect([width, height]).toEqual(["28px", "28px"]);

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
  expect(has('[data-seasonal-slot^="toast"]')).toBe(true);

  act(() =>
    updateSeasonalPreferences({
      atmosphere: false,
      avatarDecoration: false,
      surfaceDecoration: false,
    }),
  );
  expect(has(".seasonal-atmosphere")).toBe(false);
  expect(has('[data-seasonal-slot="avatar"]')).toBe(false);
  expect(has('[data-seasonal-slot^="toast"]')).toBe(false);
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
  const scenes = () =>
    container.querySelectorAll(".seasonal-scene-anchor:not(:empty)").length;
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
  expect(container.querySelector(".winter-bullfinch")).toBeTruthy();
  advance(11_000);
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

it.each([
  "winter-wonderland",
  "christmas-and-new-year",
] as const)("hangs %s icicles only inside the chat, without a joining line", (id) => {
  updateSeasonalPreferences({ mode: "manual", manualEvent: id });
  const { container } = render(<Surfaces />);
  const icicles = container.querySelectorAll(".winter-icicles");
  expect(icicles).toHaveLength(1);
  expect(icicles[0].closest("[data-seasonal-slot]")).toHaveAttribute(
    "data-seasonal-slot",
    "chat-hang",
  );
  const shapes = [...icicles[0].querySelectorAll("g > path:first-child")];
  expect(shapes).toHaveLength(9);
  for (const shape of shapes) {
    // Each icicle is its own closed, filled shape.
    expect(shape.getAttribute("fill")).toMatch(/^url\(#/);
    expect(shape.getAttribute("d")).toMatch(/^M[^M]+Z$/);
  }
  expect(container.querySelector(".winter-bell-clapper")).toBeTruthy();
});

it("ends both rims on the edge of their surface, outside the transcript", () => {
  enableWinter();
  const { container } = render(<Surfaces />);
  for (const slot of ["sidebar-rim", "chat-rim"]) {
    const rim = container.querySelector(`[data-seasonal-slot="${slot}"]`);
    const art = rim?.querySelector(".seasonal-surface-art");
    if (!rim || !art) throw new Error(`Expected art on ${slot}`);
    const { height, marginBottom, contain } = getComputedStyle(rim);
    expect(parseFloat(marginBottom)).toBe(0);
    // The art stands on y=8 and the slot clips the row below it.
    expect([height, contain]).toEqual(["8px", "paint"]);
    expect(getComputedStyle(art).height).toBe("9px");
  }
});

it("fades the bullfinch's tracks before its scene ends", () => {
  const scene = winterWonderland("ambient").scenes?.find(
    ({ id }) => id === "bullfinch",
  );
  if (!scene) throw new Error("Expected the bullfinch scene");
  const { container } = render(<scene.Art intensity={0.5} />);
  const landings = [
    ...container.querySelectorAll<SVGElement>(".winter-landing"),
  ];
  expect(landings).toHaveLength(4);
  for (const { style } of landings) {
    const seconds = (name: string) => parseFloat(style.getPropertyValue(name));
    expect(seconds("--winter-delay") + seconds("--winter-fade")).toBeLessThan(
      scene.durationMs / 1000,
    );
  }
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
  const pool = bloom.valentines("ambient").scenes ?? [];
  advance(pool[Math.floor(pool.length / 2)].durationMs - 1);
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

describe("scene countdown", () => {
  /** With a random value of 0.5, [1, 2] minutes sample a 90,000ms delay. */
  function mountComposers() {
    enableWinter();
    const view = (names: readonly string[]) => (
      <SeasonalVisualRuntime>
        {names.map((name) => (
          <section key={name} aria-label={name}>
            <SeasonalOrnament slot="composer" />
          </section>
        ))}
      </SeasonalVisualRuntime>
    );
    const { getByRole, rerender, unmount } = render(view(["A", "B"]));
    const anchor = (name: string) => {
      const node = getByRole("region", { name }).querySelector(
        ".seasonal-scene-anchor",
      );
      if (!node) throw new Error(`Composer ${name} has no scene anchor`);
      return node;
    };
    let now = 0;
    return {
      anchor,
      unmount,
      show: (...names: string[]) => rerender(view(names)),
      at(ms: number) {
        act(() => vi.advanceTimersByTime(ms - now));
        now = ms;
      },
      ratio: (name: string, ratio: number) =>
        act(() => observers.at(-1)?.report(anchor(name), ratio)),
      css(name: string, visible: boolean, signal = true) {
        const node = anchor(name);
        if (visible) cssHidden.delete(node);
        else cssHidden.add(node);
        if (signal) fireEvent.transitionEnd(node);
      },
      document(isHidden: boolean) {
        hidden = isHidden;
        act(() => document.dispatchEvent(new Event("visibilitychange")));
      },
      playing: () =>
        [...document.querySelectorAll(".seasonal-scene-anchor:not(:empty)")]
          .map((node) => node.closest("section")?.getAttribute("aria-label"))
          .join(),
    };
  }

  type Composers = ReturnType<typeof mountComposers>;

  /** No scene one millisecond before `ms`, one scene in `name` at `ms`. */
  function expectStart({ at, playing }: Composers, ms: number, name: string) {
    at(ms - 1);
    expect(playing()).toBe("");
    expect(vi.getTimerCount()).toBe(1);
    at(ms);
    expect(playing()).toBe(name);
    expect(vi.getTimerCount()).toBe(1);
  }

  it("resumes the exact delay after the document was hidden", () => {
    const composers = mountComposers();
    composers.at(40_000);
    composers.document(true);
    expect(vi.getTimerCount()).toBe(0);
    composers.at(340_000);
    composers.document(false);
    expectStart(composers, 390_000, "A");
  });

  it("pauses while the only composer is cut off", () => {
    const composers = mountComposers();
    composers.show("A");
    composers.at(40_000);
    composers.ratio("A", 0.94);
    expect(vi.getTimerCount()).toBe(0);
    composers.at(91_000);
    composers.ratio("A", 0.95);
    expectStart(composers, 141_000, "A");
  });

  it("pauses while CSS hides the only composer in place", () => {
    const composers = mountComposers();
    composers.show("A");
    composers.at(40_000);
    composers.css("A", false);
    expect(vi.getTimerCount()).toBe(0);
    composers.at(91_000);
    composers.css("A", true);
    expectStart(composers, 141_000, "A");
  });

  it("keeps a due scene waiting when eligibility was lost without a signal", () => {
    const composers = mountComposers();
    composers.show("A");
    composers.at(40_000);
    composers.css("A", false, false);
    composers.at(500_000);
    expect(composers.playing()).toBe("");
    expect(vi.getTimerCount()).toBe(0);
    const draws = vi.mocked(Math.random).mock.calls.length;
    composers.css("A", true);
    composers.at(500_001);
    expect(composers.playing()).toBe("A");
    // Only the choice of scene is random; the delay was not drawn again.
    expect(vi.mocked(Math.random).mock.calls.length).toBe(draws + 1);
  });

  it("starts counting when the first composer appears", () => {
    const composers = mountComposers();
    composers.show();
    composers.document(true);
    composers.document(false);
    expect(vi.getTimerCount()).toBe(0);
    composers.at(91_000);
    composers.show("A");
    expectStart(composers, 181_000, "A");
  });

  it("keeps one countdown while another composer stays usable", () => {
    const composers = mountComposers();
    composers.at(40_000);
    composers.ratio("A", 0.94);
    expectStart(composers, 90_000, "B");
  });

  it("waits for a delayed observer report with one millisecond left", () => {
    const composers = mountComposers();
    composers.show("A");
    composers.at(89_999);
    composers.document(true);
    composers.at(100_000);
    initialRatio = null;
    composers.document(false);
    composers.at(100_001);
    expect(vi.getTimerCount()).toBe(0);
    composers.ratio("A", 1);
    expectStart(composers, 100_002, "A");
  });

  it.each([
    ["unmounts", (composers: Composers) => composers.show("B")],
    ["is cut off", (composers: Composers) => composers.ratio("A", 0.5)],
    ["is hidden by CSS", (composers: Composers) => composers.css("A", false)],
  ])("releases a playing scene at once when its composer %s", (_, lose) => {
    const composers = mountComposers();
    composers.ratio("B", 0);
    expectStart(composers, 90_000, "A");
    composers.at(91_000);
    lose(composers);
    expect(composers.playing()).toBe("");
    expect(vi.getTimerCount()).toBe(0);
    composers.at(92_000);
    composers.ratio("B", 1);
    expectStart(composers, 182_000, "B");
    composers.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts one next delay at once when another composer is usable", () => {
    const composers = mountComposers();
    expectStart(composers, 90_000, "A");
    composers.at(91_000);
    composers.show("B");
    expectStart(composers, 181_000, "B");
  });

  it("never repeats a scene back to back", () => {
    const { container } = render(<Surfaces />);
    act(enableWinter);
    let previous = "";
    for (const random of [0, 0.9, 0.2, 0.6, 0.99, 0, 0.5, 0.4, 0.7, 0.1]) {
      vi.mocked(Math.random).mockReturnValue(random);
      let scene = "";
      while (!scene) {
        act(() => vi.advanceTimersByTime(1_000));
        scene =
          container.querySelector(".seasonal-scene-anchor > *")?.innerHTML ??
          "";
      }
      expect(scene).not.toBe(previous);
      previous = scene;
      act(() => vi.advanceTimersByTime(12_500));
      expect(container.querySelector(".seasonal-scene-anchor > *")).toBeNull();
    }
  });
});

const winterStates = [
  ["wonderland", winterWonderland("ambient")],
  ...(
    [
      "ambient",
      "buildup",
      "celebration",
      "new-year-countdown",
      "new-year",
      "afterglow",
    ] as const
  ).map((stage) => [stage, christmasAndNewYear(stage)] as const),
] as const;

it("draws its own objects on both rims and in the chat for every winter state", () => {
  for (const slot of ["sidebar-rim", "chat-rim", "chat-hang"] as const) {
    const drawings = winterStates.map(([state, { ornaments }]) => {
      const Art = ornaments?.[slot];
      if (!Art) throw new Error(`${state} draws nothing on ${slot}`);
      const { container, unmount } = render(<Art intensity={0.5} />);
      const shapes = [...container.querySelectorAll("[d], circle, text")]
        .map((shape) => shape.getAttribute("d") ?? shape.outerHTML)
        .join();
      unmount();
      return shapes;
    });
    expect(new Set(drawings).size).toBe(winterStates.length);
  }
});

it.each([
  ...winterStates,
  ["halloween", halloween("celebration")] as const,
  ["sakura", sakura("ambient")] as const,
])("gives %s long, varied scenes", (state, { scenes = [] }) => {
  const ids = scenes.map((scene) => scene.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const { durationMs } of scenes) {
    expect(durationMs).toBeGreaterThanOrEqual(10_500);
  }
  if (state === "halloween" || state === "sakura") return;
  expect(ids.length).toBeGreaterThanOrEqual(3);
  const festive = ids.some((id) =>
    ["sleigh-delivery", "midnight-clock"].includes(id),
  );
  expect(festive).toBe(state !== "wonderland");
});

it.each(
  SEASONAL_EVENT_IDS,
)("registers explicit rims, a toast emblem and long scenes for %s", (id) => {
  for (const stage of [
    "ambient",
    "buildup",
    "celebration",
    "new-year-countdown",
    "new-year",
    "afterglow",
  ] as const) {
    const { ornaments, scenes = [] } = artwork[id][0](stage);
    for (const slot of [
      "sidebar-rim",
      "chat-rim",
      "toast-rim",
      "toast-emblem",
    ]) {
      expect(ornaments, stage).toHaveProperty(slot, expect.any(Function));
    }
    expect(ornaments, stage).not.toHaveProperty("ledge");
    expect(ornaments, stage).not.toHaveProperty("toast");
    const minimum =
      id === "winter-wonderland" || id === "christmas-and-new-year" ? 3 : 2;
    expect(scenes.length, stage).toBeGreaterThanOrEqual(minimum);
    for (const { id: scene, durationMs } of scenes) {
      expect(durationMs, `${stage}/${scene}`).toBeGreaterThanOrEqual(10_000);
    }
  }
});
