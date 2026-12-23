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
    const eligible = new Set<HTMLSpanElement>();
    const registered = ledges.nodes;
    let timer: number | undefined;
    let due = 0;
    let remaining = randomDelay();
    let playing: HTMLSpanElement | undefined;
    let intersection: IntersectionObserver | undefined;

    function randomDelay() {
      return (minMinutes + Math.random() * (maxMinutes - minMinutes)) * 60_000;
    }

    function schedule() {
      due = performance.now() + remaining;
      timer = window.setTimeout(startScene, remaining);
    }

    function finishScene() {
      playing = undefined;
      setActive(undefined);
      remaining = randomDelay();
      schedule();
    }

    function startScene() {
      timer = undefined;
      if (document.hidden || motion.matches) {
        remaining = randomDelay();
        sync();
        return;
      }
      const anchor = [...eligible].find(
        (node) =>
          registered.has(node) &&
          node.checkVisibility({ visibilityProperty: true }),
      );
      if (!anchor) {
        remaining = randomDelay();
        schedule();
        return;
      }
      const alternatives = scenes.filter(
        (scene) => scene.id !== lastScene.current,
      );
      const pool = alternatives.length ? alternatives : scenes;
      const scene = pool[Math.floor(Math.random() * pool.length)];
      lastScene.current = scene.id;
      playing = anchor;
      setActive({ scene, anchor });
      timer = window.setTimeout(finishScene, scene.durationMs);
    }

    function pause() {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        remaining = playing
          ? randomDelay()
          : Math.max(0, due - performance.now());
        timer = undefined;
      }
      intersection?.disconnect();
      intersection = undefined;
      ledges.observer = undefined;
      eligible.clear();
    }

    function sync() {
      if (document.hidden || motion.matches) {
        pause();
        if (playing) {
          playing = undefined;
          setActive(undefined);
        }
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
                eligible.add(anchor);
              } else {
                eligible.delete(anchor);
                if (playing === anchor) setActive(undefined);
              }
            }
          },
          { threshold: 0.95 },
        );
        intersection = nextObserver;
        ledges.observer = intersection;
        for (const anchor of registered) intersection.observe(anchor);
        schedule();
      }
    }

    ledges.forget = (node) => {
      eligible.delete(node);
      if (playing === node) setActive(undefined);
    };
    setActive(undefined);
    sync();
    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);
    return () => {
      pause();
      ledges.forget = undefined;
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
  slot,
}: {
  slot: Exclude<SeasonalSlot, "toast">;
}) {
  const context = useContext(VisualContext);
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
    ? context?.visuals.ornaments?.[slot]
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
      {ledges && <span className="seasonal-scene-anchor" ref={register} />}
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
  const Art = preferences.surfaceDecoration
    ? visuals?.ornaments?.toast
    : undefined;
  const paused = useDecorationPaused(Boolean(Art));
  return Art ? (
    <span
      aria-hidden="true"
      className="seasonal-ornament"
      data-seasonal-slot="toast"
      style={decorationStyle(preferences.intensity, paused)}
    >
      <Art intensity={preferences.intensity} />
    </span>
  ) : null;
}
