import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Check, FileText, FolderClosed, ImageIcon } from "lucide-react";
import { IconRobot } from "@tabler/icons-react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { useLinkSafetyGate } from "@/shared/ui/ai-elements/link-safety-modal";
import { cn } from "@/shared/lib/cn";
import { useLocaleFormatting } from "@/shared/i18n";
import { useAgentStore } from "@/features/agents/stores/agentStore";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { getCatalogEntryFromEntries } from "@/features/providers/providerCatalog";
import { useProviderCatalogStore } from "@/features/providers/stores/providerCatalogStore";
import {
  getProviderIcon,
  formatProviderLabel,
} from "@/shared/ui/icons/ProviderIcons";
import {
  useTranscriptActiveStreamingProtection,
  useTranscriptOpenOverlayProtection,
  useTranscriptRowRootAdapter,
  useTranscriptRowStateAdapter,
} from "@/features/chat/transcript/row-state";
import { SeasonalOrnament } from "@/shared/seasonal/visuals/runtime";
import { AvatarVisual } from "@/shared/ui/avatar-visual";
import { MessageResponse } from "@/shared/ui/ai-elements/message";
import {
  RunnableCodeBlock,
  type RunCommandOptions,
} from "@/shared/ui/ai-elements/runnable-code-block";
import {
  Reasoning,
  ReasoningTrigger,
  ReasoningContent,
} from "@/shared/ui/ai-elements/reasoning";
import { ToolChainCards, type ToolChainItem } from "./ToolChainCards";
import { ClickableImage } from "./ClickableImage";
import { CompactionNotice } from "./CompactionNotice";
import { SystemNoticeLine } from "./SystemNoticeLine";
import { MarkdownImage } from "./MarkdownImage";
import { LocalImageLinkPreviews } from "./LocalImageLinkPreviews";
import { resolveImageContentSrc } from "./resolveImageContentSrc";
import { useArtifactActionsContext } from "@/features/chat/hooks/ArtifactPolicyContext";
import { useArtifactLinkHandler } from "@/features/chat/hooks/useArtifactLinkHandler";
import { LocalMarkdownLinkProvider } from "@/shared/ui/ai-elements/local-link-context";
import { detectProviderErrorNotice } from "@/features/chat/lib/providerErrorNotice";
import { hasNamedSender } from "@/features/chat/lib/queuedMessageOrigin";
import {
  automationTurn,
  automationSenderKind,
} from "@/features/chat-automation/automationProtocol";
import { GOAL_STATE_FENCE } from "@/features/chat-automation/commands";
import { LOOP_STATE_FENCE } from "@/features/chat-automation/loopCommands";
import type { CustomRenderer } from "streamdown";
import { RUNNABLE_SHELL_LANGUAGES } from "@/shared/lib/runnableShellCommand";
import type {
  Message,
  MessageAttachment,
  MessageContent,
  TextContent,
  ImageContent,
  ToolResponseContent,
  ThinkingContent,
  ReasoningContent as ReasoningContentType,
  SystemNotificationContent,
} from "@/shared/types/messages";
import { getTextContent } from "@/shared/types/messages";
import { LinkifiedText } from "@/shared/ui/LinkifiedText";
import { MessageBubbleActions } from "./MessageBubbleActions";
import { MessageMetadataChip } from "./MessageMetadataChip";
import {
  couldOverflowUserMessagePreview,
  UserMessageClamp,
} from "./UserMessageClamp";
import { ImageLightbox } from "@/shared/ui/ImageLightbox";
import { VoiceSpeechStatusIndicator } from "./VoiceSpeechStatusIndicator";
import {
  NO_HARNESS_BRIGADE,
  selectHarnessBrigade,
} from "@/features/chat/lib/harnessBrigade";
import { HarnessBrigadeRow } from "./HarnessBrigadeRow";
import {
  requestWaveReplan,
  retryWaveDigest,
} from "@/features/conductor/waveRetry";
import { resendUnansweredMessage } from "@/features/chat/lib/unansweredSend";
import {
  isDigestMessage,
  parseDigestEnvelope,
} from "@/features/conductor/waveDigest";
import { ConductorDigestCard } from "@/features/conductor/ui/ConductorDigestCard";
import { useConductorTranscript } from "@/features/conductor/ConductorTranscriptContext";
import { TurnAgentFooter } from "@/features/conductor/ui/TurnAgentFooter";
import { WorkerBriefHeader } from "@/features/conductor/ui/WorkerBriefHeader";

const automationStateRenderer: CustomRenderer = {
  language: [GOAL_STATE_FENCE, LOOP_STATE_FENCE],
  component: () => null,
};

interface MessageAttachmentPreviewItem {
  key: string;
  attachment: MessageAttachment;
  attachmentIndex: number;
  imageSrc: string | null;
  imageContentIndex?: number;
}

const EMPTY_MESSAGE_ATTACHMENTS: readonly MessageAttachment[] = [];

function isImageAttachment(attachment: MessageAttachment): boolean {
  return attachment.mimeType?.toLowerCase().startsWith("image/") ?? false;
}

function getAttachmentExtension(attachment: MessageAttachment): string {
  if (attachment.type === "directory") {
    return "DIR";
  }

  const trimmedName = attachment.name.trim();
  const lastDot = trimmedName.lastIndexOf(".");
  if (lastDot > 0 && lastDot < trimmedName.length - 1) {
    return trimmedName.slice(lastDot + 1, lastDot + 6).toUpperCase();
  }

  const subtype = attachment.mimeType?.split("/")[1]?.split(/[;+]/)[0];
  return subtype ? subtype.slice(0, 5).toUpperCase() : "FILE";
}

function resolveAttachmentImageSrc(
  attachment: MessageAttachment,
  imageContent: ImageContent | undefined,
  isPathAllowed: (path: string) => boolean,
): string | null {
  const contentSrc = imageContent
    ? resolveImageContentSrc(imageContent, isPathAllowed)
    : null;
  if (contentSrc) {
    return contentSrc;
  }

  if (!isImageAttachment(attachment)) {
    return null;
  }

  if (attachment.path) {
    return convertFileSrc(attachment.path, "asset");
  }

  return attachment.url ?? null;
}

function buildAttachmentPreviewItems(
  attachments: readonly MessageAttachment[],
  content: readonly MessageContent[],
  isPathAllowed: (path: string) => boolean,
): MessageAttachmentPreviewItem[] {
  const imageContentBlocks = content.flatMap((block, contentIndex) =>
    block.type === "image"
      ? [{ block: block as ImageContent, contentIndex }]
      : [],
  );
  const imageAttachmentCount = attachments.filter(isImageAttachment).length;
  const canPairImageContent =
    imageContentBlocks.length === imageAttachmentCount;
  let imageContentCursor = 0;

  return attachments.map((attachment, attachmentIndex) => {
    const imageContent =
      canPairImageContent && isImageAttachment(attachment)
        ? imageContentBlocks[imageContentCursor++]
        : undefined;

    return {
      key: `${attachment.type}-${attachment.path ?? attachment.url ?? attachment.name}-${attachmentIndex}`,
      attachment,
      attachmentIndex,
      imageSrc: resolveAttachmentImageSrc(
        attachment,
        imageContent?.block,
        isPathAllowed,
      ),
      ...(imageContent ? { imageContentIndex: imageContent.contentIndex } : {}),
    };
  });
}

function collectAttachedImageContentIndexes(
  attachmentItems: readonly MessageAttachmentPreviewItem[],
): Set<number> {
  return new Set(
    attachmentItems.flatMap((item) =>
      item.imageContentIndex == null ? [] : [item.imageContentIndex],
    ),
  );
}

function MessageAttachmentTile({
  item,
  onViewImage,
}: {
  item: MessageAttachmentPreviewItem;
  onViewImage: (item: MessageAttachmentPreviewItem) => void;
}) {
  const { t } = useTranslation("chat");
  const { openResolvedPath } = useArtifactActionsContext();
  const { openExternalUrl, linkSafetyModal } = useLinkSafetyGate();
  const { attachment, imageSrc } = item;
  const reportOpenFailure = () => {
    toast.error(t("artifactChips.openFailed", { name: attachment.name }));
  };
  const [failedImageSrc, setFailedImageSrc] = useState<string | null>(null);
  const displayedImageSrc =
    imageSrc && failedImageSrc !== imageSrc ? imageSrc : null;
  const canOpen = Boolean(
    displayedImageSrc || attachment.path || attachment.url,
  );
  const extension = getAttachmentExtension(attachment);
  const Icon =
    attachment.type === "directory"
      ? FolderClosed
      : isImageAttachment(attachment)
        ? ImageIcon
        : FileText;

  return (
    <>
      <button
        type="button"
        data-role="message-attachment-tile"
        onClick={() => {
          if (displayedImageSrc) {
            onViewImage(item);
            return;
          }
          // A tile outlives its file: the attachment can be moved or deleted, or
          // the opener scope can refuse the path. Say so instead of leaving the
          // click to do nothing and log an unhandled rejection.
          if (attachment.path) {
            void openResolvedPath(attachment.path).catch(reportOpenFailure);
            return;
          }
          if (attachment.url) {
            openExternalUrl(attachment.url);
          }
        }}
        disabled={!canOpen}
        className={cn(
          "group relative flex size-16 shrink-0 overflow-hidden rounded-xl border border-border/70 bg-background/50 text-left shadow-sm transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          canOpen
            ? "hover:border-foreground/20 hover:bg-muted/70"
            : "cursor-default opacity-75",
        )}
        aria-label={
          displayedImageSrc
            ? t("attachments.viewFullSize", { name: attachment.name })
            : canOpen
              ? t("attachments.open", { name: attachment.name })
              : t("attachments.unavailable", { name: attachment.name })
        }
        title={attachment.path ?? attachment.url ?? attachment.name}
      >
        {displayedImageSrc ? (
          <>
            <img
              src={displayedImageSrc}
              alt=""
              onError={() => setFailedImageSrc(displayedImageSrc)}
              className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.03]"
            />
            <span className="absolute bottom-1 right-1 rounded bg-background/85 px-1 text-[9px] font-medium leading-4 text-foreground shadow-sm backdrop-blur-sm">
              {extension}
            </span>
          </>
        ) : (
          <span className="flex h-full w-full flex-col items-center justify-center gap-1 px-1.5 text-center">
            <Icon className="size-5 text-muted-foreground" aria-hidden="true" />
            <span className="max-w-full truncate rounded bg-muted px-1.5 py-0.5 text-[9px] font-medium leading-none text-muted-foreground">
              {extension}
            </span>
          </span>
        )}
        <span className="sr-only">{attachment.name}</span>
      </button>
      {linkSafetyModal}
    </>
  );
}

function MessageAttachmentGrid({
  items,
}: {
  items: readonly MessageAttachmentPreviewItem[];
}) {
  const { t } = useTranslation("chat");
  const [lightboxImageIndex, setLightboxImageIndex] = useState<number | null>(
    null,
  );
  const imageItems = items.filter((item) => item.imageSrc);
  const currentLightboxItem =
    lightboxImageIndex == null
      ? null
      : (imageItems[lightboxImageIndex] ?? null);

  useTranscriptOpenOverlayProtection({
    open: Boolean(currentLightboxItem),
    overlayKind: "lightbox",
    overlayId: "attachment-image-lightbox",
  });

  useEffect(() => {
    if (imageItems.length === 0) {
      setLightboxImageIndex(null);
      return;
    }

    if (lightboxImageIndex != null && lightboxImageIndex >= imageItems.length) {
      setLightboxImageIndex(imageItems.length - 1);
    }
  }, [imageItems.length, lightboxImageIndex]);

  if (items.length === 0) {
    return null;
  }

  return (
    <>
      <fieldset
        data-role="message-attachments"
        aria-label={t("attachments.groupLabel", { count: items.length })}
        className="m-0 mb-2 flex min-w-0 flex-wrap gap-2 border-0 p-0"
      >
        {items.map((item) => (
          <MessageAttachmentTile
            key={item.key}
            item={item}
            onViewImage={(selectedItem) => {
              const imageIndex = imageItems.findIndex(
                (imageItem) => imageItem.key === selectedItem.key,
              );
              setLightboxImageIndex(imageIndex >= 0 ? imageIndex : null);
            }}
          />
        ))}
      </fieldset>
      <ImageLightbox
        src={currentLightboxItem?.imageSrc ?? ""}
        downloadFilename={currentLightboxItem?.attachment.name}
        alt={
          currentLightboxItem
            ? t("attachments.previewAlt", {
                name: currentLightboxItem.attachment.name,
              })
            : t("attachments.imagePreviewTitle")
        }
        open={Boolean(currentLightboxItem)}
        onOpenChange={(open) => {
          if (!open) {
            setLightboxImageIndex(null);
          }
        }}
        onPrevious={
          imageItems.length > 1
            ? () =>
                setLightboxImageIndex((current) =>
                  current == null
                    ? current
                    : (current - 1 + imageItems.length) % imageItems.length,
                )
            : undefined
        }
        onNext={
          imageItems.length > 1
            ? () =>
                setLightboxImageIndex((current) =>
                  current == null ? current : (current + 1) % imageItems.length,
                )
            : undefined
        }
      />
    </>
  );
}

interface MessageBubbleProps {
  message: Message;
  isStreaming?: boolean;
  actionsAlwaysVisible?: boolean;
  animateEntry?: boolean;
  contentOverride?: readonly MessageContent[];
  contentContext?: readonly MessageContent[];
  /**
   * Earlier `delegate` tool calls, when this turn awaits a Goose background
   * task that a previous assistant message spawned. Supplied by the projection,
   * which is the only layer that sees the whole transcript; the bubble never
   * holds one itself.
   */
  subagentLinkage?: ReadonlyArray<{ content: readonly MessageContent[] }>;
  /**
   * The text is what the agent had said when its turn ended in tool calls,
   * not the answer it meant to give. Said under it, so partial output reads
   * as output and not as the result.
   */
  partialAnswer?: boolean;
  actionMessageId?: string;
  fragmentRole?: "single" | "start" | "middle" | "end";
  onCopy?: () => void;
  onRetryMessage?: (messageId: string) => void;
  onEditMessage?: (messageId: string) => void;
  onRemoveMessage?: (messageId: string) => void;
  onJumpToResponseStart?: (messageId: string) => void;
  onForkFromMessage?: (messageId: string) => void;
  showJumpToResponseStartHint?: boolean;
  onJumpToResponseStartHintClose?: (messageId: string) => void;
  onJumpToResponseStartHintDismiss?: (messageId: string) => void;
  onRunShellCommand?: (command: string, options?: RunCommandOptions) => void;
  onEditProject?: (projectId: string) => void;
  onChangeFolder?: () => void;
  onOpenContextPanel?: () => void;
}

interface ContentSection {
  key: string;
  type: "single" | "toolChain";
  items: MessageContent[] | ToolChainItem[];
}

function filterUserVisibleContent(content: MessageContent[]): MessageContent[] {
  return content.filter((b) => {
    const aud = "annotations" in b ? b.annotations?.audience : undefined;
    return !aud || aud.length === 0 || aud.includes("user");
  });
}

function findMatchingToolChainIndex(
  items: ToolChainItem[],
  response: ToolResponseContent,
): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!item.request || item.response) {
      continue;
    }
    if (item.request.id === response.id) {
      return index;
    }
  }

  if (!response.name) {
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      if (item.request && !item.response) {
        return index;
      }
    }
  }

  return -1;
}

function groupContentSections(content: MessageContent[]): ContentSection[] {
  const sections: ContentSection[] = [];
  let currentToolChain: ToolChainItem[] = [];
  let currentToolChainKey: string | null = null;

  const flushToolChain = () => {
    if (currentToolChain.length > 0) {
      sections.push({
        key: currentToolChainKey ?? currentToolChain[0]?.key ?? "tool-chain",
        type: "toolChain",
        items: [...currentToolChain],
      });
      currentToolChain = [];
      currentToolChainKey = null;
    }
  };

  for (const [index, block] of content.entries()) {
    if (block.type === "toolRequest") {
      currentToolChainKey ??= `tool-chain-${block.id}-${index}`;
      currentToolChain.push({
        key: `tool-request-${block.id}-${index}`,
        request: block,
      });
      continue;
    }

    if (block.type === "toolResponse") {
      const matchingIndex = findMatchingToolChainIndex(currentToolChain, block);
      if (matchingIndex !== -1) {
        const requestName = currentToolChain[matchingIndex].request?.name ?? "";
        currentToolChain[matchingIndex] = {
          ...currentToolChain[matchingIndex],
          response: {
            ...block,
            name: block.name || requestName,
          },
        };
        continue;
      }
      currentToolChainKey ??= `tool-chain-${block.id}-${index}`;
      currentToolChain.push({
        key: `tool-response-${block.id}-${index}`,
        response: block,
      });
      continue;
    }

    flushToolChain();
    sections.push({
      key: `${block.type}-${"id" in block ? String(block.id) : index}`,
      type: "single",
      items: [block],
    });
  }

  flushToolChain();

  return sections;
}

function resolveNotificationAction(
  action: SystemNotificationContent["action"],
  options: {
    onEditProject?: (projectId: string) => void;
    onChangeFolder?: () => void;
    onOpenContextPanel?: () => void;
    editProjectLabel?: string;
    changeFolderLabel?: string;
    retryWavePlanLabel?: string;
    retryWaveDigestLabel?: string;
    resendMessageLabel?: string;
  },
): { label?: string; onClick: () => void } | null {
  if (!action) {
    return null;
  }
  const { onEditProject, onChangeFolder, onOpenContextPanel } = options;
  // The conductor's refused-plan notice carries its own target session, so it
  // needs no host wiring: pressing it asks that conductor for a new plan.
  if (action.type === "retryWavePlan") {
    return {
      label: options.retryWavePlanLabel,
      onClick: () => requestWaveReplan(action.sessionId, action.detail),
    };
  }
  // The unreadable-verdict retry of Q5: re-deliver the wave's digest so the
  // conductor gets another chance to judge it. Self-contained like the plan
  // retry — the notice carries both the session and the wave.
  if (action.type === "retryWaveDigest") {
    return {
      label: options.retryWaveDigestLabel,
      onClick: () => retryWaveDigest(action.sessionId, action.waveId),
    };
  }
  // The interrupted-turn retry: the notice carries the session and the words,
  // so pressing it needs no host wiring either.
  if (action.type === "resendMessage") {
    return {
      label: options.resendMessageLabel,
      onClick: () => resendUnansweredMessage(action.sessionId, action.text),
    };
  }
  if (action.type === "editProject" && onEditProject) {
    return {
      label: options.editProjectLabel,
      onClick: () => onEditProject(action.projectId),
    };
  }
  // editProject falls back to the folder picker when no project-settings
  // surface exists (popped-out session windows pass no onEditProject).
  // Prefer opening the folder picker directly (onChangeFolder); showing the
  // context panel is only a legacy fallback for hosts without the picker.
  if (action.type === "openContextPanel" || action.type === "editProject") {
    const onClick = onChangeFolder ?? onOpenContextPanel;
    if (onClick) {
      return {
        label: options.changeFolderLabel,
        onClick,
      };
    }
  }
  return null;
}

function renderContentBlock(
  content: MessageContent,
  index: number,
  options: {
    defaultImageAlt: string;
    redactedThinking: string;
    voiceSpeechSpeakingLabel: string;
    voiceSpeechSpokenLabel: string;
    voiceSpeechInterruptedLabel: string;
    voiceSpeechNotSpokenLabel: string;
    voiceSpeechFailedLabel: string;
    contentBlocks: readonly MessageContent[];
    /**
     * Whether a local file an image block names may be rendered. Image block
     * URIs are agent-supplied, so they are scoped to the chat's folders the
     * same way inline Markdown images are.
     */
    isLocalImagePathAllowed: (path: string) => boolean;
    codeRenderers?: CustomRenderer[];
    onEditProject?: (projectId: string) => void;
    onChangeFolder?: () => void;
    onOpenContextPanel?: () => void;
    editProjectLabel?: string;
    changeFolderLabel?: string;
    retryWavePlanLabel?: string;
    retryWaveDigestLabel?: string;
    resendMessageLabel?: string;
    stateKey?: string;
    resolveProviderErrorNotice?: (text: string) => string | null;
  },
  isStreamingMsg?: boolean,
  isUserMessage?: boolean,
) {
  switch (content.type) {
    case "text": {
      const tc = content as TextContent;
      if (isUserMessage) {
        if (!tc.text.trim()) {
          return null;
        }
        return <LinkifiedText key={`text-${index}`} text={tc.text} />;
      }
      const providerErrorNotice =
        options.resolveProviderErrorNotice?.(tc.text) ?? null;
      const displayText = providerErrorNotice ?? tc.text;
      const speechStatus = tc.speech?.status;
      const speechLabel = speechStatus
        ? {
            speaking: options.voiceSpeechSpeakingLabel,
            spoken: options.voiceSpeechSpokenLabel,
            interrupted: options.voiceSpeechInterruptedLabel,
            notSpoken: options.voiceSpeechNotSpokenLabel,
            failed: options.voiceSpeechFailedLabel,
          }[speechStatus]
        : null;
      return (
        <div
          key={`text-${index}`}
          data-voice-speech-status={speechStatus}
          className={cn(
            speechStatus === "interrupted" && "line-through opacity-70",
          )}
        >
          {speechStatus && speechLabel ? (
            <VoiceSpeechStatusIndicator
              status={speechStatus}
              label={speechLabel}
            />
          ) : null}
          <MessageResponse
            isAnimating={isStreamingMsg}
            mode={isStreamingMsg ? "streaming" : "static"}
            codeRenderers={options.codeRenderers}
            imageRenderer={MarkdownImage}
          >
            {displayText}
          </MessageResponse>
          <LocalImageLinkPreviews text={displayText} />
        </div>
      );
    }
    case "image": {
      const ic = content as ImageContent;
      // Prefer inline base64 `data` over a `file://` `uri` (which the webview
      // cannot load); convert local file URIs through the asset scheme.
      const src = resolveImageContentSrc(ic, options.isLocalImagePathAllowed);
      if (!src) {
        return null;
      }
      return (
        <ClickableImage
          key={`image-${index}`}
          src={src}
          alt={options.defaultImageAlt}
        />
      );
    }
    case "toolRequest":
    case "toolResponse":
      // Handled by groupContentSections toolChain rendering
      return null;
    case "mcpApp":
      // Embedded MCP app resources are not rendered.
      return null;
    case "thinking":
    case "reasoning": {
      const text = (content as ThinkingContent | ReasoningContentType).text;
      return (
        <Reasoning
          key={`${content.type}-${index}`}
          isStreaming={isStreamingMsg}
          defaultOpen={false}
          stateKey={options.stateKey}
        >
          <ReasoningTrigger />
          <ReasoningContent>{text}</ReasoningContent>
        </Reasoning>
      );
    }
    case "redactedThinking":
      return (
        <div
          key={`redacted-${index}`}
          className="text-xs italic text-muted-foreground"
        >
          {options.redactedThinking}
        </div>
      );
    case "systemNotification": {
      const sn = content as SystemNotificationContent;
      if (sn.compaction)
        return (
          <CompactionNotice
            key={`notification-${index}`}
            compaction={sn.compaction}
            measure={sn.compactionMeasure}
          />
        );
      const notificationAction = resolveNotificationAction(sn.action, options);
      if (sn.notificationType === "compaction") {
        return (
          <div
            key={`notification-${index}`}
            className="inline-flex items-center justify-center gap-2 rounded-md border border-success/30 bg-success/10 p-2 text-xs font-medium text-success"
          >
            <Check className="size-3.5 shrink-0" />
            <span>{sn.text}</span>
          </div>
        );
      }
      return (
        <SystemNoticeLine
          key={`notification-${index}`}
          kind={sn.notificationType}
          text={sn.text}
          action={notificationAction}
        />
      );
    }
    default:
      return null;
  }
}

export const MessageBubble = memo(function MessageBubble({
  message,
  isStreaming,
  actionsAlwaysVisible = false,
  animateEntry = true,
  contentOverride,
  contentContext,
  subagentLinkage,
  partialAnswer,
  actionMessageId = message.id,
  fragmentRole,
  onRetryMessage,
  onEditMessage,
  onRemoveMessage,
  onJumpToResponseStart,
  onForkFromMessage,
  showJumpToResponseStartHint,
  onJumpToResponseStartHintClose,
  onJumpToResponseStartHintDismiss,
  onRunShellCommand,
  onEditProject,
  onChangeFolder,
  onOpenContextPanel,
}: MessageBubbleProps) {
  const { t } = useTranslation(["chat", "common"]);
  const { formatDate } = useLocaleFormatting();
  const conductorTranscript = useConductorTranscript();
  const { role, content: rawContent, created } = message;
  // Only user messages carry annotated blocks; skip the filter for others.
  const content = contentOverride
    ? [...contentOverride]
    : role === "user"
      ? filterUserVisibleContent(rawContent)
      : rawContent;
  const renderingContext = contentContext ?? content;
  const { openLocalLink, pathNotice } = useArtifactLinkHandler();
  const { isPathWithinTrustedRoots: isLocalImagePathAllowed } =
    useArtifactActionsContext();
  const persona = useAgentStore((state) =>
    message.metadata?.personaId
      ? state.getPersonaById(message.metadata.personaId)
      : undefined,
  );
  const { isCopied: isCopyConfirmed, copyToClipboard } = useCopyToClipboard();
  const hasPersonaAvatar = Boolean(persona?.avatar);
  const catalogEntries = useProviderCatalogStore((state) => state.entries);
  const codeRenderers = useMemo<CustomRenderer[]>(
    () =>
      onRunShellCommand
        ? [
            automationStateRenderer,
            {
              language: [...RUNNABLE_SHELL_LANGUAGES],
              component: (props) => (
                <RunnableCodeBlock {...props} onRun={onRunShellCommand} />
              ),
            },
          ]
        : [automationStateRenderer],
    [onRunShellCommand],
  );
  const resolveProviderErrorNotice = useMemo(() => {
    if (role !== "assistant") {
      return undefined;
    }
    return (text: string) => {
      const kind = detectProviderErrorNotice(text);
      return kind ? t(`message.providerError.${kind}`) : null;
    };
  }, [role, t]);
  const rowRootAttributes = useTranscriptRowRootAdapter();
  const { updateRowState } = useTranscriptRowStateAdapter();
  const hadPathNoticeRef = useRef(false);
  const hadCopyConfirmationRef = useRef(false);

  useTranscriptActiveStreamingProtection(Boolean(isStreaming));

  useEffect(() => {
    if (!pathNotice && !hadPathNoticeRef.current) {
      return;
    }

    hadPathNoticeRef.current = Boolean(pathNotice);
    updateRowState(
      (current) => ({
        ...current,
        pathNoticeText: pathNotice || undefined,
      }),
      { markRecent: Boolean(pathNotice) },
    );
  }, [pathNotice, updateRowState]);

  useEffect(() => {
    if (!isCopyConfirmed && !hadCopyConfirmationRef.current) {
      return;
    }

    hadCopyConfirmationRef.current = isCopyConfirmed;
    updateRowState(
      (current) => ({
        ...current,
        copyConfirmedUntilMs: isCopyConfirmed ? Date.now() + 2000 : undefined,
      }),
      { markRecent: isCopyConfirmed },
    );
  }, [isCopyConfirmed, updateRowState]);

  const isUser = role === "user";
  const messageAttachments =
    message.metadata?.attachments ?? EMPTY_MESSAGE_ATTACHMENTS;
  const attachmentPreviewItems = useMemo(
    () =>
      isUser
        ? buildAttachmentPreviewItems(
            messageAttachments,
            content,
            isLocalImagePathAllowed,
          )
        : [],
    [isUser, messageAttachments, content, isLocalImagePathAllowed],
  );
  const attachedImageContentIndexes = useMemo(
    () => collectAttachedImageContentIndexes(attachmentPreviewItems),
    [attachmentPreviewItems],
  );
  const visibleContent = useMemo(
    () =>
      attachedImageContentIndexes.size === 0
        ? content
        : content.filter(
            (block, index) =>
              block.type !== "image" || !attachedImageContentIndexes.has(index),
          ),
    [attachedImageContentIndexes, content],
  );
  const messageChips = message.metadata?.chips ?? [];

  // Skip empty user bubbles (all blocks filtered as assistant-only).
  if (role === "user" && content.length === 0) return null;

  const textContent = content
    .filter((c): c is TextContent => c.type === "text")
    .map((c) => c.text)
    .join("\n");
  const automatedTurn = isUser
    ? automationTurn(textContent, message.metadata)
    : undefined;
  const renderedContent = visibleContent;
  const actionTextContent = fragmentRole
    ? rawContent
        .filter((c): c is TextContent => c.type === "text")
        .map((c) => c.text)
        .join("\n")
    : textContent;
  if (role === "system") {
    return (
      <div className="flex py-1" {...rowRootAttributes}>
        <div className="w-full min-w-0 space-y-1 text-xs text-muted-foreground">
          {content.map((c, i) =>
            renderContentBlock(c, i, {
              defaultImageAlt: t("message.defaultImageAlt"),
              redactedThinking: t("message.redactedThinking"),
              voiceSpeechSpeakingLabel: t("message.voiceSpeechSpeakingLabel"),
              voiceSpeechSpokenLabel: t("message.voiceSpeechSpokenLabel"),
              voiceSpeechInterruptedLabel: t(
                "message.voiceSpeechInterruptedLabel",
              ),
              voiceSpeechNotSpokenLabel: t("message.voiceSpeechNotSpokenLabel"),
              voiceSpeechFailedLabel: t("message.voiceSpeechFailedLabel"),
              contentBlocks: renderingContext,
              isLocalImagePathAllowed,
              onEditProject,
              onChangeFolder,
              onOpenContextPanel,
              editProjectLabel: t("toolbar.editProjectFolders"),
              changeFolderLabel: t("toolbar.changeFolder"),
              retryWavePlanLabel: t("conductor.wave.retry"),
              retryWaveDigestLabel: t("conductor.wave.verdict.retry"),
              resendMessageLabel: t("interruptedTurn.resend"),
              stateKey: `${c.type}-${i}`,
            }),
          )}
        </div>
      </div>
    );
  }
  const assistantProviderId = message.metadata?.providerId;
  const assistantProviderName = assistantProviderId
    ? (getCatalogEntryFromEntries(catalogEntries, assistantProviderId)
        ?.displayName ?? formatProviderLabel(assistantProviderId))
    : undefined;
  const assistantDisplayName =
    message.metadata?.personaName ??
    persona?.displayName ??
    assistantProviderName;
  const assistantProviderIcon = assistantProviderId
    ? getProviderIcon(assistantProviderId, "size-3.5")
    : null;
  const showPersonaGutterAvatar = Boolean(
    !isUser && (message.metadata?.personaId || hasPersonaAvatar),
  );
  const isFragmentMiddleOrEnd =
    fragmentRole === "middle" || fragmentRole === "end";
  const showLeadingAssistantChrome =
    !fragmentRole || fragmentRole === "start" || fragmentRole === "single";
  const canHostMessageActions =
    !fragmentRole || fragmentRole === "end" || fragmentRole === "single";
  const showMessageActions = !isStreaming && canHostMessageActions;
  // In-harness subagents of this turn. They have no session and no graph node,
  // so they are read straight off the tool calls; `renderingContext` is the
  // whole assistant message even when this bubble renders only its answer.
  // Only the answer bubble hosts the row — a companion block (image, MCP app)
  // shares the same turn context and must not repeat the chips.
  const hostsTurnFooters =
    !isUser &&
    canHostMessageActions &&
    renderedContent.every((block) => block.type === "text");
  // Chips live under the turn that owns them: children anchored to the turn's
  // message id, plus the unanchored fallback group on the latest host. A
  // bubble that renders a slice of a turn (its answer after the work rows)
  // has a derived id of its own, so the turn's id is the action id; only the
  // answer hosts them, never a companion block of the same turn.
  const hostsAgentFooter =
    canHostMessageActions &&
    (message.id === actionMessageId || hostsTurnFooters);
  const harnessBrigade = hostsTurnFooters
    ? selectHarnessBrigade({
        content: renderingContext,
        turnFinished: !isStreaming,
        ...(subagentLinkage ? { messages: subagentLinkage } : {}),
      })
    : NO_HARNESS_BRIGADE;
  // Reserve the action tray while the terminal assistant row is still
  // streaming so completion does not add pb-9 and nudge a bottom-pinned
  // transcript upward.
  const shouldReserveMessageActionSpace =
    showMessageActions || (!isUser && isStreaming && canHostMessageActions);
  const messageActionsArePersistentlyVisible =
    actionsAlwaysVisible || isCopyConfirmed;
  const outerSpacingClassName =
    fragmentRole === "start"
      ? "pt-1 pb-0"
      : fragmentRole === "middle"
        ? "py-0"
        : fragmentRole === "end"
          ? "pt-0 pb-1"
          : "py-1";
  const showAssistantIdentity = Boolean(
    !isUser &&
      showLeadingAssistantChrome &&
      !showPersonaGutterAvatar &&
      (assistantDisplayName || hasPersonaAvatar || assistantProviderIcon),
  );
  const isPendingSteerMessage =
    isUser && message.metadata?.delivery === "steering";
  const isFlockctlCrossSessionMessage =
    isUser && message.metadata?.origin === "distillctl_cross_session";
  // A monitor update is read all day, so it keeps its compact look. The look
  // rests on the sender label alone, which any flockctl caller can claim:
  // nothing a monitor delivers proves it is the chat's own yet.
  const isMonitorMessage =
    isFlockctlCrossSessionMessage &&
    message.metadata?.distillSenderLabel === "flock-monitor";
  const isUnconfirmedSteerMessage =
    isUser && message.metadata?.delivery === "steer_unconfirmed";
  const isFailedSteerMessage =
    isUser && message.metadata?.delivery === "steer_failed";
  // A brigade digest is a real cross-session user message; contract 3 says it
  // renders as a compact card rather than a chat bubble. The marker lives in
  // the text rather than in metadata on purpose — metadata does not survive
  // rehydration from ACP history, and a digest that lost its card on reload
  // would flood the transcript with report JSON.
  // Gated on the marker alone, never on the cross-session metadata: that
  // metadata is only restored for Goose replays, so gating on it would drop
  // the card — and dump the raw report JSON — after a reload on every other
  // harness.
  // What metadata is there does rule a message out. The marker is text, and
  // a session that sends this chat a message chooses its text; the card,
  // with its reports linked to the real agents, would then be that
  // session's to write. Every message a flockctl command delivers names its
  // sender and the app's digest never does, so one that names a sender
  // keeps its plain bubble whatever its first line says.
  const digestEnvelope =
    isUser && isDigestMessage(message) && !hasNamedSender(message.metadata)
      ? parseDigestEnvelope(getTextContent(message))
      : null;
  const senderKind = automationSenderKind(message.metadata?.distillDeliveryId);
  const distillSenderLabel =
    senderKind && isFlockctlCrossSessionMessage
      ? t(`automation.notice.sender.${senderKind}`)
      : isFlockctlCrossSessionMessage
        ? message.metadata?.distillSenderLabel
        : undefined;
  // The brief a worker was started with wears a header that says who the
  // worker is and who sent it, in place of the generic cross-session label.
  const workerBrief =
    isUser && conductorTranscript.workerBrief?.messageId === message.id
      ? conductorTranscript.workerBrief
      : undefined;
  const timestamp = (
    <span
      data-role="message-timestamp"
      className={cn(
        "shrink-0 whitespace-nowrap text-[13px] leading-relaxed text-muted-foreground",
        isUser ? "pl-1 pr-2" : "pl-2 pr-1",
      )}
    >
      {formatDate(created, {
        hour: "2-digit",
        minute: "2-digit",
      })}
    </span>
  );

  return (
    <div
      className={cn(
        "flex",
        outerSpacingClassName,
        animateEntry &&
          "animate-in fade-in duration-200 motion-reduce:animate-none",
        isUser ? "ml-auto flex-row-reverse gap-3" : "flex-row gap-3",
      )}
      data-role={isUser ? "user-message" : "assistant-message"}
      data-message-fragment-role={fragmentRole}
      {...rowRootAttributes}
    >
      {showPersonaGutterAvatar && showLeadingAssistantChrome ? (
        <div
          className="mt-0.5 flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-md"
          data-role="assistant-persona-avatar"
        >
          {assistantDisplayName ? (
            <span className="sr-only">{assistantDisplayName}</span>
          ) : null}
          <AvatarVisual
            avatar={persona?.avatar}
            className="h-full w-full object-contain"
            fallback={
              <div className="flex size-full items-center justify-center bg-muted/40">
                <IconRobot size={16} className="text-muted-foreground" />
              </div>
            }
          />
          <SeasonalOrnament slot="avatar" />
        </div>
      ) : showPersonaGutterAvatar && isFragmentMiddleOrEnd ? (
        <div
          aria-hidden="true"
          data-role="assistant-persona-avatar-spacer"
          className="size-9 shrink-0"
        />
      ) : null}
      <div
        className={cn(
          "flex min-w-0 flex-col",
          // A digest is a real user message but renders as a full-width system
          // card, so it must escape the user-bubble clamp here as well as on
          // the content box below — this wrapper is what actually bounds it.
          isUser && !digestEnvelope
            ? "max-w-[var(--chat-user-message-max-width)] items-end"
            : "w-full items-start",
        )}
      >
        <div
          data-role={
            isUser ? "user-message-content" : "assistant-message-content"
          }
          className={cn(
            "group relative min-w-0 flex flex-col gap-1",
            shouldReserveMessageActionSpace && "pb-9",
            isUser && !digestEnvelope
              ? "max-w-[var(--chat-user-message-max-width)] items-end"
              : "w-full items-start",
          )}
        >
          {showAssistantIdentity ? (
            <div className="mb-0.5 flex items-center gap-1 text-xs">
              {hasPersonaAvatar ? (
                <AvatarVisual
                  avatar={persona?.avatar}
                  className="h-5 w-5 rounded-full object-cover"
                />
              ) : assistantProviderIcon ? (
                <span className="flex h-5 w-5 items-center justify-center">
                  {assistantProviderIcon}
                </span>
              ) : (
                <span className="flex h-5 w-5 items-center justify-center">
                  <IconRobot size={14} className="text-muted-foreground" />
                </span>
              )}
              {assistantDisplayName ? (
                <span className="font-normal text-foreground">
                  {assistantDisplayName}
                </span>
              ) : null}
            </div>
          ) : null}

          {/* Local Markdown links inside this bubble report a failure below
              rather than as a toast; MarkdownLink routes them here. */}
          <LocalMarkdownLinkProvider value={openLocalLink}>
            <div
              data-slot={
                isUser && !digestEnvelope ? "user-message-bubble" : undefined
              }
              className={cn(
                "min-w-0 text-sm leading-relaxed",
                isUser && !digestEnvelope
                  ? cn(
                      "rounded-sm bg-message-user-bg px-4 py-2 font-normal leading-normal text-foreground",
                      // What the operator wrote is the one filled bubble in
                      // the transcript, ink on a light page as on the site.
                      // `dark` scopes the dark theme's tokens to the bubble,
                      // so everything inside it is drawn for an ink surface.
                      // A message another agent sent (a brief, a monitor
                      // line) stays a quiet tint: it can run long, and it is
                      // not the operator speaking.
                      isFlockctlCrossSessionMessage ||
                        automatedTurn ||
                        workerBrief
                        ? "[--message-user-bg:var(--muted)]"
                        : "dark",
                    )
                  : "w-full",
              )}
            >
              {workerBrief ? <WorkerBriefHeader {...workerBrief} /> : null}
              {((automatedTurn || isFlockctlCrossSessionMessage) &&
                !workerBrief) ||
              isPendingSteerMessage ||
              isUnconfirmedSteerMessage ||
              isFailedSteerMessage ? (
                <div className="mb-1 flex flex-col items-start gap-0.5 text-xs font-normal leading-4 text-muted-foreground">
                  {(automatedTurn || isFlockctlCrossSessionMessage) &&
                  !workerBrief ? (
                    <span
                      data-role="flockctl-cross-session-message-label"
                      className="leading-4"
                    >
                      {automatedTurn
                        ? t(`automation.turn.${automatedTurn.kind}`)
                        : isMonitorMessage
                          ? t("message.monitorLabel")
                          : distillSenderLabel
                            ? t("message.flockctlCrossSessionNamedLabel", {
                                sender: distillSenderLabel,
                              })
                            : t("message.flockctlCrossSessionLabel")}
                    </span>
                  ) : null}
                  {isUnconfirmedSteerMessage || isFailedSteerMessage ? (
                    <span data-role="steer-delivery-status">
                      {t(
                        isFailedSteerMessage
                          ? "message.steerFailedLabel"
                          : "message.steerUnconfirmedLabel",
                      )}
                    </span>
                  ) : null}
                  {isPendingSteerMessage ? (
                    <span
                      data-role="steer-pending-message-label"
                      className="leading-4"
                    >
                      {t("message.steerPendingLabel")}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {digestEnvelope ? (
                /* Each report leads back to the agent that wrote it — a digest
                 that names four executors and offers no way to any of them is
                 the same dead end the wait line used to be. */
                <ConductorDigestCard
                  body={digestEnvelope.body}
                  agents={conductorTranscript.children}
                  onOpen={
                    conductorTranscript.onOpenChild
                      ? (sessionId) =>
                          conductorTranscript.onOpenChild?.(
                            sessionId,
                            "openInTab",
                          )
                      : undefined
                  }
                />
              ) : null}
              {!digestEnvelope && isUser && messageChips.length > 0 && (
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  {messageChips.map((chip) => (
                    <MessageMetadataChip
                      key={`${chip.type}-${chip.id ?? chip.label}`}
                      chip={chip}
                    />
                  ))}
                </div>
              )}
              {!digestEnvelope && attachmentPreviewItems.length > 0 && (
                <MessageAttachmentGrid items={attachmentPreviewItems} />
              )}
              {automatedTurn && (
                <details className="text-sm">
                  <summary
                    className="cursor-pointer truncate"
                    title={automatedTurn.task}
                  >
                    {automatedTurn.task ||
                      t(`automation.turn.${automatedTurn.kind}`)}
                  </summary>
                  <p className="whitespace-pre-wrap break-words">
                    {automatedTurn.task}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t(`automation.instructions.${automatedTurn.kind}`)}
                  </p>
                </details>
              )}
              {(digestEnvelope || automatedTurn
                ? []
                : groupContentSections(renderedContent)
              ).map((section, sectionIdx) => {
                if (section.type === "toolChain") {
                  const toolItems = section.items as ToolChainItem[];
                  return (
                    <ToolChainCards
                      key={section.key}
                      chainId={section.key}
                      toolItems={toolItems}
                    />
                  );
                }
                const block = section.items[0] as MessageContent;
                if (isUser && block.type === "text") {
                  if (!block.text.trim()) return null;
                  return isMonitorMessage ||
                    couldOverflowUserMessagePreview(block.text) ? (
                    <UserMessageClamp
                      key={`${message.id}-${section.key}`}
                      text={block.text}
                      stateKey={section.key}
                      compact={isMonitorMessage}
                    />
                  ) : (
                    <LinkifiedText
                      key={`${message.id}-${section.key}`}
                      text={block.text}
                    />
                  );
                }
                return (
                  <div key={`${message.id}-${section.key}`}>
                    {renderContentBlock(
                      block,
                      sectionIdx,
                      {
                        defaultImageAlt: t("message.defaultImageAlt"),
                        redactedThinking: t("message.redactedThinking"),
                        voiceSpeechSpeakingLabel: t(
                          "message.voiceSpeechSpeakingLabel",
                        ),
                        voiceSpeechSpokenLabel: t(
                          "message.voiceSpeechSpokenLabel",
                        ),
                        voiceSpeechInterruptedLabel: t(
                          "message.voiceSpeechInterruptedLabel",
                        ),
                        voiceSpeechNotSpokenLabel: t(
                          "message.voiceSpeechNotSpokenLabel",
                        ),
                        voiceSpeechFailedLabel: t(
                          "message.voiceSpeechFailedLabel",
                        ),
                        contentBlocks: renderingContext,
                        isLocalImagePathAllowed,
                        codeRenderers,
                        stateKey: section.key,
                        resolveProviderErrorNotice,
                      },
                      isStreaming,
                      isUser,
                    )}
                  </div>
                );
              })}
              {pathNotice && (
                <p className="mt-2 text-xs text-destructive" role="status">
                  {pathNotice}
                </p>
              )}
            </div>
          </LocalMarkdownLinkProvider>

          {showMessageActions ? (
            <div
              data-role="message-actions"
              data-copy-confirmed={isCopyConfirmed ? "true" : "false"}
              className={cn(
                "absolute bottom-0 transition-opacity duration-150 ease-out",
                "opacity-0 pointer-events-none",
                !messageActionsArePersistentlyVisible &&
                  "group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto",
                messageActionsArePersistentlyVisible &&
                  "opacity-100 pointer-events-auto",
                isUser ? "right-0" : "-left-1.5",
              )}
            >
              <MessageBubbleActions
                isUser={isUser}
                messageId={actionMessageId}
                timestamp={timestamp}
                textContent={actionTextContent}
                copied={isCopyConfirmed}
                onCopy={() => copyToClipboard(actionTextContent)}
                onRetryMessage={onRetryMessage}
                onEditMessage={onEditMessage}
                onRemoveMessage={onRemoveMessage}
                onJumpToResponseStart={
                  !isUser && !isStreaming ? onJumpToResponseStart : undefined
                }
                onForkFromMessage={!isStreaming ? onForkFromMessage : undefined}
                showJumpToResponseStartHint={
                  !isUser && !isStreaming ? showJumpToResponseStartHint : false
                }
                onJumpToResponseStartHintClose={onJumpToResponseStartHintClose}
                onJumpToResponseStartHintDismiss={
                  onJumpToResponseStartHintDismiss
                }
              />
            </div>
          ) : null}
        </div>

        {/* A reply that failed after it started says why it stops where it
            does — the host's reason, kept with the transcript. A reply that
            merely stopped short says that it did. */}
        {!isUser && canHostMessageActions && message.metadata?.failureReason ? (
          <div className="pt-1" data-role="turn-failure">
            <SystemNoticeLine
              kind="error"
              text={message.metadata.failureReason}
            />
          </div>
        ) : !isUser && canHostMessageActions && partialAnswer ? (
          <div className="pt-1" data-role="partial-answer">
            <SystemNoticeLine kind="info" text={t("message.partialAnswer")} />
          </div>
        ) : null}
        {/* Below the actions/timestamp row: the chip row is a normal-flow
            sibling after the reserved action space, so nothing overlaps it. */}
        {hostsAgentFooter ? (
          <TurnAgentFooter messageId={actionMessageId} />
        ) : null}
        <HarnessBrigadeRow entries={harnessBrigade} className="pt-1" />
      </div>
    </div>
  );
});
