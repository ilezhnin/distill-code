import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Play, Square } from "lucide-react";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Spinner } from "@/shared/ui/spinner";
import {
  invokePluginAction,
  type PluginInfo,
  type PluginPreviewDescriptor,
  type PluginSettingValue,
} from "../api/plugins";
import { pluginErrorText } from "../stores/pluginStore";
import { useLasting, WAIT_SHOWN_AFTER_MS } from "./usePluginOptions";

/** A preview's button is given back this long after the sound should end. */
const PREVIEW_SLACK_MS = 250;
/** No preview is shown as playing for longer, whatever its length is said to be. */
const PREVIEW_LIMIT_MS = 32_250;

/** The command that plays a preview, and its argument for what is played. */
interface PreviewSource {
  command: string;
  arg: string;
}

/** One button that plays something. */
interface PreviewPlace {
  /** The item or the setting it stands at. */
  group: string;
  /** What it plays, as the plugin knows it. */
  entry: string;
  /** It stands at the item itself, not at the entry inside it. */
  onItem?: boolean;
}

interface PreviewRun extends PreviewPlace {
  command: string;
  sessionId: string;
  timerId: ReturnType<typeof setTimeout> | null;
}

interface PreviewState extends PreviewPlace {
  phase: "starting" | "playing" | "failed";
  message?: string;
}

/** How a descriptor has previews played, when it says so in full. */
export function previewSourceOf({
  previewCommand: command,
  previewArg: arg,
}: PluginPreviewDescriptor): PreviewSource | null {
  return command && arg ? { command, arg } : null;
}

const isAt = (one: PreviewPlace, other: PreviewPlace) =>
  one.group === other.group &&
  one.entry === other.entry &&
  Boolean(one.onItem) === Boolean(other.onItem);

/**
 * The one preview that may play on a page. Starting another stops the first,
 * and leaving the page or a new activation stops it as well, even while it is
 * only starting.
 */
export function usePluginPreview(plugin: PluginInfo, sessionId: string) {
  const { t } = useTranslation("plugins");
  const failed = t("preview.failed");
  const [state, setState] = useState<PreviewState | null>(null);
  const live = useRef<PreviewRun | null>(null);
  /** The last stop. It names no entry, so it must be over before a start. */
  const stopping = useRef<Promise<unknown>>(Promise.resolve());
  const { id: pluginId, activationId, version } = plugin;

  /** Takes the running preview off, so that its late answer finds no one. */
  const release = useCallback(() => {
    const run = live.current;
    if (run?.timerId) clearTimeout(run.timerId);
    live.current = null;
    return run;
  }, []);
  const send = useCallback(
    (run: PreviewRun, args: Record<string, PluginSettingValue>) =>
      invokePluginAction({
        pluginId,
        actionId: run.command,
        sessionId: run.sessionId,
        args,
      }),
    [pluginId],
  );
  const halt = useCallback(
    (run: PreviewRun) => {
      const sent = send(run, { action: "stop" });
      // A failed one is no reason to wait: a start replaces what plays.
      stopping.current = sent.catch(() => undefined);
      return sent;
    },
    [send],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: another activation ends what the last one plays
  useEffect(
    () => () => {
      const run = release();
      setState(null);
      // There is no one left to tell of a failure.
      if (run) void halt(run).catch(() => undefined);
    },
    [activationId, version, release, halt],
  );

  const stop = useCallback(async () => {
    const run = release();
    if (!run) return;
    setState(null);
    try {
      await halt(run);
    } catch (error) {
      if (live.current) return;
      const { group, entry, onItem } = run;
      const message = pluginErrorText(error) ?? failed;
      setState({ group, entry, onItem, phase: "failed", message });
    }
  }, [release, halt, failed]);

  /** Stops what plays now, when it is one of these. */
  const stopIf = useCallback(
    async (isOne: (place: PreviewPlace) => boolean) => {
      if (live.current && isOne(live.current)) await stop();
    },
    [stop],
  );

  const play = async ({ command, arg }: PreviewSource, place: PreviewPlace) => {
    const before = release();
    const run: PreviewRun = { ...place, command, sessionId, timerId: null };
    live.current = run;
    setState({ ...place, phase: "starting" });
    if (before) void halt(before).catch(() => undefined);
    await stopping.current;
    if (live.current !== run) return;
    try {
      const answer = await send(run, { [arg]: place.entry, action: "play" });
      if (live.current !== run) return;
      const { playing, durationMs } = (answer ?? {}) as Record<string, unknown>;
      if (playing !== true) throw new Error(failed);
      const length =
        typeof durationMs === "number" && durationMs >= 0
          ? durationMs + PREVIEW_SLACK_MS
          : PREVIEW_LIMIT_MS;
      run.timerId = setTimeout(
        () => {
          if (live.current !== run) return;
          release();
          setState(null);
        },
        Math.min(length, PREVIEW_LIMIT_MS),
      );
      setState({ ...place, phase: "playing" });
    } catch (error) {
      if (live.current !== run) return;
      release();
      const message = pluginErrorText(error) ?? failed;
      setState({ ...place, phase: "failed", message });
    }
  };

  return { state, play, stop, stopIf };
}

export type PluginPreview = ReturnType<typeof usePluginPreview>;

/** What a button needs to play one thing, and its notice to speak of it. */
export interface PreviewOf {
  preview: PluginPreview;
  source: PreviewSource;
  place: PreviewPlace;
  /** What it plays, in words. */
  label: string;
}

/**
 * Plays one thing and stops it again, also while it is only starting. What
 * plays ends with its button, so that there is always a way to stop it.
 */
export function PluginPreviewButton({
  preview,
  source,
  place,
  label,
  size,
}: PreviewOf & { size: "sm" | "xs" | "icon-xs" }) {
  const { t } = useTranslation("plugins");
  const { group, entry, onItem } = place;
  const { state, stopIf } = preview;
  useEffect(
    () => () => void stopIf((run) => isAt(run, { group, entry, onItem })),
    [stopIf, group, entry, onItem],
  );
  const active =
    state !== null && state.phase !== "failed" && isAt(state, place);
  const name = active ? t("preview.stop") : t("preview.play", { label });
  const icon = active ? (
    <Square className="fill-current" />
  ) : (
    <Play className="fill-current" />
  );
  const words = size !== "icon-xs";
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      leftIcon={words ? icon : undefined}
      aria-pressed={active}
      aria-label={name}
      title={name}
      onClick={() =>
        void (active ? preview.stop() : preview.play(source, place))
      }
    >
      {words ? t(active ? "preview.stopShort" : "preview.playShort") : icon}
    </Button>
  );
}

/** Why there is no sound yet, or none at all. */
export function PluginPreviewNotice({
  preview: { state },
  place,
  className,
}: PreviewOf & { className?: string }) {
  const { t } = useTranslation("plugins");
  const mine = state !== null && isAt(state, place) ? state : null;
  const waiting = useLasting(mine?.phase === "starting", WAIT_SHOWN_AFTER_MS);
  if (mine?.phase === "failed") {
    return (
      <p role="alert" className={cn("text-xs text-destructive", className)}>
        {mine.message}
      </p>
    );
  }
  if (!waiting) return null;
  return (
    <p
      role="status"
      className={cn(
        "flex items-center gap-2 text-xs text-muted-foreground",
        className,
      )}
    >
      <Spinner decorative className="size-3.5" />
      {t("preview.starting")}
    </p>
  );
}
