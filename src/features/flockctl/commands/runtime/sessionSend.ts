import { sendPromptInBackground } from "@/features/chat/lib/backgroundSend";
import {
  acquireExistingSessionForBackgroundSend,
  prepareExistingSessionForBackgroundSend,
  SessionDispatchContentionError,
  SessionDispatchCreationIncompleteError,
  SessionDispatchMissingError,
  SessionDispatchUnresolvedError,
} from "@/features/chat/lib/queuedSessionSend";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
export {
  sendQueuedPromptToExistingSessionInBackground,
  SessionDispatchContentionError,
  SessionDispatchCreationIncompleteError,
  SessionDispatchMissingError,
  SessionDispatchUnresolvedError,
} from "@/features/chat/lib/queuedSessionSend";
import { formatIncludedWorkspacesPrompt } from "@/features/chat/lib/workspaceAttachments";
import {
  flockctlCommandSendOptions,
  flockctlCrossSessionSendOptions,
} from "@/features/chat/lib/queuedMessageOrigin";
import type { ChatSendOptions } from "@/features/chat/types";
import { accountQuotaWaitData } from "@/features/chat/lib/accountQuotaWait";
import { admitSystemInheritedQueuedMessage } from "@/features/chat/lib/admittedSend";
import { parkWithdrawnQueuedMessage } from "@/features/chat/lib/queuedMessageFailure";
import type { CommandContext } from "../types";
export { isFlockctlCrossSessionQueuedMessage } from "@/features/chat/lib/queuedMessageOrigin";

export {
  FLOCKCTL_CROSS_SESSION_ORIGIN,
  flockctlCrossSessionSendOptions,
} from "@/features/chat/lib/queuedMessageOrigin";

/**
 * Send options for the message a `session send` or `session create` call
 * delivers.
 *
 * Agent messages always name the verified session. In-app memory review
 * starts a chat directly and uses the app's cross-session origin.
 * Only an authenticated operator terminal may run slash commands.
 */
export function sendOptionsForCall(
  ctx: CommandContext,
  options: { senderLabel?: string; deliveryId?: string },
): ChatSendOptions {
  if (ctx.principal?.kind === "agent") {
    const senderLabel = `Session ${ctx.principal.sessionId}`;
    return flockctlCommandSendOptions({
      ...options,
      senderLabel,
      caller: "agent",
    });
  }
  if (ctx.viaBroker && ctx.principal?.kind !== "operator")
    throw new Error("Missing verified sender");
  return ctx.viaBroker
    ? flockctlCommandSendOptions({ ...options, caller: "operator" })
    : flockctlCrossSessionSendOptions(options);
}

const reservedDeliveryIds = new Set<string>();

export class FlockctlDeliveryAlreadyAcceptedError extends Error {
  constructor() {
    super("The Flock delivery was already accepted.");
    this.name = "FlockctlDeliveryAlreadyAcceptedError";
  }
}

export function hasAcceptedFlockctlDelivery(
  sessionId: string,
  deliveryId: string,
): boolean {
  const chatStore = useChatStore.getState();
  return (
    hasAcceptedFlockctlDeliveryInTranscript(sessionId, deliveryId) ||
    (chatStore.queuedMessageBySession[sessionId] ?? []).some(
      (record) =>
        record.payload.sendOptions?.userMessageMetadata?.distillDeliveryId ===
        deliveryId,
    )
  );
}

export function hasAcceptedFlockctlDeliveryInTranscript(
  sessionId: string,
  deliveryId: string,
): boolean {
  return (useChatStore.getState().messagesBySession[sessionId] ?? []).some(
    (message) =>
      (message.metadata?.distillDeliveryId === deliveryId ||
        // One message that took several queued deliveries in a single turn.
        message.metadata?.distillDeliveryIds?.includes(deliveryId) === true) &&
      message.metadata?.delivery !== "steering",
  );
}

export function reserveFlockctlDelivery(
  sessionId: string,
  deliveryId: string,
): (() => void) | null {
  const key = JSON.stringify([sessionId, deliveryId]);
  if (reservedDeliveryIds.has(key)) {
    // In flight is not accepted: acknowledging this retry could make a
    // monitor drop its spool entry before the original attempt is rejected.
    throw new Error(
      "This delivery is still pending. Retry with the same delivery id after it settles.",
    );
  }
  if (hasAcceptedFlockctlDelivery(sessionId, deliveryId)) return null;
  reservedDeliveryIds.add(key);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    reservedDeliveryIds.delete(key);
  };
}

export async function sendPromptToExistingSessionInBackground(
  sessionId: string,
  prompt: string,
  beforeUserMessageCommitted?: () => void,
  options: {
    returnOnDispatch?: boolean;
    sendOptions?: ChatSendOptions;
    validateHydratedTranscript?: () => void;
    /**
     * Explicit host rollback proof of a prompt that waits for its provider. A
     * queue owner puts its own records back; for everyone else the message is
     * held first in the session's queue, which sends it again. Not called for
     * a refusal before the dispatch that `returnOnDispatch` returns.
     */
    onPromptNotAccepted?: () => void;
    /**
     * The host withdrew the prompt for a reason no wait ends by itself. A
     * queue owner puts its own records back; for everyone else the message is
     * parked first in the session's queue, since nothing else holds it.
     */
    onPromptWithdrawn?: (error: unknown) => void;
  } = {},
): Promise<void> {
  const acquisition = await acquireExistingSessionForBackgroundSend(sessionId);
  if (acquisition.status === "contended") {
    throw new SessionDispatchContentionError(acquisition.waiter);
  }
  if (acquisition.status === "unresolved") {
    throw new SessionDispatchUnresolvedError();
  }
  if (acquisition.status === "session-missing") {
    throw new SessionDispatchMissingError(sessionId);
  }
  if (acquisition.status === "creation-incomplete") {
    throw new SessionDispatchCreationIncompleteError(acquisition.creationState);
  }
  const targetLease = acquisition;
  const sendOptions = options.sendOptions ?? flockctlCrossSessionSendOptions();
  const promptRecord = () => ({
    kind: "transport-ready" as const,
    recordId: crypto.randomUUID(),
    payload: admitSystemInheritedQueuedMessage({ text: prompt, sendOptions }),
  });
  const parkPrompt = (error: unknown) =>
    parkWithdrawnQueuedMessage(sessionId, promptRecord(), error, {
      notify: true,
    });
  const holdPrompt = () =>
    useChatStore
      .getState()
      .restoreUnacceptedQueuedMessage(sessionId, promptRecord());
  let dispatched = false;
  let resolveDispatch: (() => void) | undefined;
  let rejectDispatch: ((error: unknown) => void) | undefined;
  const dispatch = options.returnOnDispatch
    ? new Promise<void>((resolve, reject) => {
        resolveDispatch = resolve;
        rejectDispatch = reject;
      })
    : null;
  const settlement = (async () => {
    try {
      const { providerId, persona } =
        await prepareExistingSessionForBackgroundSend(sessionId, {
          executionTarget: targetLease.target,
          dispatchToken: targetLease.token,
        });
      const session = useChatSessionStore.getState().getSession(sessionId);
      options.validateHydratedTranscript?.();
      await sendPromptInBackground(
        sessionId,
        prompt,
        providerId,
        persona,
        {
          ...sendOptions,
          onPromptWithdrawn: options.onPromptWithdrawn ?? parkPrompt,
          systemPrompt: session
            ? formatIncludedWorkspacesPrompt(session)
            : undefined,
        },
        undefined,
        beforeUserMessageCommitted,
        undefined,
        undefined,
        () => {
          dispatched = true;
          resolveDispatch?.();
        },
      );
    } catch (error) {
      if (
        (dispatched || !options.returnOnDispatch) &&
        accountQuotaWaitData(error)?.promptNotAccepted === true
      ) {
        (options.onPromptNotAccepted ?? holdPrompt)();
      }
      if (!dispatched) rejectDispatch?.(error);
      throw error;
    } finally {
      targetLease.release();
    }
  })();
  if (!dispatch) return settlement;
  void settlement.catch(() => {
    // Pre-dispatch failures are returned through `dispatch`; post-dispatch
    // failures are already recorded and logged by the background send path.
  });
  return dispatch;
}
