import { Bot, ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { acpSetSessionConfigOption } from "@/shared/api/acp";
import { formatAcpErrorMessage } from "@/shared/api/acpErrors";
import type { AcpSessionConfigSelectOption } from "@/shared/api/acpSessionConfigSnapshots";
import { ComposerActionButton } from "@/shared/ui/composer-action-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import {
  acquireSessionDispatchTarget,
  getSessionTargetSelection,
  getSessionTargetState,
} from "../lib/sessionTargetCoordinator";
import { useChatSessionStore } from "../stores/chatSessionStore";
import { isSessionRuntimeSettled, useChatStore } from "../stores/chatStore";

export function ClaudeAgentPicker({
  sessionId,
  config,
  pending,
  disabled,
  compact,
  open,
  onOpenChange,
}: {
  sessionId: string;
  config: AcpSessionConfigSelectOption;
  pending?: boolean;
  disabled: boolean;
  compact: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("chat");
  const idle = useChatStore(
    (state) =>
      isSessionRuntimeSettled(state.getSessionRuntime(sessionId)) &&
      !state.queuedMessageBySession[sessionId]?.length,
  );
  const current = config.options.find(
    (item) => item.id === config.currentValue,
  );
  if (!current || config.options.length < 2) return null;

  const select = async (value: string) => {
    if (value === current.id) return;
    const store = useChatSessionStore.getState();
    const session = store.getSession(sessionId);
    const chat = useChatStore.getState();
    if (
      disabled ||
      session?.nativeAgent !== config ||
      session.nativeAgentPending ||
      session.executionTarget?.harnessId !== "claude-acp" ||
      !isSessionRuntimeSettled(chat.getSessionRuntime(sessionId)) ||
      chat.queuedMessageBySession[sessionId]?.length ||
      getSessionTargetSelection(sessionId) ||
      getSessionTargetState(sessionId).status === "transitioning"
    ) {
      toast.error(t("toolbar.claudeAgentNeedsIdle"));
      return;
    }
    // Hold the same lease as a prompt so a queued send cannot overtake
    // the agent acknowledgement. Only the bridge snapshot moves the picker.
    const lease = acquireSessionDispatchTarget(sessionId);
    if (lease.status !== "acquired") {
      if (lease.status === "contended") lease.waiter.cancel();
      toast.error(t("toolbar.claudeAgentNeedsIdle"));
      return;
    }
    try {
      store.patchSession(sessionId, { nativeAgentPending: true });
      const answer = await acpSetSessionConfigOption(
        sessionId,
        config.id,
        value,
        {
          providerId: lease.target.harnessId,
          modelId: lease.target.modelId,
        },
      );
      const resetWithoutMenu =
        value === "default" && answer.model != null && !answer.agent;
      if (!resetWithoutMenu && answer.agent?.currentValue !== value) {
        toast.error(t("toolbar.claudeAgentFailed"));
      }
    } catch (error) {
      toast.error(t("toolbar.claudeAgentFailed"), {
        description: formatAcpErrorMessage(error),
      });
    } finally {
      store.patchSession(sessionId, { nativeAgentPending: undefined });
      lease.release();
    }
  };

  const label = t("toolbar.claudeAgent", { name: current.name });
  return (
    <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <ComposerActionButton
          type="button"
          size={compact ? "icon-sm" : "sm"}
          aria-label={label}
          tooltip={
            pending
              ? t("toolbar.claudeAgentPending")
              : !idle
                ? t("toolbar.claudeAgentNeedsIdle")
                : label
          }
          disabled={disabled || !idle || pending}
          feedbackState={pending ? "loading" : "idle"}
          visualState={current.id === "default" ? undefined : "on"}
          className="shrink-0"
        >
          <Bot aria-hidden="true" />
          {!compact && (
            <>
              <span className="max-w-28 truncate">{current.name}</span>
              <ChevronDown aria-hidden="true" />
            </>
          )}
        </ComposerActionButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        sideOffset={8}
        className="w-72"
      >
        <DropdownMenuLabel>{t("toolbar.claudeAgentMenu")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={current.id}
          onValueChange={(value) => void select(value)}
        >
          {config.options.map((agent) => (
            <DropdownMenuRadioItem
              key={agent.id}
              value={agent.id}
              aria-label={agent.name}
              disabled={disabled || !idle || pending}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{agent.name}</span>
                {agent.description && (
                  <span className="line-clamp-2 text-xs text-muted-foreground">
                    {agent.description}
                  </span>
                )}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
