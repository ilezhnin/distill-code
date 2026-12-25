import { useChatSessionStore } from "../stores/chatSessionStore";

/**
 * Whether a chat is the own one of an agent that works inside the session of
 * another chat. The host keeps it; nothing can be sent to it from here.
 */
export function isHarnessAgentChat(sessionId: string): boolean {
  return Boolean(
    useChatSessionStore.getState().getSession(sessionId)?.harnessAgent,
  );
}
