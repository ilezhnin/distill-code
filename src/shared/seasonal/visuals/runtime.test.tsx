import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resolveSeasonalCalendar,
  SEASONAL_EVENT_IDS,
  type SeasonalEventId,
  type SeasonalStage,
  updateSeasonalPreferences,
  useSeasonalThemes,
} from "..";
import {
  SeasonalAtmosphere,
  SeasonalChatAtmosphere,
  SeasonalOrnament,
  SeasonalToastOrnament,
  SeasonalVisualRuntime,
} from "./runtime";
import type { SeasonalVisuals } from "./theme";
import { selectOccasion } from "./themeLoader";
import { seasonalThemes } from "./themes";

const { resolved, backdrops, paints } = vi.hoisted(() => ({
  /** Every look the loader resolved, as "occasion/stage", in order. */
  resolved: [] as string[],
  /** The place of every backdrop React rendered, in order. */
  backdrops: [] as string[],
  /** What waits until the browser has painted. */
  paints: new Set<() => void>(),
}));

vi.mock("@/app/lib/scheduleAfterNextPaint", () => ({
  scheduleAfterNextPaint: (callback: () => void) => {
    paints.add(callback);
    return () => paints.delete(callback);
  },
}));

vi.mock("./themes", async (importOriginal) => {
  const original = await importOriginal<typeof import("./themes")>();
  const { createElement } = await import("react");
  type Backdrop = NonNullable<SeasonalVisuals["Atmosphere"]>;
  const watchedBackdrops = new Map<Backdrop, Backdrop>();
  const watchBackdrop = (art: Backdrop) => {
    const known = watchedBackdrops.get(art);
    if (known) return known;
    const watchedBackdrop: Backdrop = (props) => {
      backdrops.push(props.placement);
      return createElement(art, props);
    };
    watchedBackdrops.set(art, watchedBackdrop);
    return watchedBackdrop;
  };
  const watched = Object.entries(original.seasonalThemes).map(([id, load]) => [
    id,
    async () => {
      const { default: theme } = await load();
      const watchedTheme = (stage: SeasonalStage) => {
        resolved.push(`${id}/${stage}`);
        const visuals = theme(stage);
        const { Atmosphere } = visuals;
        return {
          ...visuals,
          Atmosphere: Atmosphere && watchBackdrop(Atmosphere),
        };
      };
      return { default: watchedTheme };
    },
  ]);
  return { seasonalThemes: Object.fromEntries(watched) };
});

/** The scenes each calendar event must have. */
const pinnedScenes: Readonly<Record<SeasonalEventId, readonly string[]>> = {
  "winter-wonderland": ["snowman-build", "bullfinch", "fox-pounce"],
  valentines: ["valentines-love-letter", "valentines-snail-meeting"],
  "saint-patrick": ["saint-patrick-fourth-leaf", "saint-patrick-empty-shoes"],
  sakura: ["sakura-blossoms", "sakura-gust"],
  "spring-festival": [
    "spring-festival-maypole-bees",
    "spring-festival-dandelion-flight",
  ],
  "summer-solstice": ["solstice-sun-gate", "solstice-bee-visit"],
  tanabata: ["tanabata-wish-on-wind", "tanabata-magpie-bridge"],
  perseids: ["perseids-goose", "perseids-observatory"],
  harvest: ["harvest-mouse", "harvest-scarecrow"],
  halloween: ["blinking-eyes", "pumpkin-vigil"],
  "flock-lantern-festival": ["lantern-kindling", "lantern-relay"],
  "christmas-and-new-year": ["bullfinch", "sleigh-delivery", "snowman-build"],
  "lunar-new-year": ["lunar-dragon", "lunar-plum"],
  easter: ["hare-hides-egg", "chick-hatches"],
  "april-fools": ["spring-can", "stowaway-paper-fish"],
  "cosmonautics-day": ["liftoff", "capsule-returns"],
  "earth-day": ["maple-key-grows", "hatchling-meets-tide"],
  "programmers-day": ["carry-the-one", "duck-untangles"],
  "talk-like-a-pirate-day": ["kraken-courtesy", "buried-treasure"],
  "flock-anniversary": ["room-on-the-wire", "candle-courier"],
  "friday-the-13th": ["cat-under-ladder", "mending-mirror"],
};

/** The time old art takes to fade out. */
const FADE_OUT_MS = 250;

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
  selectOccasion(null);
  resolved.length = 0;
  backdrops.length = 0;
  paints.clear();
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

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** Lets the occasion that was selected last arrive. */
const loaded = () => act(() => vi.dynamicImportSettled());
/** The browser has painted the last change. */
const paint = () =>
  act(() => {
    for (const callback of paints) callback();
    paints.clear();
  });

async function renderLoaded(ui: ReactNode) {
  const view = render(ui);
  await loaded();
  paint();
  return view;
}

function choose(manualEvent: SeasonalEventId) {
  updateSeasonalPreferences({
    mode: "manual",
    manualEvent,
    frequencyMinutes: [1, 2],
  });
}

async function scenesOf(id: SeasonalEventId, stage: SeasonalStage) {
  const { default: theme } = await seasonalThemes[id]();
  return theme(stage).scenes ?? [];
}

/** Math.random is fixed at 0.5, which picks the middle of the scene pool. */
function middle<T>(pool: readonly T[]) {
  return pool[Math.floor(pool.length / 2)];
}

/** The scenes on screen, one for each composer that shows one. */
function playing() {
  return [
    ...document.querySelectorAll<HTMLElement>(
      ".seasonal-scene-anchor > [data-seasonal-scene]:not(:empty)",
    ),
  ].map((scene) => scene.dataset.seasonalScene);
}

function CalendarStatus() {
  return <output>{useSeasonalThemes().current?.id}</output>;
}

function Surfaces({ draft = "" }: { draft?: string }) {
  return (
    <>
      <SeasonalVisualRuntime>
        <SeasonalAtmosphere view="chat" />
        <nav>
          <SeasonalOrnament slot="sidebar-rim" />
        </nav>
        <header>
          <SeasonalOrnament slot="chat-rim" />
        </header>
        <div>
          <SeasonalOrnament slot="chat-hang" />
          <SeasonalOrnament slot="avatar" />
          <SeasonalOrnament slot="composer" />
          <textarea aria-label="Draft" defaultValue={draft} />
        </div>
        <div>
          <SeasonalOrnament slot="composer" />
        </div>
        <SeasonalChatAtmosphere open />
      </SeasonalVisualRuntime>
      <div data-sonner-toast data-styled="true">
        <SeasonalToastOrnament />
      </div>
    </>
  );
}

it.each(
  SEASONAL_EVENT_IDS,
)("renders %s on manual selection and plays its scene", async (id) => {
  updateSeasonalPreferences({
    mode: "manual",
    manualEvent: id,
    frequencyMinutes: [1, 1],
  });
  const { container } = await renderLoaded(<Surfaces />);
  const has = (name: string) => Boolean(container.querySelector(name));

  expect(resolved).toEqual([`${id}/celebration`]);
  const { default: theme } = await seasonalThemes[id]();
  const { ornaments, scenes = [] } = theme("celebration");
  expect(scenes.map((scene) => scene.id)).toEqual(
    expect.arrayContaining([...pinnedScenes[id]]),
  );

  expect(has("[data-seasonal-shell] > *")).toBe(true);
  expect(has("[data-seasonal-chat-atmosphere] > *")).toBe(true);
  const surfaceArt = [
    ...container.querySelectorAll(
      "[data-seasonal-slot] > .seasonal-surface-art:not(:empty)",
    ),
  ].map((art) => art.parentElement?.dataset.seasonalSlot);
  const composer = (["composer-hang", "composer"] as const).filter(
    (slot) => ornaments?.[slot],
  );
  expect(composer).not.toHaveLength(0);
  expect(surfaceArt).toEqual([
    "sidebar-rim",
    "chat-rim",
    ...(ornaments?.["chat-hang"] ? ["chat-hang"] : []),
    "avatar",
    ...composer,
    ...composer,
    ...(ornaments?.["toast-card"] ? ["toast-card"] : []),
    "toast-rim",
    "toast-emblem",
  ]);
  const emblem = container.querySelector('[data-seasonal-slot="toast-emblem"]');
  if (!emblem) throw new Error("Expected toast emblem");
  const { width, height } = getComputedStyle(emblem);
  expect([width, height]).toEqual(["28px", "28px"]);
  // Both composers show the same art, so a fixed SVG id would appear twice.
  const ids = [...container.querySelectorAll("[id]")].map((node) => node.id);
  expect(new Set(ids).size).toBe(ids.length);

  const scene = middle(scenes);
  expect(vi.getTimerCount()).toBe(1);
  advance(59_999);
  expect(playing()).toEqual([]);
  advance(1);
  expect(playing()).toEqual([scene.id]);
  advance(scene.durationMs - 1);
  expect(playing()).toEqual([scene.id]);
  advance(1);
  expect(playing()).toEqual([]);
  expect(vi.getTimerCount()).toBe(1);

  act(() => updateSeasonalPreferences({ intensity: 0 }));
  expect(observedCount()).toBe(0);
  advance(FADE_OUT_MS);
  expect(has("[class^=seasonal-]")).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it.each(
  SEASONAL_EVENT_IDS,
)("renders %s when the calendar selects it", async (id) => {
  const noon = Array.from(
    { length: 365 },
    (_, day) => new Date(2026, 0, day + 1, 12),
  ).find((date) => resolveSeasonalCalendar(date).current?.id === id);
  if (!noon) throw new Error(`The 2026 calendar never selects ${id}`);

  vi.setSystemTime(noon);
  updateSeasonalPreferences({ mode: "automatic" });
  const { container } = await renderLoaded(<Surfaces />);
  expect(resolved).toEqual([
    `${id}/${resolveSeasonalCalendar(noon).current?.stage}`,
  ]);
  expect(container.querySelector(".seasonal-atmosphere > *")).toBeTruthy();
});

it("applies independent decoration switches and removes every visual on Off", async () => {
  choose("winter-wonderland");
  const { container, getByRole } = await renderLoaded(<Surfaces />);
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
  advance(FADE_OUT_MS);
  expect(has(".seasonal-atmosphere")).toBe(false);
  expect(has('[data-seasonal-slot="avatar"]')).toBe(false);
  expect(has('[data-seasonal-slot^="toast"]')).toBe(false);
  expect(has(".seasonal-scene-anchor")).toBe(true);
  expect(vi.getTimerCount()).toBe(1);

  act(() => updateSeasonalPreferences({ mode: "off" }));
  expect(observedCount()).toBe(0);
  expect(observers).toHaveLength(1);
  expect(observers[0].disconnect).toHaveBeenCalledOnce();
  advance(FADE_OUT_MS);
  expect(has("[class^=seasonal-]")).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
  expect(getByRole("textbox")).toBe(composer);
});

it("pauses avatars in a hidden window when they are the only decoration", async () => {
  choose("winter-wonderland");
  updateSeasonalPreferences({
    atmosphere: false,
    surfaceDecoration: false,
    rareScenes: false,
  });
  hidden = true;
  const { container } = await renderLoaded(<Surfaces />);
  const playState = () =>
    container
      .querySelector<HTMLElement>('[data-seasonal-slot="avatar"] > *')
      ?.style.getPropertyValue("--seasonal-play-state");
  for (const [next, state] of [
    [false, "running"],
    [true, "paused"],
  ] as const) {
    hidden = next;
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(playState()).toBe(state);
  }
});

it("tells the art where it is and what covers the window behind the app", async () => {
  choose("sakura");
  const view = (shell: "home" | "page" | "chat") => (
    <SeasonalVisualRuntime>
      <SeasonalAtmosphere view={shell} />
      <SeasonalChatAtmosphere open />
    </SeasonalVisualRuntime>
  );
  const { container, rerender } = await renderLoaded(view("home"));
  const [shell, chat] = container.querySelectorAll(".seasonal-atmosphere");
  expect(chat).toHaveAttribute("data-seasonal-chat-atmosphere");
  expect(chat).not.toHaveAttribute("data-seasonal-shell");
  expect(shell).not.toHaveAttribute("data-seasonal-chat-atmosphere");
  expect(new Set(backdrops)).toEqual(new Set(["shell", "chat"]));
  backdrops.length = 0;
  for (const covered of ["home", "page", "chat"] as const) {
    rerender(view(covered));
    expect(shell).toHaveAttribute("data-seasonal-shell", covered);
  }
  // Some thousand shapes: none of them is rendered again for it.
  expect(backdrops).toEqual([]);
});

it("draws behind a chat after its text and keeps the drawing for the next one", async () => {
  choose("sakura");
  const view = (open: boolean) => (
    <SeasonalVisualRuntime>
      <SeasonalChatAtmosphere open={open} />
    </SeasonalVisualRuntime>
  );
  const { container, rerender } = render(view(false));
  const stage = () =>
    container.querySelector<HTMLElement>(".seasonal-chat-stage");
  await loaded();
  paint();
  expect(stage()).toBeNull();

  rerender(view(true));
  expect(stage()).toBeNull();
  paint();
  const drawing = stage();
  expect(drawing).not.toHaveAttribute("hidden");
  expect(backdrops).toContain("chat");

  backdrops.length = 0;
  rerender(view(false));
  expect(drawing).toHaveAttribute("hidden");
  rerender(view(true));
  expect(drawing).toHaveAttribute("hidden");
  paint();
  expect(stage()).toBe(drawing);
  expect(drawing).not.toHaveAttribute("hidden");
  expect(backdrops).toEqual([]);
});

it("uses one visible-time interval across split composers and streaming rerenders", async () => {
  choose("winter-wonderland");
  const { rerender } = await renderLoaded(<Surfaces />);
  const scene = middle(await scenesOf("winter-wonderland", "celebration"));
  expect(observedCount()).toBe(2);
  expect(vi.getTimerCount()).toBe(1);

  advance(40_000);
  rerender(<Surfaces draft="Streaming update" />);
  hidden = true;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  expect(vi.getTimerCount()).toBe(0);
  advance(300_000);
  expect(playing()).toEqual([]);
  expect(observedCount()).toBe(0);
  hidden = false;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  advance(49_999);
  expect(playing()).toEqual([]);
  advance(1);
  expect(playing()).toEqual([scene.id]);
  advance(scene.durationMs);
  expect(playing()).toEqual([]);
  advance(89_999);
  expect(playing()).toEqual([]);
  advance(1);
  expect(playing()).toHaveLength(1);

  expect(vi.getTimerCount()).toBe(1);
  act(() => updateSeasonalPreferences({ optedOut: ["winter-wonderland"] }));
  expect(observedCount()).toBe(0);
  advance(FADE_OUT_MS);
  expect(playing()).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

it("ends both rims on the edge of their surface, outside the transcript", async () => {
  choose("winter-wonderland");
  const { container } = await renderLoaded(<Surfaces />);
  for (const slot of ["sidebar-rim", "chat-rim"]) {
    const rim = container.querySelector(`[data-seasonal-slot="${slot}"]`);
    const art = rim?.querySelector(".seasonal-surface-art");
    if (!rim || !art) throw new Error(`Expected art on ${slot}`);
    const { height, marginTop, marginBottom, contain } = getComputedStyle(rim);
    expect(parseFloat(marginBottom)).toBe(0);
    // The slot clips 18px above the edge and takes 8px of them from the layout.
    expect([height, marginTop, contain]).toEqual(["18px", "-10px", "paint"]);
    // The art stands on y=8, which is the edge, and the slot clips the row below.
    expect(getComputedStyle(art).height).toBe("9px");
  }
});

it("holds static art and releases scene callbacks with reduced motion", async () => {
  reduced = true;
  choose("winter-wonderland");
  const { container } = await renderLoaded(<Surfaces />);
  advance(300_000);
  expect(
    container.querySelector(
      '[data-seasonal-slot="composer"] > .seasonal-surface-art > *',
    ),
  ).toBeTruthy();
  expect(playing()).toEqual([]);
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps only the automatic calendar after excluding an active scene in Strict Mode", async () => {
  vi.setSystemTime(new Date(2026, 0, 31, 23, 58, 28));
  updateSeasonalPreferences({ mode: "automatic", frequencyMinutes: [1, 2] });
  const { container, getByRole, unmount } = await renderLoaded(
    <StrictMode>
      <CalendarStatus />
      <Surfaces />
    </StrictMode>,
  );
  expect(observedCount()).toBe(2);
  expect(vi.getTimerCount()).toBe(2);

  advance(90_000);
  expect(playing()).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(2);

  act(() => updateSeasonalPreferences({ optedOut: ["winter-wonderland"] }));
  expect(getByRole("status")).toBeEmptyDOMElement();
  expect(observedCount()).toBe(0);
  advance(FADE_OUT_MS);
  expect(container.querySelector("[class^=seasonal-]")).toBeNull();
  expect(vi.getTimerCount()).toBe(1);

  hidden = true;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
  advance(2_000);
  await loaded();
  expect(getByRole("status")).toHaveTextContent("valentines");
  expect(vi.getTimerCount()).toBe(1);

  act(() => updateSeasonalPreferences({ mode: "off" }));
  advance(FADE_OUT_MS);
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

it("releases an active scene at the scheduled automatic event boundary", async () => {
  vi.setSystemTime(new Date(2026, 0, 31, 23, 58, 28));
  updateSeasonalPreferences({ mode: "automatic", frequencyMinutes: [1, 2] });

  const { container, getByRole, unmount } = await renderLoaded(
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

  expect(getByRole("status")).toHaveTextContent("winter-wonderland");
  expect(observers).toHaveLength(1);
  const [winter] = observers;
  expect(composerAnchors().size).toBe(2);
  expect(winter.observed).toEqual(composerAnchors());
  advance(90_000);
  expect(playing()).toHaveLength(1);
  expect(vi.getTimerCount()).toBe(2);

  advance(2_000);
  await loaded();
  expect(getByRole("status")).toHaveTextContent("valentines");
  expect(resolved).toEqual(["winter-wonderland/ambient", "valentines/ambient"]);
  expect(winter.disconnect).toHaveBeenCalledOnce();
  expect(winter.observed.size).toBe(0);
  expect(observers).toHaveLength(2);
  const valentines = observers[1];
  expect(valentines.disconnect).not.toHaveBeenCalled();
  expect(composerAnchors().size).toBe(2);
  expect(valentines.observed).toEqual(composerAnchors());
  advance(FADE_OUT_MS);
  expect(playing()).toEqual([]);
  expect(container.querySelector("[data-seasonal-fade=out]")).toBeNull();
  // The shared calendar and the new scene delay are the only pending timers.
  expect(vi.getTimerCount()).toBe(2);

  advance(90_000 - FADE_OUT_MS - 1);
  expect(playing()).toEqual([]);
  advance(1);
  const scene = middle(await scenesOf("valentines", "ambient"));
  expect(playing()).toEqual([scene.id]);
  advance(scene.durationMs - 1);
  expect(playing()).toEqual([scene.id]);
  advance(1);
  expect(playing()).toEqual([]);
  expect(vi.getTimerCount()).toBe(2);

  act(() => updateSeasonalPreferences({ mode: "off" }));
  expect(getByRole("status")).toBeEmptyDOMElement();
  expect(valentines.disconnect).toHaveBeenCalledOnce();
  expect(observedCount()).toBe(0);
  advance(FADE_OUT_MS);
  expect(composerAnchors().size).toBe(0);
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

it("hands Christmas and New Year visuals over at local midnight", async () => {
  const now = new Date(2026, 11, 31, 23, 59, 59);
  const { current, upcoming } = resolveSeasonalCalendar(now);
  expect(current?.stage).toBe("new-year-countdown");
  if (!upcoming?.event) throw new Error("Expected the New Year stage");
  expect(upcoming.event.stage).toBe("new-year");

  vi.setSystemTime(now);
  updateSeasonalPreferences({ mode: "automatic" });
  const { container, getByRole, unmount } = await renderLoaded(<Surfaces />);
  const composer = getByRole("textbox");
  const countdown = "christmas-and-new-year/new-year-countdown";
  expect(resolved).toEqual([countdown]);

  advance(upcoming.at - +now - 1);
  expect(resolved).toEqual([countdown]);
  advance(1);
  expect(resolved).toEqual([countdown, "christmas-and-new-year/new-year"]);
  expect(container.querySelector(".seasonal-atmosphere")).toBeTruthy();
  expect(getByRole("textbox")).toBe(composer);

  // Both stages are still fading.
  unmount();
  expect(observedCount()).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

describe("hand-over", () => {
  // themeLoader.test.ts covers what happens until an occasion has arrived.
  beforeEach(async () => {
    for (const id of ["valentines", "sakura", "halloween"] as const) {
      selectOccasion({ id, stage: "celebration" });
    }
    await loaded();
    selectOccasion(null);
  });

  /** The occasions on the chat rim, first the one that came first. */
  function rim() {
    const slot = document.querySelector('[data-seasonal-slot="chat-rim"]');
    return [...(slot?.children ?? [])].map((art) => {
      // The class names of a theme start with a prefix of its own.
      const own = [...(art.firstElementChild?.classList ?? [])].find(
        (name) => !name.startsWith("kit-"),
      );
      const prefix = own?.split("-")[0];
      const fade = art.getAttribute("data-seasonal-fade");
      return fade ? `${prefix} ${fade}` : prefix;
    });
  }

  it("fades the old art out and the new art in, in the same place", () => {
    choose("valentines");
    const { container } = render(<Surfaces />);
    const place = container.querySelector('[data-seasonal-slot="chat-rim"]');
    act(() => choose("sakura"));
    expect(rim()).toEqual(["valentines out", "sakura in"]);
    for (const selector of [".seasonal-atmosphere", ".seasonal-surface-art"]) {
      const layers = [...container.querySelectorAll<HTMLElement>(selector)];
      const leaving = layers.filter(
        ({ dataset }) => dataset.seasonalFade === "out",
      );
      expect(leaving).toHaveLength(layers.length / 2);
    }
    advance(FADE_OUT_MS - 1);
    expect(rim()).toEqual(["valentines out", "sakura in"]);
    advance(1);
    expect(rim()).toEqual(["sakura in"]);
    expect(container.querySelector('[data-seasonal-slot="chat-rim"]')).toBe(
      place,
    );
  });

  it("ends on the last choice when somebody switches fast", () => {
    choose("valentines");
    render(<Surfaces />);
    act(() => choose("sakura"));
    advance(100);
    act(() => choose("halloween"));
    advance(100);
    act(() => choose("valentines"));
    // The first art had not left yet, so it only comes back.
    expect(rim()).toEqual(["valentines in", "sakura out", "halloween out"]);
    act(() => choose("sakura"));
    expect(rim()).toEqual(["valentines out", "sakura in", "halloween out"]);
    advance(FADE_OUT_MS);
    expect(rim()).toEqual(["sakura in"]);
    expect(document.querySelector("[data-seasonal-fade=out]")).toBeNull();
    // Only the countdown to the next scene is left.
    expect(vi.getTimerCount()).toBe(1);
  });

  it("keeps the last intensity while it fades out", () => {
    choose("valentines");
    const { container } = render(<Surfaces />);
    act(() => updateSeasonalPreferences({ intensity: 0.8 }));
    act(() => updateSeasonalPreferences({ intensity: 0 }));
    expect(rim()).toEqual(["valentines out"]);
    const art = container.querySelector<HTMLElement>(".seasonal-surface-art");
    expect(art?.style.getPropertyValue("--seasonal-intensity")).toBe("0.8");
  });

  it("swaps the art at once with reduced motion", () => {
    reduced = true;
    choose("valentines");
    render(<Surfaces />);
    act(() => choose("sakura"));
    expect(rim()).toEqual(["sakura in"]);
    act(() => updateSeasonalPreferences({ mode: "off" }));
    expect(document.querySelector("[class^=seasonal-]")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fades out the scene on screen when scenes are switched off", async () => {
    choose("valentines");
    render(<Surfaces />);
    const scene = middle(await scenesOf("valentines", "celebration"));
    advance(90_000);
    expect(playing()).toEqual([scene.id]);
    act(() => updateSeasonalPreferences({ rareScenes: false }));
    expect(playing()).toEqual([scene.id]);
    expect(document.querySelector("[data-seasonal-scene]")).toHaveAttribute(
      "data-seasonal-fade",
      "out",
    );
    expect(observedCount()).toBe(0);
    advance(FADE_OUT_MS);
    expect(playing()).toEqual([]);
    expect(document.querySelector(".seasonal-scene-anchor")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("scene countdown", () => {
  /** With a random value of 0.5, [1, 2] minutes sample a 90,000ms delay. */
  async function mountComposers() {
    choose("winter-wonderland");
    const view = (names: readonly string[]) => (
      <SeasonalVisualRuntime>
        {names.map((name) => (
          <section key={name} aria-label={name}>
            <SeasonalOrnament slot="composer" />
          </section>
        ))}
      </SeasonalVisualRuntime>
    );
    const { getByRole, rerender, unmount } = await renderLoaded(
      view(["A", "B"]),
    );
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
        advance(ms - now);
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
      /** The composer with a scene. */
      stage: () =>
        [...document.querySelectorAll(".seasonal-scene-anchor:not(:empty)")]
          .map((node) => node.closest("section")?.getAttribute("aria-label"))
          .join(),
    };
  }

  type Composers = Awaited<ReturnType<typeof mountComposers>>;

  /** No scene one millisecond before `ms`, one scene in `name` at `ms`. */
  function expectStart({ at, stage }: Composers, ms: number, name: string) {
    at(ms - 1);
    expect(stage()).toBe("");
    expect(vi.getTimerCount()).toBe(1);
    at(ms);
    expect(stage()).toBe(name);
    expect(vi.getTimerCount()).toBe(1);
  }

  it("resumes the exact delay after the document was hidden", async () => {
    const composers = await mountComposers();
    composers.at(40_000);
    composers.document(true);
    expect(vi.getTimerCount()).toBe(0);
    composers.at(340_000);
    composers.document(false);
    expectStart(composers, 390_000, "A");
  });

  it("pauses while the only composer is cut off", async () => {
    const composers = await mountComposers();
    composers.show("A");
    composers.at(40_000);
    composers.ratio("A", 0.94);
    expect(vi.getTimerCount()).toBe(0);
    composers.at(91_000);
    composers.ratio("A", 0.95);
    expectStart(composers, 141_000, "A");
  });

  it("pauses while CSS hides the only composer in place", async () => {
    const composers = await mountComposers();
    composers.show("A");
    composers.at(40_000);
    composers.css("A", false);
    expect(vi.getTimerCount()).toBe(0);
    composers.at(91_000);
    composers.css("A", true);
    expectStart(composers, 141_000, "A");
  });

  it("keeps a due scene waiting when eligibility was lost without a signal", async () => {
    const composers = await mountComposers();
    composers.show("A");
    composers.at(40_000);
    composers.css("A", false, false);
    composers.at(500_000);
    expect(composers.stage()).toBe("");
    expect(vi.getTimerCount()).toBe(0);
    const draws = vi.mocked(Math.random).mock.calls.length;
    composers.css("A", true);
    composers.at(500_001);
    expect(composers.stage()).toBe("A");
    // Only the choice of scene is random; the delay was not drawn again.
    expect(vi.mocked(Math.random).mock.calls.length).toBe(draws + 1);
  });

  it("starts counting when the first composer appears", async () => {
    const composers = await mountComposers();
    composers.show();
    composers.document(true);
    composers.document(false);
    expect(vi.getTimerCount()).toBe(0);
    composers.at(91_000);
    composers.show("A");
    expectStart(composers, 181_000, "A");
  });

  it("keeps one countdown while another composer stays usable", async () => {
    const composers = await mountComposers();
    composers.at(40_000);
    composers.ratio("A", 0.94);
    expectStart(composers, 90_000, "B");
  });

  it("waits for a delayed observer report with one millisecond left", async () => {
    const composers = await mountComposers();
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
  ])("releases a playing scene at once when its composer %s", async (_, lose) => {
    const composers = await mountComposers();
    composers.ratio("B", 0);
    expectStart(composers, 90_000, "A");
    composers.at(91_000);
    lose(composers);
    expect(composers.stage()).toBe("");
    expect(vi.getTimerCount()).toBe(0);
    composers.at(92_000);
    composers.ratio("B", 1);
    expectStart(composers, 182_000, "B");
    composers.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts one next delay at once when another composer is usable", async () => {
    const composers = await mountComposers();
    expectStart(composers, 90_000, "A");
    composers.at(91_000);
    composers.show("B");
    expectStart(composers, 181_000, "B");
  });

  it("never repeats a scene back to back", async () => {
    render(<Surfaces />);
    act(() => choose("winter-wonderland"));
    await loaded();
    const scenes = await scenesOf("winter-wonderland", "celebration");
    let previous: string | undefined;
    for (const random of [0, 0.9, 0.2, 0.6, 0.99, 0, 0.5, 0.4, 0.7, 0.1]) {
      vi.mocked(Math.random).mockReturnValue(random);
      while (!playing().length) advance(1_000);
      const [id] = playing();
      expect(id).not.toBe(previous);
      previous = id;
      const scene = scenes.find((candidate) => candidate.id === id);
      if (!scene) throw new Error(`${id} is no winter scene`);
      advance(scene.durationMs);
      expect(playing()).toEqual([]);
    }
  });

  it("puts every scene in an envelope of its own length", async () => {
    const composers = await mountComposers();
    const scene = middle(await scenesOf("winter-wonderland", "celebration"));
    expectStart(composers, 90_000, "A");
    const envelope = composers.anchor("A").firstElementChild as HTMLElement;
    expect(envelope).toHaveClass("seasonal-scene");
    expect(envelope.dataset.seasonalScene).toBe(scene.id);
    expect(envelope.style.getPropertyValue("--seasonal-scene-duration")).toBe(
      `${scene.durationMs}ms`,
    );
    // Two animations of the opacity could not run on the compositor.
    expect(getComputedStyle(envelope).animation).toBe(
      "seasonal-scene var(--seasonal-scene-duration) ease-in-out both",
    );
  });
});
