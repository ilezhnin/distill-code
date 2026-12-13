import { useCallback, useEffect, useRef } from "react";
import { Infinity as InfinityIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ComposerActionButton } from "@/shared/ui/composer-action-button";
import {
  isPersistentEffortId,
  resolvePersistentRestoreEffort,
  toSentenceCaseLabel,
  type EffectivePersistentMode,
  type EffectiveReasoningEffort,
} from "../lib/effectiveReasoningEffort";

/**
 * Keeps track of the chat's last non-persistent effort so turning Persistent
 * mode off returns to the stop the operator had before turning it on.
 */
export function usePersistentModeToggle({
  effectiveReasoning,
  defaultEffort,
}: {
  effectiveReasoning: EffectiveReasoningEffort;
  defaultEffort?: string | null;
}): (() => void) | undefined {
  const lastStandardEffortRef = useRef<string | null>(null);
  const currentValue = effectiveReasoning.config?.currentValue;
  const options = effectiveReasoning.config?.options;

  useEffect(() => {
    if (
      currentValue &&
      !isPersistentEffortId(currentValue) &&
      options?.some((option) => option.id === currentValue)
    ) {
      lastStandardEffortRef.current = currentValue;
    }
  }, [currentValue, options]);

  const persistent = effectiveReasoning.persistent;
  const onSelect = effectiveReasoning.onSelect;

  const toggle = useCallback(() => {
    if (!persistent) {
      return;
    }
    if (!persistent.enabled) {
      onSelect(persistent.id);
      return;
    }
    const restore = resolvePersistentRestoreEffort({
      options,
      rememberedEffort: lastStandardEffortRef.current,
      defaultEffort,
    });
    if (restore) {
      onSelect(restore);
    }
  }, [defaultEffort, onSelect, options, persistent]);

  return persistent ? toggle : undefined;
}

/**
 * Immediate composer toggle for Codex Persistent mode (`∞ Persistent`), sitting
 * beside the reasoning-effort control like in the Codex App. Available both
 * before a session opens (from the model inventory) and afterward (from the
 * live `reasoning_effort` option).
 */
export function PersistentModePill({
  persistent,
  onToggle,
  disabled = false,
  triggerTabIndex,
}: {
  persistent?: EffectivePersistentMode;
  onToggle?: () => void;
  disabled?: boolean;
  triggerTabIndex?: number;
}) {
  const { t } = useTranslation("chat");
  if (!persistent || !onToggle) {
    return null;
  }
  const label =
    toSentenceCaseLabel(persistent.name) || t("toolbar.persistentMode");
  const tooltip = persistent.enabled
    ? t("toolbar.persistentModeDisable", { name: label })
    : persistent.description
      ? t("toolbar.persistentModeEnableWithDescription", {
          name: label,
          description: persistent.description,
        })
      : t("toolbar.persistentModeEnable", { name: label });

  return (
    <ComposerActionButton
      type="button"
      size="sm"
      disabled={disabled}
      tabIndex={triggerTabIndex}
      aria-pressed={persistent.enabled}
      visualState={persistent.enabled ? "on" : undefined}
      leftIcon={<InfinityIcon aria-hidden="true" />}
      onClick={onToggle}
      tooltip={tooltip}
      className="shrink-0"
    >
      {label}
    </ComposerActionButton>
  );
}
