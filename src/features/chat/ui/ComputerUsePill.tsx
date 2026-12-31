import { Monitor } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ComposerActionButton } from "@/shared/ui/composer-action-button";
import { useComputerUse } from "../hooks/useComputerUse";

/**
 * The composer switch that lets a chat's agent operate apps on this PC in the
 * background. Off by default; shown once the chat has a session the host
 * knows. The change applies from the chat's next turn, so it waits while a
 * turn runs.
 */
export function ComputerUsePill({
  sessionId,
  runActive = false,
  disabled = false,
}: {
  sessionId?: string;
  runActive?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation("chat");
  const { known, enabled, pending, toggle } = useComputerUse(sessionId);
  if (!known) return null;
  const tooltip = pending
    ? enabled
      ? t("toolbar.computerUseTurningOff")
      : t("toolbar.computerUseSettingUp")
    : runActive
      ? t("toolbar.computerUseNeedsIdle")
      : enabled
        ? t("toolbar.computerUseDisable")
        : t("toolbar.computerUseEnable");
  return (
    <ComposerActionButton
      type="button"
      size="icon-pill-sm"
      aria-label={t("toolbar.computerUse")}
      disabled={disabled}
      aria-disabled={runActive || undefined}
      aria-pressed={enabled}
      feedbackState={pending ? "loading" : "idle"}
      loadingVisual="spinner"
      loadingLabel={tooltip}
      visualState={enabled ? "on" : undefined}
      onClick={() => void toggle()}
      tooltip={tooltip}
      className="shrink-0"
    >
      <Monitor aria-hidden="true" />
    </ComposerActionButton>
  );
}
