import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { Infinity as InfinityIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/shared/lib/cn";
import { ComposerActionButton } from "@/shared/ui/composer-action-button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { Switch } from "@/shared/ui/switch";
import type { ChatSessionReasoningEffortConfig } from "../stores/chatSessionStore";
import type { SessionRunSettingsNotice } from "../lib/sessionRunSettings";
import {
  hasSelectableReasoningEffort,
  isPersistentEffortId,
  isTopTierEffortId,
  resolvePersistentRestoreEffort,
  selectedReasoningEffortLabel,
  toSentenceCaseLabel,
  type EffectivePersistentMode,
} from "../lib/effectiveReasoningEffort";

interface ReasoningEffortPillProps {
  config?: ChatSessionReasoningEffortConfig;
  onSelect?: (value: string) => void;
  persistent?: EffectivePersistentMode;
  onTogglePersistent?: () => void;
  /**
   * Why the current model is not running at the chosen effort. Only an effort
   * notice with a stop in force renders here; the rest has no control to sit
   * under and is explained in the model picker.
   */
  notice?: SessionRunSettingsNotice | null;
  disabled?: boolean;
  triggerTabIndex?: number;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Compact composer pill exposing the session's reasoning-effort options as a
 * horizontal stop track (the Claude Code effort widget): one stop per option
 * in the order received, the selected stop rendered as a knob. Hidden when
 * the session offers fewer than two options; an "off" selection still shows
 * the pill so effort can be turned back up.
 */
export function ReasoningEffortPill({
  config,
  onSelect,
  persistent: externalPersistent,
  onTogglePersistent,
  notice = null,
  disabled = false,
  triggerTabIndex,
  open: controlledOpen,
  onOpenChange,
}: ReasoningEffortPillProps) {
  const { t } = useTranslation("chat");
  const persistentSwitchId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (nextOpen: boolean) => {
    if (controlledOpen === undefined) {
      setUncontrolledOpen(nextOpen);
    }
    onOpenChange?.(nextOpen);
  };

  if (!hasSelectableReasoningEffort(config)) {
    return null;
  }

  const inlinePersistentOption = config.options.find((option) =>
    isPersistentEffortId(option.id),
  );
  const scaleOptions = inlinePersistentOption
    ? config.options.filter((option) => !isPersistentEffortId(option.id))
    : config.options;
  const persistent: EffectivePersistentMode | undefined =
    externalPersistent ??
    (inlinePersistentOption
      ? {
          id: inlinePersistentOption.id,
          name: inlinePersistentOption.name,
          ...(inlinePersistentOption.description
            ? { description: inlinePersistentOption.description }
            : {}),
          enabled: isPersistentEffortId(config.currentValue),
        }
      : undefined);
  const persistentActive =
    persistent?.enabled ?? isPersistentEffortId(config.currentValue);

  const selectedIndex = persistentActive
    ? -1
    : scaleOptions.findIndex((option) => option.id === config.currentValue);
  const currentLabel = persistentActive
    ? toSentenceCaseLabel(persistent?.name ?? config.currentValue) ||
      t("toolbar.persistentMode")
    : selectedReasoningEffortLabel({ ...config, options: scaleOptions });
  // When the dedicated `∞ Persistent` pill sits beside this control, show
  // muted "Effort" on the trigger while Persistent is active so the toolbar
  // neither repeats "Persistent" twice nor shifts controls under the pointer.
  const triggerText =
    persistentActive && onTogglePersistent != null
      ? t("toolbar.effort")
      : currentLabel;
  // The top-tier stop is the reference widget's violet one; the theme has no
  // brand accent token, so the tint is explicit for both schemes.
  const ultracodeSelected =
    !persistentActive && isTopTierEffortId(config.currentValue);
  const headerAccented = ultracodeSelected || persistentActive;
  // How far the fill runs, as a share of the distance between the first and
  // last stop centres. A selection the config doesn't list (including
  // Persistent mode, which locks reasoning effort on the wire) leaves the rail
  // empty rather than guessing a position for it.
  const fillRatio =
    selectedIndex > 0 && scaleOptions.length > 1
      ? selectedIndex / (scaleOptions.length - 1)
      : 0;

  const optionLabel = (id: string) =>
    toSentenceCaseLabel(
      scaleOptions.find((option) => option.id === id)?.name ??
        (persistent?.id === id ? persistent.name : undefined) ??
        id,
    );
  // The chosen value is the INTENT the operator keeps across models; the track
  // shows the stop the model acknowledged, and this row says why they differ.
  const noticeText =
    notice?.kind === "effort" && notice.actual != null
      ? t("toolbar.effortUnavailable", {
          model: notice.modelName || t("toolbar.model"),
          wanted: optionLabel(notice.wanted),
          actual: optionLabel(notice.actual),
        })
      : null;

  const selectIndex = (index: number) => {
    const option = scaleOptions[index];
    if (!option || option.id === config.currentValue) {
      return;
    }
    onSelect?.(option.id);
    // Keep keyboard focus on the stop that now holds the roving tabindex.
    requestAnimationFrame(() => {
      trackRef.current
        ?.querySelector<HTMLElement>(`[data-effort-index="${index}"]`)
        ?.focus();
    });
  };

  const handleTrackKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const lastIndex = scaleOptions.length - 1;
    const fromIndex = selectedIndex < 0 ? 0 : selectedIndex;
    let nextIndex: number | null = null;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") {
      nextIndex = Math.max(0, fromIndex - 1);
    } else if (event.key === "ArrowRight" || event.key === "ArrowUp") {
      nextIndex = Math.min(lastIndex, fromIndex + 1);
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = lastIndex;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    selectIndex(nextIndex);
  };

  const handleTogglePersistent = () => {
    if (onTogglePersistent) {
      onTogglePersistent();
      return;
    }
    if (!persistent || !onSelect) {
      return;
    }
    if (!persistent.enabled) {
      onSelect(persistent.id);
      return;
    }
    const restore = resolvePersistentRestoreEffort({ options: scaleOptions });
    if (restore) {
      onSelect(restore);
    }
  };
  const persistentLabel = persistent
    ? toSentenceCaseLabel(persistent.name) || t("toolbar.persistentMode")
    : "";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ComposerActionButton
          type="button"
          size="sm"
          disabled={disabled}
          tabIndex={triggerTabIndex}
          aria-label={t("toolbar.reasoningEffortCurrent", {
            value: currentLabel,
          })}
          tooltip={t("toolbar.reasoningEffort")}
          className="shrink-0"
        >
          <span
            className={cn(
              ultracodeSelected && "effort-accent-ink",
              persistentActive &&
                onTogglePersistent != null &&
                "text-muted-foreground",
              persistentActive &&
                onTogglePersistent == null &&
                "effort-accent-ink",
            )}
          >
            {triggerText}
          </span>
        </ComposerActionButton>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-60 p-3"
      >
        <div className="flex items-baseline gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("toolbar.effort")}</span>
          <span
            className={cn(
              "font-semibold",
              headerAccented ? "effort-accent-ink" : "text-foreground",
            )}
          >
            {currentLabel}
          </span>
        </div>
        <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>{t("toolbar.effortFaster")}</span>
          <span>{t("toolbar.effortSmarter")}</span>
        </div>
        <div
          className={cn(
            "effort-track relative mt-1.5",
            ultracodeSelected && "effort-track-ultracode",
          )}
          style={
            {
              "--effort-fill": `calc((100% - 1.5rem) * ${fillRatio})`,
            } as CSSProperties
          }
        >
          <div aria-hidden="true" className="effort-rail" />
          <div aria-hidden="true" className="effort-fill" />
          {ultracodeSelected ? (
            <div aria-hidden="true" className="effort-sheen" />
          ) : null}
          <div
            ref={trackRef}
            role="radiogroup"
            aria-label={t("toolbar.reasoningEffort")}
            className="relative flex items-center justify-between"
            onKeyDown={handleTrackKeyDown}
          >
            {scaleOptions.map((option, index) => {
              const isSelected =
                !persistentActive &&
                (selectedIndex < 0
                  ? option.id === config.currentValue
                  : index === selectedIndex);
              const optionLabel = toSentenceCaseLabel(option.name ?? option.id);
              return (
                // biome-ignore lint/a11y/useSemanticElements: deliberate ARIA radio pattern — an <input type="radio"> cannot host this icon-only roving-tabindex segmented control, and the wrapper already carries role="radiogroup"
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  data-effort-index={index}
                  aria-checked={isSelected}
                  aria-label={optionLabel}
                  title={
                    option.description
                      ? `${optionLabel} — ${option.description}`
                      : optionLabel
                  }
                  tabIndex={
                    isSelected || (selectedIndex < 0 && index === 0) ? 0 : -1
                  }
                  onClick={() => selectIndex(index)}
                  className="group flex h-6 w-6 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "relative rounded-full transition-[width,height,background-color] duration-150",
                      isSelected
                        ? cn("effort-knob h-4 w-2", "bg-foreground")
                        : cn(
                            "effort-stop-dot size-1.5",
                            isTopTierEffortId(option.id)
                              ? "effort-stop-dot-top-tier"
                              : "bg-muted-foreground/50 group-hover:bg-muted-foreground",
                          ),
                    )}
                  />
                </button>
              );
            })}
          </div>
        </div>
        {persistent && (onTogglePersistent != null || onSelect != null) ? (
          <div className="mt-3 border-t pt-2.5">
            <div className="flex items-center justify-between gap-2 text-sm">
              <label
                htmlFor={persistentSwitchId}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5"
              >
                <InfinityIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="truncate">{persistentLabel}</span>
              </label>
              <Switch
                id={persistentSwitchId}
                checked={persistent.enabled}
                onCheckedChange={() => handleTogglePersistent()}
                title={
                  persistent.enabled
                    ? t("toolbar.persistentModeDisable", {
                        name: persistentLabel,
                      })
                    : t("toolbar.persistentModeEnable", {
                        name: persistentLabel,
                      })
                }
              />
            </div>
            {persistent.description ? (
              <p className="mt-1 text-xs text-muted-foreground">
                {persistent.description}
              </p>
            ) : null}
          </div>
        ) : null}
        {noticeText ? (
          <p role="status" className="mt-3 text-xs text-muted-foreground">
            {noticeText}
          </p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
