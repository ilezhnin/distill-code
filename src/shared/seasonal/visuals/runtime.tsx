import {
  createContext,
  memo,
  type CSSProperties,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { type SeasonalEventId, useSeasonalThemes } from "..";
import { bloom } from "./events/bloom";
import { light } from "./events/light";
import { nature } from "./events/nature";
import { play } from "./events/play";
import { sky } from "./events/sky";
import { studio } from "./events/studio";
import { halloween } from "./halloween";
import { sakura } from "./sakura";
import type {
  SeasonalScene,
  SeasonalSlot,
  SeasonalVisualTheme,
  SeasonalVisuals,
} from "./theme";
import { christmasAndNewYear, winterWonderland } from "./winter";
import "./seasonal.css";

const themes: Readonly<Record<SeasonalEventId, SeasonalVisualTheme>> = {
  "winter-wonderland": winterWonderland,
  "christmas-and-new-year": christmasAndNewYear,
  halloween,
  sakura,
  ...bloom,
  ...sky,
  ...light,
  ...nature,
  ...play,
  ...studio,
};

/** The plain slot that stands in for a placement a theme does not draw. */
const plainSlots: Readonly<Partial<Record<SeasonalSlot, SeasonalSlot>>> = {
  "sidebar-rim": "ledge",
  "chat-hang": "ledge",
  "toast-rim": "toast",
};

function resolveOrnament(
  visuals: SeasonalVisuals | undefined,
  requested: SeasonalSlot,
) {
  const slot = visuals?.ornaments?.[requested]
    ? requested
    : (plainSlots[requested] ?? requested);
  return { slot, Art: visuals?.ornaments?.[slot] };
}

function useVisualSelection() {
  const { current, preferences } = useSeasonalThemes();
  const resolve =
    current && preferences.intensity > 0 ? themes[current.id] : undefined;
  const stage = current?.stage;
  const visuals = useMemo(
    () => (stage && resolve ? resolve(stage) : undefined),
    [stage, resolve],
  );
  return { current, visuals, preferences };
}

interface Ledges {
  nodes: Set<HTMLSpanElement>;
  observer?: IntersectionObserver;
  forget?: (node: HTMLSpanElement) => void;
  /** Re-reads CSS visibility, which an intersection observer does not report. */
  recheck?: () => void;
}

const VisualContext = createContext<{
  visuals: SeasonalVisuals;
  intensity: number;
  atmosphere: boolean;
  surface: boolean;
  avatar: boolean;
  ledges?: Ledges;
  paused: boolean;
} | null>(null);

const SceneDirector = memo(function SceneDirector({
  scenes,
  minMinutes,
  maxMinutes,
  intensity,
  ledges,
}: {
  scenes: readonly SeasonalScene[];
  minMinutes: number;
  maxMinutes: number;
  intensity: number;
  ledges: Ledges;
}) {
  const [active, setActive] = useState<{
    scene: SeasonalScene;
    anchor: HTMLSpanElement;
  }>();
  const lastScene = useRef<string>(undefined);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const registered = ledges.nodes;
    const inView = new Set<HTMLSpanElement>();
    let intersection: IntersectionObserver | undefined;
    // One countdown serves every composer. It runs only while at least one of
    // them can show a scene and otherwise keeps the exact delay left.
    let remaining = randomDelay();
    let due = 0;
    let countdown: number | undefined;
    let finish: number | undefined;
    let playing: HTMLSpanElement | undefined;

    function randomDelay() {
      return (minMinutes + Math.random() * (maxMinutes - minMinutes)) * 60_000;
    }

    function isUsable(node: HTMLSpanElement) {
      return (
        inView.has(node) && node.checkVisibility({ visibilityProperty: true })
      );
    }

    function holdCountdown() {
      if (countdown === undefined) return;
      window.clearTimeout(countdown);
      countdown = undefined;
      remaining = Math.max(0, due - performance.now());
    }

    function endScene() {
      window.clearTimeout(finish);
      finish = undefined;
      playing = undefined;
      setActive(undefined);
      remaining = randomDelay();
    }

    function update() {
      if (playing) {
        if (isUsable(playing)) return;
        endScene();
      }
      if (![...inView].some(isUsable)) {
        holdCountdown();
      } else if (countdown === undefined) {
        due = performance.now() + remaining;
        countdown = window.setTimeout(startScene, remaining);
      }
    }

    function finishScene() {
      endScene();
      update();
    }

    function startScene() {
      countdown = undefined;
      remaining = 0;
      const anchor = [...inView].find(isUsable);
      // The scene stays due until a composer can show it.
      if (!anchor) return;
      const alternatives = scenes.filter(
        (scene) => scene.id !== lastScene.current,
      );
      const pool = alternatives.length ? alternatives : scenes;
      const scene = pool[Math.floor(Math.random() * pool.length)];
      lastScene.current = scene.id;
      playing = anchor;
      setActive({ scene, anchor });
      finish = window.setTimeout(finishScene, scene.durationMs);
    }

    function disconnect() {
      intersection?.disconnect();
      intersection = undefined;
      ledges.observer = undefined;
      inView.clear();
      update();
    }

    function sync() {
      if (document.hidden || motion.matches) {
        disconnect();
      } else if (!intersection) {
        const nextObserver = new IntersectionObserver(
          (entries) => {
            if (intersection !== nextObserver) return;
            for (const entry of entries) {
              const anchor = entry.target as HTMLSpanElement;
              if (
                registered.has(anchor) &&
                entry.isIntersecting &&
                entry.intersectionRatio >= 0.95
              ) {
                inView.add(anchor);
              } else {
                inView.delete(anchor);
              }
            }
            update();
          },
          { threshold: 0.95 },
        );
        intersection = nextObserver;
        ledges.observer = intersection;
        for (const anchor of registered) intersection.observe(anchor);
      }
    }

    ledges.forget = (node) => {
      inView.delete(node);
      update();
    };
    ledges.recheck = update;
    sync();
    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);
    return () => {
      disconnect();
      ledges.forget = undefined;
      ledges.recheck = undefined;
      document.removeEventListener("visibilitychange", sync);
      motion.removeEventListener("change", sync);
    };
  }, [ledges, scenes, minMinutes, maxMinutes]);

  const Art = active?.scene.Art;
  return Art && active
    ? createPortal(<Art intensity={intensity} />, active.anchor)
    : null;
});

export function SeasonalVisualRuntime({ children }: { children: ReactNode }) {
  const { current, visuals, preferences } = useVisualSelection();
  const {
    intensity,
    atmosphere,
    surfaceDecoration,
    avatarDecoration,
    rareScenes,
  } = preferences;
  const scenes =
    rareScenes && visuals?.scenes?.length ? visuals.scenes : undefined;
  const ledges = useMemo<Ledges>(() => ({ nodes: new Set() }), []);
  const [minMinutes, maxMinutes] = preferences.frequencyMinutes;
  const animated = Boolean(visuals && (atmosphere || surfaceDecoration));
  const paused = useDecorationPaused(animated);

  const context = useMemo(
    () =>
      visuals
        ? {
            visuals,
            intensity,
            atmosphere,
            surface: surfaceDecoration,
            avatar: avatarDecoration,
            paused,
            ledges: scenes ? ledges : undefined,
          }
        : null,
    [
      visuals,
      intensity,
      atmosphere,
      surfaceDecoration,
      avatarDecoration,
      paused,
      scenes,
      ledges,
    ],
  );

  return (
    <VisualContext.Provider value={context}>
      {children}
      {scenes && current && (
        <SceneDirector
          key={`${current.id}/${current.stage}`}
          scenes={scenes}
          minMinutes={minMinutes}
          maxMinutes={maxMinutes}
          intensity={intensity}
          ledges={ledges}
        />
      )}
    </VisualContext.Provider>
  );
}

function useDecorationPaused(enabled: boolean) {
  const [paused, setPaused] = useState(() => document.hidden);
  useEffect(() => {
    if (!enabled) return;
    const sync = () => setPaused(document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [enabled]);
  return paused;
}

function decorationStyle(intensity: number, paused = false): CSSProperties {
  return {
    "--seasonal-intensity": intensity,
    "--seasonal-play-state": paused ? "paused" : "running",
  } as CSSProperties;
}

export const SeasonalAtmosphere = memo(function SeasonalAtmosphere({
  chat = false,
}: {
  chat?: boolean;
}) {
  const context = useContext(VisualContext);
  const Art = context?.visuals.Atmosphere;
  if (!context?.atmosphere || !Art) return null;
  return (
    <span
      aria-hidden="true"
      className="seasonal-atmosphere"
      data-seasonal-chat-atmosphere={chat ? "" : undefined}
      style={decorationStyle(context.intensity, context.paused)}
    >
      <Art intensity={context.intensity} />
    </span>
  );
});

export const SeasonalOrnament = memo(function SeasonalOrnament({
  slot: requested,
}: {
  slot: Exclude<SeasonalSlot, "toast" | "toast-rim" | "toast-emblem">;
}) {
  const context = useContext(VisualContext);
  const { slot, Art: slotArt } = resolveOrnament(context?.visuals, requested);
  const ledges = slot === "composer" ? context?.ledges : undefined;
  const register = useCallback(
    (node: HTMLSpanElement | null) => {
      if (!node || !ledges) return;
      ledges.nodes.add(node);
      ledges.observer?.observe(node);
      return () => {
        ledges.observer?.unobserve(node);
        ledges.nodes.delete(node);
        ledges.forget?.(node);
      };
    },
    [ledges],
  );
  const Art = (slot === "avatar" ? context?.avatar : context?.surface)
    ? slotArt
    : undefined;
  if (!context || (!Art && !ledges)) return null;
  const ornament = (
    <span
      aria-hidden="true"
      className="seasonal-ornament"
      data-seasonal-slot={slot}
      style={decorationStyle(context.intensity, context.paused)}
    >
      {Art && (
        <span className="seasonal-surface-art">
          <Art intensity={context.intensity} />
        </span>
      )}
      {ledges && (
        <span
          className="seasonal-scene-anchor"
          ref={register}
          onTransitionEnd={() => ledges.recheck?.()}
        />
      )}
    </span>
  );
  return slot === "composer" ? (
    <span className="seasonal-composer-ledge">{ornament}</span>
  ) : (
    ornament
  );
});

/** Sonner renders the action outside AppShellLayout's React tree. */
export function SeasonalToastOrnament() {
  const { visuals, preferences } = useVisualSelection();
  const decorated = preferences.surfaceDecoration ? visuals : undefined;
  const paused = useDecorationPaused(Boolean(decorated));
  return (["toast-rim", "toast-emblem"] as const).map((requested) => {
    const { slot, Art } = resolveOrnament(decorated, requested);
    return Art ? (
      <span
        key={requested}
        aria-hidden="true"
        className="seasonal-ornament"
        data-seasonal-slot={slot}
        style={decorationStyle(preferences.intensity, paused)}
      >
        <Art intensity={preferences.intensity} />
      </span>
    ) : null;
  });
}
