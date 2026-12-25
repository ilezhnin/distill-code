import {
  type ComponentType,
  createContext,
  type CSSProperties,
  memo,
  type ReactNode,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { scheduleAfterNextPaint } from "@/app/lib/scheduleAfterNextPaint";
import { cn } from "@/shared/lib/cn";
import type {
  SeasonalArtProps,
  SeasonalAtmosphereProps,
  SeasonalScene,
  SeasonalSlot,
  SeasonalVisuals,
} from "./theme";
import { useSeasonalLook } from "./themeLoader";
import "./seasonal.css";

/** How long old art fades out. seasonal.css has the same number. */
const FADE_OUT_MS = 250;

/** One theme's art, or its scenes, in a place where another may still be. */
interface Layer<T> {
  readonly id: number;
  readonly value: T;
  readonly intensity: number;
  /** "in" for art that comes into a place already on screen. */
  readonly fade?: "in" | "out";
}

/** Fades the old value out and the new one in. Reduced motion swaps them. */
function handOver<T>(
  layers: readonly Layer<T>[],
  value: T | undefined,
  intensity: number,
): readonly Layer<T>[] {
  const current = layers.find(({ fade }) => fade !== "out");
  if (
    current?.value === value &&
    (!current || current.intensity === intensity)
  ) {
    return layers;
  }
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const next = layers
    .map((layer): Layer<T> => {
      if (layer.value !== value) return { ...layer, fade: "out" };
      // A quick change of mind brings back art that has not left yet.
      const fade = layer.fade === "out" ? "in" : layer.fade;
      return { ...layer, intensity, fade };
    })
    .filter(({ fade }) => fade !== "out" || !reduced);
  if (value !== undefined && !next.some((layer) => layer.value === value)) {
    const id = (layers.at(-1)?.id ?? 0) + 1;
    next.push({ id, value, intensity, fade: "in" });
  }
  return next;
}

function useHandOver<T>(value: T | undefined, intensity: number) {
  const [layers, setLayers] = useState<readonly Layer<T>[]>(() =>
    value === undefined ? [] : [{ id: 0, value, intensity }],
  );
  const next = handOver(layers, value, intensity);
  if (next !== layers) setLayers(next);
  const remove = useCallback(
    (id: number) => setLayers((all) => all.filter((layer) => layer.id !== id)),
    [],
  );
  return { layers: next, remove };
}

type HandOver<T> = ReturnType<typeof useHandOver<T>>;

/** Unmounts a layer once it has faded out. */
function useDeparture<T>(
  { id, fade }: Layer<T>,
  remove: HandOver<T>["remove"],
) {
  useEffect(() => {
    if (fade !== "out") return;
    const timer = window.setTimeout(() => remove(id), FADE_OUT_MS);
    return () => window.clearTimeout(timer);
  }, [id, fade, remove]);
}

/** What theme CSS reads on every layer. */
function decorationStyle(intensity: number, paused: boolean): CSSProperties {
  return {
    "--seasonal-intensity": intensity,
    "--seasonal-play-state": paused ? "paused" : "running",
  } as CSSProperties;
}

function FadingLayer<T>({
  layer,
  remove,
  paused,
  className,
  children,
  ...attributes
}: {
  layer: Layer<T>;
  remove: HandOver<T>["remove"];
  paused: boolean;
  className: string;
  children: ReactNode;
}) {
  useDeparture(layer, remove);
  return (
    <span
      aria-hidden="true"
      className={cn("seasonal-layer", className)}
      data-seasonal-fade={layer.fade}
      style={decorationStyle(layer.intensity, paused)}
      {...attributes}
    >
      {children}
    </span>
  );
}

interface Ledges {
  nodes: Set<HTMLSpanElement>;
  observer?: IntersectionObserver;
  forget?: (node: HTMLSpanElement) => void;
  /** Re-reads CSS visibility, which an intersection observer does not report. */
  recheck?: () => void;
}

interface Decoration {
  readonly visuals?: SeasonalVisuals;
  readonly intensity: number;
  readonly atmosphere: boolean;
  readonly surface: boolean;
  readonly avatar: boolean;
  /** Present while scenes can play and while the last one fades out. */
  readonly ledges?: Ledges;
  readonly paused: boolean;
}

const VisualContext = createContext<Decoration>({
  intensity: 0,
  atmosphere: false,
  surface: false,
  avatar: false,
  paused: false,
});

const SceneDirector = memo(function SceneDirector({
  layer,
  remove,
  minMinutes,
  maxMinutes,
  ledges,
  paused,
}: {
  layer: Layer<readonly SeasonalScene[]>;
  remove: HandOver<readonly SeasonalScene[]>["remove"];
  minMinutes: number;
  maxMinutes: number;
  ledges: Ledges;
  paused: boolean;
}) {
  const { value: scenes, intensity, fade } = layer;
  const leaving = fade === "out";
  const [active, setActive] = useState<{
    scene: SeasonalScene;
    anchor: HTMLSpanElement;
  }>();
  const lastScene = useRef<string>(undefined);
  useDeparture(layer, remove);

  useEffect(() => {
    // A director that leaves keeps only the scene on screen, which fades out.
    if (leaving) return;
    setActive(undefined);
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
      window.clearTimeout(finish);
      playing = undefined;
      disconnect();
      ledges.forget = undefined;
      ledges.recheck = undefined;
      document.removeEventListener("visibilitychange", sync);
      motion.removeEventListener("change", sync);
    };
  }, [leaving, ledges, scenes, minMinutes, maxMinutes]);

  if (!active) return null;
  const { id, durationMs, Art } = active.scene;
  return createPortal(
    <span
      className="seasonal-layer seasonal-scene"
      data-seasonal-scene={id}
      data-seasonal-fade={leaving ? "out" : undefined}
      style={
        {
          ...decorationStyle(intensity, paused),
          "--seasonal-scene-duration": `${durationMs}ms`,
        } as CSSProperties
      }
    >
      <Art intensity={intensity} />
    </span>,
    active.anchor,
  );
});

export function SeasonalVisualRuntime({ children }: { children: ReactNode }) {
  const { visuals, preferences } = useSeasonalLook();
  const {
    intensity,
    atmosphere,
    surfaceDecoration,
    avatarDecoration,
    rareScenes,
  } = preferences;
  const directors = useHandOver(
    rareScenes && visuals?.scenes?.length ? visuals.scenes : undefined,
    intensity,
  );
  const directed = directors.layers.length > 0;
  const ledges = useMemo<Ledges>(() => ({ nodes: new Set() }), []);
  const [minMinutes, maxMinutes] = preferences.frequencyMinutes;
  const paused = useDecorationPaused(Boolean(visuals));

  const context = useMemo(
    () => ({
      visuals,
      intensity,
      atmosphere,
      surface: surfaceDecoration,
      avatar: avatarDecoration,
      paused,
      ledges: directed ? ledges : undefined,
    }),
    [
      visuals,
      intensity,
      atmosphere,
      surfaceDecoration,
      avatarDecoration,
      paused,
      directed,
      ledges,
    ],
  );

  return (
    <VisualContext.Provider value={context}>
      {children}
      {directors.layers.map((layer) => (
        <SceneDirector
          key={layer.id}
          layer={layer}
          remove={directors.remove}
          minMinutes={minMinutes}
          maxMinutes={maxMinutes}
          ledges={ledges}
          paused={paused}
        />
      ))}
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

/** What the shell shows over its backdrop: Home leaves it free, other pages put
 * text on it, and a chat covers it with its panel. */
export type SeasonalShellView = "home" | "page" | "chat";

/** Art renders again for a new intensity, never for what changes around it. */
const Picture = memo(function Picture({
  art: Art,
  ...props
}: SeasonalAtmosphereProps & { art: ComponentType<SeasonalAtmosphereProps> }) {
  return <Art {...props} />;
});
const Trim = memo(function Trim({
  art: Art,
  ...props
}: SeasonalArtProps & { art: ComponentType<SeasonalArtProps> }) {
  return <Art {...props} />;
});

/** The art behind the whole app. */
export const SeasonalAtmosphere = memo(function SeasonalAtmosphere({
  view,
}: {
  view: SeasonalShellView;
}) {
  const { visuals, atmosphere, intensity, paused } = useContext(VisualContext);
  const { layers, remove } = useHandOver(
    atmosphere ? visuals?.Atmosphere : undefined,
    intensity,
  );
  return layers.map((layer) => (
    <FadingLayer
      key={layer.id}
      layer={layer}
      remove={remove}
      paused={paused}
      className="seasonal-atmosphere"
      data-seasonal-shell={view}
    >
      <Picture
        art={layer.value}
        intensity={layer.intensity}
        placement="shell"
      />
    </FadingLayer>
  ));
});

/** The art behind the text of the open chat. It belongs to the shell and lies under
 * the chat's panel, so another chat only changes the text over it. A chat that opens
 * shows its text first: drawing the art takes longer. */
export const SeasonalChatAtmosphere = memo(function SeasonalChatAtmosphere({
  open,
}: {
  open: boolean;
}) {
  const { visuals, atmosphere, intensity, paused } = useContext(VisualContext);
  const [shown, setShown] = useState(false);
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (!open) {
      setShown(false);
      return;
    }
    return scheduleAfterNextPaint(() =>
      startTransition(() => {
        setShown(true);
        setWanted(true);
      }),
    );
  }, [open]);
  const { layers, remove } = useHandOver(
    wanted && atmosphere ? visuals?.Atmosphere : undefined,
    intensity,
  );
  if (!layers.length) return null;
  return (
    <span aria-hidden="true" className="seasonal-chat-stage" hidden={!shown}>
      {layers.map((layer) => (
        <FadingLayer
          key={layer.id}
          layer={layer}
          remove={remove}
          paused={paused}
          className="seasonal-atmosphere"
          data-seasonal-chat-atmosphere=""
        >
          <Picture
            art={layer.value}
            intensity={layer.intensity}
            placement="chat"
          />
        </FadingLayer>
      ))}
    </span>
  );
});

/** The place of one ornament. It keeps its size until the last art has left. */
function Slot({
  slot,
  art: { layers, remove },
  paused,
  children,
}: {
  slot: SeasonalSlot;
  art: HandOver<ComponentType<SeasonalArtProps>>;
  paused: boolean;
  children?: ReactNode;
}) {
  if (!layers.length && !children) return null;
  return (
    <span
      aria-hidden="true"
      className="seasonal-ornament"
      data-seasonal-slot={slot}
    >
      {layers.map((layer) => (
        <FadingLayer
          key={layer.id}
          layer={layer}
          remove={remove}
          paused={paused}
          className="seasonal-surface-art"
        >
          <Trim art={layer.value} intensity={layer.intensity} />
        </FadingLayer>
      ))}
      {children}
    </span>
  );
}

export const SeasonalOrnament = memo(function SeasonalOrnament({
  slot,
}: {
  slot: "sidebar-rim" | "chat-rim" | "chat-hang" | "composer" | "avatar";
}) {
  const { visuals, intensity, surface, avatar, paused, ledges } =
    useContext(VisualContext);
  const ornaments = (slot === "avatar" ? avatar : surface)
    ? visuals?.ornaments
    : undefined;
  const composer = slot === "composer";
  const art = useHandOver(ornaments?.[slot], intensity);
  const hang = useHandOver(
    composer ? ornaments?.["composer-hang"] : undefined,
    intensity,
  );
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

  if (!composer) return <Slot slot={slot} art={art} paused={paused} />;
  if (!art.layers.length && !hang.layers.length && !ledges) return null;
  return (
    <span className="seasonal-composer-ledge">
      <Slot slot="composer-hang" art={hang} paused={paused} />
      <Slot slot="composer" art={art} paused={paused}>
        {ledges && (
          <span
            className="seasonal-scene-anchor"
            ref={register}
            onTransitionEnd={() => ledges.recheck?.()}
          />
        )}
      </Slot>
    </span>
  );
});

/** Sonner renders the action outside AppShellLayout's React tree. */
export function SeasonalToastOrnament() {
  const { visuals, preferences } = useSeasonalLook();
  const { surfaceDecoration, intensity } = preferences;
  const ornaments = surfaceDecoration ? visuals?.ornaments : undefined;
  const paused = useDecorationPaused(Boolean(ornaments));
  const card = useHandOver(ornaments?.["toast-card"], intensity);
  const rim = useHandOver(ornaments?.["toast-rim"], intensity);
  const emblem = useHandOver(ornaments?.["toast-emblem"], intensity);
  return (
    <>
      <Slot slot="toast-card" art={card} paused={paused} />
      <Slot slot="toast-rim" art={rim} paused={paused} />
      <Slot slot="toast-emblem" art={emblem} paused={paused} />
    </>
  );
}
