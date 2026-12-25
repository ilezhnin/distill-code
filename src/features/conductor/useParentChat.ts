import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { getDisplaySessionTitle } from "@/features/chat/lib/sessionTitle";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";

import { useAgentNodeStore } from "./agentNodeStore";

/** The chat that started an agent: where it is, and what it is called. */
export interface ParentChat {
  sessionId: string;
  displayName: string;
}

/**
 * The chat an agent hangs under. An ordinary chat that started agents has no
 * node, so it goes by its title; one that is not loaded cannot be named.
 */
export function useParentChat(
  sessionId: string | null | undefined,
): ParentChat | undefined {
  const { t } = useTranslation("common");
  const name = useAgentNodeStore((state) =>
    sessionId ? state.nodesById[sessionId]?.displayName : undefined,
  );
  const title = useChatSessionStore((state) =>
    sessionId ? state.getSession(sessionId)?.title : undefined,
  );
  const displayName =
    name ??
    (title === undefined
      ? undefined
      : getDisplaySessionTitle(title, t("session.defaultTitle")));
  return useMemo(
    () =>
      sessionId && displayName !== undefined
        ? { sessionId, displayName }
        : undefined,
    [displayName, sessionId],
  );
}
