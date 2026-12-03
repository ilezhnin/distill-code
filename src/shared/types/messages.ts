import type {
  Annotations,
  CompactionUpdate,
  ImageContent as AcpImageContent,
  Role,
  TextContent as AcpTextContent,
  ToolCallLocation as AcpToolCallLocation,
  ToolCallStatus as AcpToolCallStatus,
  ToolKind,
} from "@agentclientprotocol/sdk";

// ── Wire types (re-exported from ACP SDK) ─────────────────────────────
//
// These are the exact types that come off the ACP WebSocket. We re-export
// them so feature code imports everything from this module. Aliases exist
// only for readability — no reshaping, no field-dropping.

export type { Annotations, Role, ToolKind };
export type ToolCallLocation = AcpToolCallLocation;

export type VoiceSpeechStatus =
  | "speaking"
  | "spoken"
  | "interrupted"
  | "notSpoken"
  | "failed";

export interface VoiceSpeechState {
  status: VoiceSpeechStatus;
}

/** ACP TextContent with discriminator and local voice playback state. */
export type TextContent = AcpTextContent & {
  type: "text";
  speech?: VoiceSpeechState;
};

/** ACP ImageContent with discriminator. */
export type ImageContent = AcpImageContent & { type: "image" };

/**
 * Tool call execution status.
 *
 * The four ACP wire values plus `"stopped"`, a renderer-only extension
 * for user-cancelled tool calls.
 */
export type ToolCallStatus = AcpToolCallStatus | "stopped";

// ── Message role ──────────────────────────────────────────────────────

/**
 * ACP defines `Role = "user" | "assistant"`. The renderer adds `"system"`
 * for locally-synthesized notification messages.
 */
export type MessageRole = Role | "system";

// ── Composer attachment drafts ────────────────────────────────────────

export type ChatAttachmentKind = "image" | "file" | "directory";

export interface ChatImageAttachmentDraft {
  id: string;
  kind: "image";
  name: string;
  path?: string;
  mimeType: string;
  base64: string;
  previewUrl: string;
}

export interface ChatFileAttachmentDraft {
  id: string;
  kind: "file";
  name: string;
  path?: string;
  mimeType?: string;
}

export interface ChatDirectoryAttachmentDraft {
  id: string;
  kind: "directory";
  name: string;
  path: string;
}

export type ChatAttachmentDraft =
  | ChatImageAttachmentDraft
  | ChatFileAttachmentDraft
  | ChatDirectoryAttachmentDraft;

// ── Renderer-only content block types ─────────────────────────────────
//
// These types have no ACP equivalent. They are synthesized by the
// notification handler from _meta payloads, tool call reductions, or
// local UI events.

export type MessageCompletionStatus =
  | "inProgress"
  | "completed"
  | "error"
  | "stopped";

export interface ToolChainSummary {
  summary: string;
  count: number;
}

export interface ToolRequestContent {
  type: "toolRequest";
  id: string;
  name: string;
  toolName?: string;
  extensionName?: string;
  arguments: Record<string, unknown>;
  status: ToolCallStatus;
  toolKind?: ToolKind;
  locations?: AcpToolCallLocation[];
  startedAt?: number;
  annotations?: Annotations;
  chainSummary?: ToolChainSummary;
  /** Output streamed by the harness; receiving bytes does not complete a tool. */
  terminalOutput?: string;
  /**
   * For subagent await/peek/cancel calls (e.g. goose `load <task-id>`): the
   * named source (custom agent/recipe) of the delegate that spawned the task,
   * resolved from the delegate's result in this session's transcript.
   */
  subagentAgentName?: string;
  /** Plain-language task recovered from the spawning delegate. */
  subagentTaskLabel?: string;
  /** The named Goose source owns a configured task when no instructions were supplied. */
  subagentTaskIsConfigured?: boolean;
}

export interface ToolResponseContent {
  historyResult?: { sessionId: string; eventId: number };
  type: "toolResponse";
  id: string;
  name: string;
  result: string;
  structuredContent?: unknown;
  isError: boolean;
  annotations?: Annotations;
}

export interface McpAppPayload {
  sessionId: string;
  toolCallId: string;
  toolCallTitle: string;
  source: "toolCallUpdateMeta";
  tool: {
    name: string;
    extensionName: string;
    resourceUri: string;
    meta?: Record<string, unknown>;
  };
  resource: {
    result: unknown;
    readError?: string;
  };
}

export interface McpAppContent {
  type: "mcpApp";
  id: string;
  payload: McpAppPayload;
}

export interface ThinkingContent {
  type: "thinking";
  text: string;
  annotations?: Annotations;
}

export interface RedactedThinkingContent {
  type: "redactedThinking";
  annotations?: Annotations;
}

export interface ReasoningContent {
  type: "reasoning";
  text: string;
  annotations?: Annotations;
}

export interface ActionRequiredContent {
  type: "actionRequired";
  id: string;
  actionType: "toolConfirmation" | "elicitation";
  message?: string;
  toolName?: string;
  arguments?: Record<string, unknown>;
  schema?: Record<string, unknown>;
  annotations?: Annotations;
}

/**
 * An optional call-to-action rendered alongside a system notification. Lets a
 * notification (e.g. a session-creation error) carry the fix the user should
 * take, so the action lives with its message instead of floating elsewhere.
 */
export type SystemNotificationAction =
  | {
      type: "editProject";
      projectId: string;
    }
  | {
      type: "openContextPanel";
    }
  | {
      /**
       * Ask a conductor for a new wave plan after a refused one. The manual
       * retry of decision Q2 — there is no automatic one.
       */
      type: "retryWavePlan";
      sessionId: string;
      /** Parser detail of the refused plan, quoted back to the model on retry. */
      detail?: string;
    }
  | {
      /**
       * Re-deliver a finished wave's digest after the conductor's answer could
       * not be read as a verdict. The manual retry of decision Q5 — the wave
       * went straight to `needsOperator`, no revision was spent, and nothing
       * happens again until the operator presses this.
       */
      type: "retryWaveDigest";
      sessionId: string;
      waveId: string;
    }
  | {
      /**
       * Send again a message whose turn was killed in flight. Manual on
       * purpose: the agent may have finished real work before it died, and
       * re-running it unasked could repeat a commit or a deletion.
       */
      type: "resendMessage";
      sessionId: string;
      text: string;
    };

/**
 * What the host measured around a compaction: how full the context window was
 * when it started and when it ended, and when each happened. A bridge that
 * does not count its context leaves the figures out.
 */
export interface CompactionMeasure {
  usedBefore?: number;
  usedAfter?: number;
  /** The size of the context window, in tokens. */
  size?: number;
  /** Epoch milliseconds. */
  startedAt?: number;
  endedAt?: number;
}

export interface SystemNotificationContent {
  type: "systemNotification";
  notificationType: "compaction" | "info" | "warning" | "error";
  text: string;
  compaction?: CompactionUpdate;
  compactionMeasure?: CompactionMeasure;
  action?: SystemNotificationAction;
  annotations?: Annotations;
}

// ── Message ───────────────────────────────────────────────────────────

export type MessageContent =
  | TextContent
  | ImageContent
  | ToolRequestContent
  | ToolResponseContent
  | McpAppContent
  | ThinkingContent
  | RedactedThinkingContent
  | ReasoningContent
  | ActionRequiredContent
  | SystemNotificationContent;

export interface MessageAttachment {
  type: "file" | "url" | "directory";
  name: string;
  path?: string;
  url?: string;
  mimeType?: string;
}

export interface MessageChip {
  id?: string;
  label: string;
  agentRole?: "active" | "mentioned";
  type: "agent" | "skill" | "extension" | "recipe";
}

export interface MessageMetadata {
  userVisible?: boolean;
  agentVisible?: boolean;
  delivery?: "steering" | "steer" | "steer_failed" | "steer_unconfirmed";
  steeringRequestId?: string;
  origin?:
    | "distillctl_cross_session"
    | "voice_conversation"
    | "operator_direct";
  distillSenderLabel?: string;
  distillDeliveryId?: string;
  /**
   * The delivery ids of the queued messages this one message carried to the
   * agent in a single turn; each still answers for its own delivery.
   */
  distillDeliveryIds?: string[];
  voiceUtteranceId?: string;
  attachments?: MessageAttachment[];
  chips?: MessageChip[];
  personaId?: string;
  personaName?: string;
  providerId?: string;
  targetPersonaId?: string;
  targetPersonaName?: string;
  completionStatus?: MessageCompletionStatus;
  /**
   * Why a reply with `completionStatus: "error"` stops where it does, in the
   * host's words: the bridge died under it, the provider refused mid-turn.
   * Comes from the transcript (the host records it with the turn's end), so
   * a reload shows it again.
   */
  failureReason?: string;
  /**
   * On the error notice of a send that failed: the user message whose turn
   * it was, so a reader of the notice can tell what it is about.
   */
  failedMessageId?: string;
  /**
   * The ids the agent itself gave the pieces of this reply, when they are not
   * the reply's own: at most the first one and the latest. A reply used to be
   * named after them (see `getReplayAssistantMessageId`), so what was filed
   * under a reply's id before the host's name took over is filed under one of
   * these. Read through `isMessageKnownAs`, never to name a message.
   */
  agentMessageIds?: string[];
}

export interface Message {
  id: string;
  role: MessageRole;
  created: number;
  content: MessageContent[];
  metadata?: MessageMetadata;
}

// ── Type guards ───────────────────────────────────────────────────────

export function isTextContent(c: MessageContent): c is TextContent {
  return c.type === "text";
}
export function isToolRequest(c: MessageContent): c is ToolRequestContent {
  return c.type === "toolRequest";
}
export function isThinking(c: MessageContent): c is ThinkingContent {
  return c.type === "thinking";
}
export function isReasoning(c: MessageContent): c is ReasoningContent {
  return c.type === "reasoning";
}
export function isActionRequired(
  c: MessageContent,
): c is ActionRequiredContent {
  return c.type === "actionRequired";
}
export function isSystemNotification(
  c: MessageContent,
): c is SystemNotificationContent {
  return c.type === "systemNotification";
}

// ── Helpers ───────────────────────────────────────────────────────────

/**
 * True when `isKnown` holds for any id a message may have been filed under:
 * its own, or one its agent gave it (`MessageMetadata.agentMessageIds`).
 *
 * For whoever acts on a settled message exactly once and remembers it by id —
 * wave plans, verdicts, memory and recall fences. Asking about the message's
 * own id alone forgets what was recorded while replies still went by their
 * agent's ids, and acts on those replies again.
 */
export function isMessageKnownAs(
  message: Pick<Message, "id" | "metadata">,
  isKnown: (messageId: string) => boolean,
): boolean {
  if (isKnown(message.id)) return true;
  const former = message.metadata?.agentMessageIds;
  return former ? former.some((id) => isKnown(id)) : false;
}

export function getTextContent(message: Message): string {
  return message.content
    .filter(isTextContent)
    .map((c) => c.text)
    .join("\n");
}

export function createUserMessage(
  text: string,
  attachments?: MessageAttachment[],
  chips?: MessageChip[],
): Message {
  return {
    id: crypto.randomUUID(),
    role: "user",
    created: Date.now(),
    content: [{ type: "text", text }],
    metadata: {
      userVisible: true,
      agentVisible: true,
      ...(attachments ? { attachments } : {}),
      ...(chips && chips.length > 0 ? { chips } : {}),
    },
  };
}

export function createSystemNotificationMessage(
  text: string,
  notificationType: SystemNotificationContent["notificationType"] = "info",
  action?: SystemNotificationAction,
): Message {
  return {
    id: crypto.randomUUID(),
    role: "system",
    created: Date.now(),
    content: [
      {
        type: "systemNotification",
        notificationType,
        text,
        ...(action && { action }),
      },
    ],
    metadata: {
      userVisible: true,
      agentVisible: false,
    },
  };
}
