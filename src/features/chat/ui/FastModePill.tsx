import { useTranslation } from "react-i18next";
import { Zap } from "lucide-react";
import { ComposerActionButton } from "@/shared/ui/composer-action-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { toSentenceCaseLabel } from "../lib/effectiveReasoningEffort";
import type { ChatInputFastMode } from "../types";

/** Immediate composer control, including before a draft has a live session. */
export function FastModePill({
  fastMode,
  supportsFast,
  disabled = false,
  triggerTabIndex,
}: {
  fastMode?: ChatInputFastMode;
  supportsFast?: boolean;
  disabled?: boolean;
  triggerTabIndex?: number;
}) {
  const { t } = useTranslation("chat");
  if (!fastMode?.onChange || (!fastMode.config && !supportsFast)) return null;
  const enabled = fastMode.config?.enabled ?? fastMode.desired ?? false;
  const speed = fastMode.config?.speed;
  const labels = {
    off: t("toolbar.fastModeStandard"),
    fast: t("toolbar.fastModeFast"),
    ultrafast: t("toolbar.fastModeUltrafast"),
  };
  const title = t("toolbar.fastModeSpeed");
  const current = speed?.currentValue ?? (enabled ? "fast" : "off");
  const description = `${title}, ${labels[current]}`;
  const name =
    (!speed && toSentenceCaseLabel(fastMode.config?.name)) ||
    t("toolbar.fastMode");
  const menu = speed?.options.includes("ultrafast") ? speed : undefined;
  const tooltip = menu
    ? description
    : enabled
      ? t("toolbar.fastModeDisable", { name })
      : t("toolbar.fastModeEnable", { name });
  const trigger = (
    <ComposerActionButton
      type="button"
      size="icon-pill-sm"
      disabled={disabled}
      tabIndex={triggerTabIndex}
      data-picker-nav-item
      aria-label={speed ? description : name}
      aria-pressed={menu ? undefined : enabled}
      visualState={enabled ? "on" : undefined}
      onClick={menu ? undefined : () => fastMode.onChange?.(!enabled)}
      tooltip={tooltip}
      className="shrink-0"
    >
      {current === "ultrafast" ? (
        <span
          aria-hidden="true"
          className="inline-flex items-center justify-center -space-x-1"
        >
          <Zap className="size-3.5" fill="currentColor" />
          <Zap className="size-3.5" fill="currentColor" />
        </span>
      ) : (
        <Zap aria-hidden="true" fill={enabled ? "currentColor" : "none"} />
      )}
    </ComposerActionButton>
  );
  if (!menu) return trigger;

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8}>
        <DropdownMenuLabel>{title}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={menu.currentValue}
          onValueChange={(value) => {
            fastMode.onChange?.(
              value === "ultrafast" ? value : value === "fast",
            );
          }}
        >
          {menu.options.map((value) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              indicatorSide="end"
              disabled={disabled}
            >
              {labels[value]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
