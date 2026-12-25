import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  IconGitFork,
  IconMessageForward,
  IconPlayerStop,
} from "@tabler/icons-react";

import { useParentChat } from "@/features/conductor/useParentChat";
import { getClient } from "@/shared/api/acpConnection";
import type { HarnessAgent } from "@/shared/api/harnessAgents";
import { Button } from "@/shared/ui/button";

import { useChatStore } from "../stores/chatStore";

/** Begins a message to the agent in the chat that can pass it on. */
function addressAgent(sessionId: string, address: string): void {
  const { draftsBySession, setDraft } = useChatStore.getState();
  const draft = draftsBySession[sessionId]?.trimEnd();
  if (draft?.includes(address.trimEnd())) return;
  setDraft(sessionId, draft ? `${draft}\n\n${address}` : address);
}

/**
 * The bottom of an agent's own chat, when the agent works inside another
 * chat's session.
 *
 * There is no session to send to, so there is no composer. The chat it works
 * in steers and stops it: this names that chat, and begins a message to the
 * agent there. A workflow's agent takes no messages and stops only with the
 * whole workflow, which can be stopped from here when the harness has a task
 * for it. Its conversation can also go on in a chat of its own.
 */
export function HarnessAgentFooter({
  name,
  harnessId,
  agent,
  onOpenChat,
  onFork,
}: {
  /** What the agent's chat is called. */
  name: string;
  harnessId?: string;
  agent: HarnessAgent;
  onOpenChat?: (sessionId: string) => void;
  onFork?: () => void;
}) {
  const { t } = useTranslation("chat");
  const chat = useParentChat(agent.rootSessionId);
  const [stop, setStop] = useState<"asking" | "asked" | "failed" | null>(null);
  const running = agent.state === "running";
  const inWorkflow = agent.runId !== undefined;
  const { state, taskId } = agent;

  const stopWorkflow = async (asyncTaskId: string) => {
    setStop("asking");
    try {
      const client = await getClient();
      await client.extMethod("_session/async_task/stop", {
        sessionId: agent.rootSessionId,
        asyncTaskId,
      });
      setStop("asked");
    } catch (error) {
      console.error("Could not stop a workflow:", error);
      setStop("failed");
    }
  };

  const writeToChat = () => {
    addressAgent(
      agent.rootSessionId,
      t("harnessAgent.address", { name, id: agent.agentId }),
    );
    onOpenChat?.(agent.rootSessionId);
  };

  return (
    <div className="px-[var(--spacing-app-panel-gutter-inline)] pb-[var(--spacing-app-panel-gutter-inline)]">
      <section
        aria-label={t("harnessAgent.label")}
        data-testid="harness-agent-footer"
        className="pointer-events-auto mx-auto flex w-full max-w-[var(--chat-composer-max-width)] flex-col gap-2.5 rounded-sm bg-surface-composer p-3 text-sm ring-1 ring-input backdrop-blur-md"
      >
        <p className="break-words text-muted-foreground">
          {t(
            `harnessAgent.${inWorkflow ? "workflow" : "agent"}.${running ? "works" : "worked"}`,
            {
              chat: chat
                ? t("harnessAgent.quoted", { name: chat.displayName })
                : t("harnessAgent.itsChat"),
              workflow: agent.runName
                ? t("harnessAgent.quoted", { name: agent.runName })
                : t("harnessAgent.unnamedWorkflow"),
            },
          )}
          {state === "stopped" || state === "interrupted"
            ? ` ${t(`harnessAgent.ended.${state}`)}`
            : null}
          {harnessId === "codex-acp"
            ? ` ${t("harnessAgent.codexKeepsTasks")}`
            : null}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenChat && !inWorkflow ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<IconMessageForward aria-hidden="true" />}
              onClick={writeToChat}
            >
              {t("harnessAgent.write")}
            </Button>
          ) : null}
          {running && taskId ? (
            <Button
              type="button"
              variant="outline"
              destructive
              size="sm"
              disabled={stop === "asking"}
              leftIcon={<IconPlayerStop aria-hidden="true" />}
              onClick={() => void stopWorkflow(taskId)}
            >
              {t("harnessAgent.stopWorkflow")}
            </Button>
          ) : null}
          {onFork ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              leftIcon={<IconGitFork aria-hidden="true" />}
              onClick={onFork}
            >
              {t("harnessAgent.fork")}
            </Button>
          ) : null}
        </div>
        {running && stop === "asked" ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t("harnessAgent.stopAsked")}
          </p>
        ) : null}
        {running && stop === "failed" ? (
          <p role="alert" className="text-xs text-destructive">
            {t("harnessAgent.stopFailed")}
          </p>
        ) : null}
      </section>
    </div>
  );
}
