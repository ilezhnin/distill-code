import { useTranslation } from "react-i18next";
import { IconChevronDown } from "@tabler/icons-react";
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
  if (speed) {
    const labels = {
      off: t("toolbar.fastModeStandard"),
      fast: t("toolbar.fastModeFast"),
      ultrafast: t("toolbar.fastModeUltrafast"),
    };
    const title = t("toolbar.fastModeSpeed");
    return (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <ComposerActionButton
            type="button"
            size="sm"
            disabled={disabled}
            tabIndex={triggerTabIndex}
            data-picker-nav-item
            // i18n-check-ignore: joins two translated labels
            aria-label={`${title}, ${labels[speed.currentValue]}`}
            tooltip={title}
            visualState={enabled ? "on" : undefined}
            className="shrink-0"
          >
            {labels[speed.currentValue]}
            <IconChevronDown aria-hidden="true" />
          </ComposerActionButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={8}>
          <DropdownMenuLabel>{title}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={speed.currentValue}
            onValueChange={(value) => {
              fastMode.onChange?.(
                value === "ultrafast" ? value : value === "fast",
              );
            }}
          >
            {speed.options.map((value) => (
              <DropdownMenuRadioItem
                key={value}
                value={value}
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
  const label =
    toSentenceCaseLabel(fastMode.config?.name) || t("toolbar.fastMode");
  return (
    <ComposerActionButton
      type="button"
      size="sm"
      disabled={disabled}
      tabIndex={triggerTabIndex}
      aria-pressed={enabled}
      visualState={enabled ? "on" : undefined}
      onClick={() => fastMode.onChange?.(!enabled)}
      tooltip={
        enabled
          ? t("toolbar.fastModeDisable", { name: label })
          : t("toolbar.fastModeEnable", { name: label })
      }
      className="shrink-0"
    >
      {label}
    </ComposerActionButton>
  );
}
