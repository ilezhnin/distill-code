import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { isAutomationDeliveryId } from "@/features/chat-automation/automationProtocol";
import { PreCommitSendRejectedError } from "@/features/chat/lib/preCommitSendRejection";
import {
  assertQueuedSessionReady,
  isQueuedSessionReady,
} from "@/features/chat/lib/queuedMessageReadiness";
import { steerPromptInSession } from "@/features/chat/lib/steerCore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import {
  admitSystemInheritedQueuedMessage,
  createDeferredQueuedMessagePayload,
} from "@/features/chat/lib/admittedSend";
import { formatAcpErrorMessage } from "@/shared/api/acpErrors";

import { CommandError, defineCommand } from "../types";

const sendSessionSchema = z
  .object({
    session_id: z
      .string()
      .trim()
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Id of the existing session to send the prompt into."),
    prompt: z
      .string()
      .min(1)
      .max(50_000)
      .describe("The message to send in the existing session (1-50000 chars)."),
    startup_name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe("Branch/worktree name when this is the first send."),
    if_running: z
      .enum(["refuse", "steer", "queue"])
      .default("refuse")
      .describe(
        "What to do if the target session is running: refuse, steer, or queue.",
      ),
    from: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^\r\n]*$/, "Sender label must be a single line.")
      .optional()
      .describe(
        "Optional visible sender label for this message (1-120 chars).",
      ),
    delivery_id: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]*$/, "Delivery id must be a single line.")
      // The app's own goal and loop messages are known by their delivery
      // id: a caller that could write one would have its message shown as
      // sent by Flock, and counted as a turn of the chat's goal or loop.
      .refine(
        (id) => !isAutomationDeliveryId(id),
        "Delivery ids that begin with goal-turn:, loop-turn:, goal-report: or loop-report: are the app's own, for the messages it sends for a chat's goal or loop. Choose another id.",
      )
      .optional()
      .describe(
        "Optional idempotency id; a repeated id for this session is accepted without creating another user turn (1-200 chars). Ids that begin with goal-turn:, loop-turn:, goal-report: or loop-report: are the app's own and are refused.",
      ),
  })
  .strict();

interface SendSessionResult {
  session_id: string;
  send_status:
    | "dispatched"
    | "steered"
    | "queued"
    | "deduplicated"
    | "delivery_unconfirmed"
    | "not_delivered";
  /** Set when the queued message is held for the target's provider. */
  provider_wait?: {
    reason: "allowance_spent" | "rate_limited" | "service_down";
    until: string | null;
  };
}

function runningTargetMessage(sessionId: string): string {
  return `Refusing to send to session "${sessionId}" while its agent is running; use --if-running steer or --if-running queue, or wait for the turn to finish.`;
}

export const sendSessionCommand = defineCommand({
  effect: "update",
  visibility: "discoverable",
  destructive: false,
  summary: "Send a prompt into an existing chat session",
  description:
    "Send a prompt into an existing chat session without opening or focusing it. " +
    "Idle sends are fire-and-forget and visibly add a user message marked as sent " +
    "by Flock from another session. Running sessions are refused by default; use " +
    "--if-running steer to add context when the provider supports safe steering (otherwise queue), or --if-running queue " +
    "to send it after the current run finishes. Messages that sessions and tools " +
    "queued for a busy session reach its agent together, as one turn that names " +
    "each sender. Use --from to give " +
    "the sending session or tool a concise visible label in the transcript. " +
    "Use --delivery-id when retries must create at most one user turn. " +
    "The prompt is always delivered as a message: /goal and /loop are chat " +
    "commands only when the user types them in that chat, so sent from here " +
    "they reach its agent as text and start, change or stop nothing.",
  helpFooter: `Example:
  flockctl session send --session-id <session-id> \\
    --prompt "Check the latest CI failure" --if-running queue \\
    --from "the Flock session handling CI" --delivery-id <stable-id> --json

Result:
  {"session_id": "...", "send_status": "dispatched"|"steered"|"queued"|"deduplicated"|"delivery_unconfirmed"|"not_delivered",
   "provider_wait": {"reason": "allowance_spent"|"rate_limited"|"service_down", "until": "..."|null}?}
  "provider_wait" appears when the message is queued behind the target's
  provider: "allowance_spent" holds it until the target's account resets at
  "until" (null when the provider gives no time), "rate_limited" and
  "service_down" (the provider's own service fails) until the app sends it
  again at "until". It does not run before then; to have the
  work done sooner, start a session on a harness whose allowance is
  available (\`flockctl info models\`).
  Unconfirmed input is saved for inspection and is not retried automatically.
  The user's current view does not change.`,
  schema: sendSessionSchema,
  bridgeTimeoutMs: 60_000,
  execute: async (args, ctx): Promise<SendSessionResult> => {
    const [
      { acceptFirstSend },
      {
        loadSessionForFlockctl,
        providerWaitAfter,
        refuseHarnessAgent,
        requireSession,
      },
      { findProjectOrThrow },
      { accountQuotaWaitData, isAccountQuotaWaiting },
      {
        sendOptionsForCall,
        FlockctlDeliveryAlreadyAcceptedError,
        hasAcceptedFlockctlDelivery,
        reserveFlockctlDelivery,
        sendPromptToExistingSessionInBackground,
        SessionDispatchContentionError,
        SessionDispatchUnresolvedError,
      },
    ] = await Promise.all([
      import("@/features/chat/lib/firstWorkspaceSend"),
      import("../runtime/sessions"),
      import("../runtime/projects"),
      import("@/features/chat/lib/accountQuotaWait"),
      import("../runtime/sessionSend"),
    ]);
    const executorRequestKey = `chat:${crypto.randomUUID()}`;
    const sendOptions = {
      ...sendOptionsForCall(ctx, {
        senderLabel: args.from,
        deliveryId: args.delivery_id,
      }),
      executorRequestKey,
    };
    const sendPayload = admitSystemInheritedQueuedMessage({
      executorRequestKey,
      text: args.prompt,
      sendOptions,
    });

    await loadSessionForFlockctl(args.session_id);
    await ctx.recheck?.();
    const session = requireSession(args.session_id);
    refuseHarnessAgent(session.id, "send to");
    // A queued message held for its provider (a spent allowance, a rate
    // limit) does not run before the wait ends; the caller is told so.
    const queued = (error?: unknown): SendSessionResult => {
      const wait = providerWaitAfter(session.id, error);
      return {
        session_id: session.id,
        send_status: "queued",
        ...(wait ? { provider_wait: wait } : {}),
      };
    };

    const releaseDeliveryReservation = args.delivery_id
      ? reserveFlockctlDelivery(args.session_id, args.delivery_id)
      : undefined;
    if (args.delivery_id && !releaseDeliveryReservation) {
      return { session_id: session.id, send_status: "deduplicated" };
    }

    try {
      const chatStore = useChatStore.getState();
      const runtime = chatStore.getSessionRuntime(args.session_id);
      if (
        args.startup_name &&
        ((chatStore.queuedMessageBySession[args.session_id]?.length ?? 0) > 0 ||
          session.messageCount > 0)
      ) {
        throw new CommandError(
          "invalid_args",
          "startup_name is only valid for the first send when workspace setup is available.",
        );
      }
      if (isAccountQuotaWaiting(args.session_id)) {
        chatStore.enqueueTransportReadyMessage(args.session_id, sendPayload);
        return queued();
      }
      if (!isQueuedSessionReady(runtime)) {
        switch (args.if_running) {
          case "refuse":
            throw new CommandError(
              "target_session_running",
              runningTargetMessage(args.session_id),
            );

          case "steer": {
            // Set in onDelivery; the cast keeps the whole union in view.
            let sendStatus = "steered" as SendSessionResult["send_status"];
            if (runtime.isRunCancellationPending) {
              throw new CommandError(
                "target_session_running",
                `Refusing to steer session "${args.session_id}" while cancellation is pending; use --if-running queue or wait for cancellation to finish.`,
              );
            }
            await steerPromptInSession(
              args.session_id,
              args.prompt,
              undefined,
              sendOptions,
              {
                throwOnError: true,
                queueIfUnavailable: true,
                onDelivery: (delivery) => {
                  sendStatus =
                    delivery === "queued"
                      ? "queued"
                      : delivery === "steer_failed"
                        ? "not_delivered"
                        : delivery === "steer_unconfirmed"
                          ? "delivery_unconfirmed"
                          : "steered";
                },
              },
            );
            return sendStatus === "queued"
              ? queued()
              : { session_id: session.id, send_status: sendStatus };
          }

          case "queue":
            chatStore.enqueueTransportReadyMessage(
              args.session_id,
              sendPayload,
            );
            return queued();

          default:
            throw new Error(
              `Unhandled if_running mode: ${String(args.if_running satisfies never)}`,
            );
        }
      }

      const project = session.projectId
        ? await findProjectOrThrow(session.projectId)
        : null;
      await ctx.recheck?.();
      const firstSend = acceptFirstSend(
        args.session_id,
        createDeferredQueuedMessagePayload(sendPayload),
        { startupName: args.startup_name, project },
      );
      if (firstSend.needsName) {
        throw new CommandError(
          "workspace_name_required",
          "This session needs a workspace startup name before its first send.",
        );
      }
      if (firstSend.accepted) {
        return queued();
      }
      if (
        (chatStore.queuedMessageBySession[args.session_id]?.length ?? 0) > 0
      ) {
        chatStore.enqueueTransportReadyMessage(args.session_id, sendPayload);
        return queued();
      }

      const retryRecord = {
        kind: "transport-ready" as const,
        recordId: crypto.randomUUID(),
        payload: sendPayload,
      };
      try {
        await ctx.recheck?.();
        await sendPromptToExistingSessionInBackground(
          args.session_id,
          args.prompt,
          () => {
            const liveChatStore = useChatStore.getState();
            assertQueuedSessionReady(
              liveChatStore.getSessionRuntime(args.session_id),
              (liveChatStore.queuedMessageBySession[args.session_id]?.length ??
                0) === 0,
            );
          },
          {
            returnOnDispatch: true,
            sendOptions,
            onPromptNotAccepted: () => {
              useChatStore
                .getState()
                .restoreUnacceptedQueuedMessage(args.session_id, retryRecord);
            },
            validateHydratedTranscript: () => {
              if (
                args.delivery_id &&
                hasAcceptedFlockctlDelivery(args.session_id, args.delivery_id)
              ) {
                throw new FlockctlDeliveryAlreadyAcceptedError();
              }
            },
          },
        );
      } catch (error) {
        if (accountQuotaWaitData(error)?.promptNotAccepted === true) {
          useChatStore
            .getState()
            .restoreUnacceptedQueuedMessage(args.session_id, retryRecord);
          return queued(error);
        }
        if (error instanceof FlockctlDeliveryAlreadyAcceptedError) {
          return { session_id: session.id, send_status: "deduplicated" };
        }
        if (error instanceof SessionDispatchContentionError) {
          if (args.if_running === "queue") {
            useChatStore
              .getState()
              .enqueueTransportReadyMessage(args.session_id, sendPayload);
            return queued();
          }
          throw new CommandError(
            "target_session_running",
            runningTargetMessage(args.session_id),
          );
        }
        if (error instanceof SessionDispatchUnresolvedError) {
          throw new CommandError("invalid_args", error.message);
        }
        if (error instanceof PreCommitSendRejectedError) {
          if (args.if_running === "queue") {
            useChatStore
              .getState()
              .enqueueTransportReadyMessage(args.session_id, sendPayload);
            return queued();
          }
          throw new CommandError(
            "target_session_running",
            runningTargetMessage(args.session_id),
          );
        }
        if (error instanceof CommandError) {
          throw error;
        }
        throw new Error(formatAcpErrorMessage(error));
      }
      return { session_id: session.id, send_status: "dispatched" };
    } finally {
      releaseDeliveryReservation?.();
    }
  },
});
