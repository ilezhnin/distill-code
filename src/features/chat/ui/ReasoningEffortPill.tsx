import { Fragment, useId, useState, type KeyboardEvent } from "react";
import { ChevronDown, Infinity as InfinityIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/shared/lib/cn";
import { ComposerActionButton } from "@/shared/ui/composer-action-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import type { ChatSessionReasoningEffortConfig } from "../stores/chatSessionStore";
import type { SessionRunSettingsNotice } from "../lib/sessionRunSettings";
import {
  buildEffortStops,
  formatEffortStopLabel,
  hasSelectableReasoningEffort,
  isPersistentEffortId,
  isTopTierEffortId,
  type EffortStop,
} from "../lib/effectiveReasoningEffort";

interface ReasoningEffortPillProps {
  config?: ChatSessionReasoningEffortConfig;
  onSelect?: (value: string) => void;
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

const METER_BAR_HEIGHTS = ["h-1", "h-1.5", "h-2.5", "h-3"] as const;

function EffortMeter({
  level,
  topTier = false,
  className,
}: {
  level: 0 | 1 | 2 | 3 | 4;
  topTier?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-slot="effort-meter"
      data-level={level}
      data-tier={topTier ? "top" : "standard"}
      className={cn(
        "effort-meter inline-flex h-3 items-end gap-[2px]",
        className,
      )}
    >
      {METER_BAR_HEIGHTS.map((heightClass, index) => (
        <span
          key={heightClass}
          data-filled={index < level ? "true" : "false"}
          className={cn("effort-meter-bar w-[2px] rounded-full", heightClass)}
        />
      ))}
    </span>
  );
}

function StopGlyph({
  stop,
}: {
  stop: Pick<EffortStop, "isPersistent" | "meterLevel" | "topTier">;
}) {
  if (stop.isPersistent) {
    return (
      <InfinityIcon
        aria-hidden="true"
        className={cn(
          "size-3.5 shrink-0",
          stop.topTier && "effort-top-tier-ink",
        )}
      />
    );
  }
  return <EffortMeter level={stop.meterLevel} topTier={stop.topTier} />;
}

/**
 * Compact composer pill exposing the session's reasoning-effort levels as a
 * labeled dropdown menu with ascending signal bars, concise descriptions,
 * digit shortcuts (1..N), and top-tier modes (`ultracode`, `ultra`,
 * `persistent`) separated at the end. Hidden when fewer than two options exist.
 */
export function ReasoningEffortPill({
  config,
  onSelect,
  notice = null,
  disabled = false,
  triggerTabIndex,
  open: controlledOpen,
  onOpenChange,
}: ReasoningEffortPillProps) {
  const { t } = useTranslation("chat");
  const menuId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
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

  const stops = buildEffortStops(config, t);
  const selectedStop = stops.find((stop) => stop.id === config.currentValue);
  const currentLabel =
    selectedStop?.label ??
    formatEffortStopLabel(config.currentValue, config.options, t);
  const currentTopTier =
    selectedStop?.topTier ?? isTopTierEffortId(config.currentValue);
  const currentGlyph: Pick<
    EffortStop,
    "isPersistent" | "meterLevel" | "topTier"
  > = selectedStop ?? {
    isPersistent: isPersistentEffortId(config.currentValue),
    topTier: currentTopTier,
    meterLevel: currentTopTier ? 4 : 0,
  };

  const firstTopTierIndex = stops.findIndex((stop) => stop.topTier);
  const showTopTierSeparator = firstTopTierIndex > 0;
  const showDigitShortcuts = stops.length <= 9;

  const handleSelectValue = (nextValue: string) => {
    if (!nextValue || nextValue === config.currentValue) {
      return;
    }
    onSelect?.(nextValue);
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      !showDigitShortcuts ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    ) {
      return;
    }
    if (!/^[1-9]$/.test(event.key)) {
      return;
    }
    const index = Number(event.key) - 1;
    const stop = stops[index];
    if (!stop) {
      return;
    }
    event.preventDefault();
    handleSelectValue(stop.id);
    setOpen(false);
  };

  // The chosen value is the INTENT the operator keeps across models; the menu
  // shows the stop the model acknowledged, and this row says why they differ.
  const noticeText =
    notice?.kind === "effort" && notice.actual != null
      ? t("toolbar.effortUnavailable", {
          model: notice.modelName || t("toolbar.model"),
          wanted: formatEffortStopLabel(notice.wanted, config.options, t),
          actual: formatEffortStopLabel(notice.actual, config.options, t),
        })
      : null;

  return (
    <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <ComposerActionButton
          type="button"
          size="sm"
          disabled={disabled}
          tabIndex={triggerTabIndex}
          aria-label={t("toolbar.reasoningEffortCurrent", {
            value: currentLabel,
          })}
          tooltip={t("toolbar.reasoningEffort")}
          className="shrink-0 gap-1.5"
        >
          <StopGlyph stop={currentGlyph} />
          <span
            className={cn(currentTopTier && "effort-top-tier-ink font-medium")}
          >
            {currentLabel}
          </span>
          <ChevronDown
            aria-hidden="true"
            className="size-3 shrink-0 opacity-50"
          />
        </ComposerActionButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-72 p-1.5"
        onKeyDown={handleMenuKeyDown}
      >
        <DropdownMenuLabel className="px-2 py-1 text-xs font-medium text-muted-foreground">
          {t("toolbar.reasoningEffortMenuLabel")}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={config.currentValue}
          onValueChange={handleSelectValue}
        >
          {stops.map((stop, index) => {
            const descriptionId = stop.description
              ? `${menuId}-desc-${stop.id}`
              : undefined;
            return (
              <Fragment key={stop.id}>
                {showTopTierSeparator && index === firstTopTierIndex ? (
                  <DropdownMenuSeparator />
                ) : null}
                <DropdownMenuRadioItem
                  value={stop.id}
                  indicatorSide="end"
                  aria-label={stop.label}
                  aria-describedby={descriptionId}
                  data-effort-id={stop.id}
                  data-effort-tier={stop.topTier ? "top" : "standard"}
                  className="items-start gap-2.5 py-2"
                >
                  <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
                    <StopGlyph stop={stop} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span
                      className={cn(
                        "truncate text-sm leading-tight",
                        stop.topTier
                          ? "effort-top-tier-ink font-medium"
                          : "font-normal",
                      )}
                    >
                      {stop.label}
                    </span>
                    {stop.description ? (
                      <span
                        id={descriptionId}
                        className="line-clamp-2 text-xs leading-snug text-muted-foreground"
                      >
                        {stop.description}
                      </span>
                    ) : null}
                  </span>
                  {showDigitShortcuts ? (
                    <DropdownMenuShortcut
                      aria-hidden="true"
                      className="mt-0.5 pl-1 font-mono text-[11px] opacity-60"
                    >
                      {index + 1}
                    </DropdownMenuShortcut>
                  ) : null}
                </DropdownMenuRadioItem>
              </Fragment>
            );
          })}
        </DropdownMenuRadioGroup>
        {noticeText ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel
              aria-live="polite"
              className="px-2 py-1.5 text-xs font-normal text-muted-foreground"
            >
              {noticeText}
            </DropdownMenuLabel>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
