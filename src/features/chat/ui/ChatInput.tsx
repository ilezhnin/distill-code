import { messagePreviewText } from "../lib/messagePreviewText";
import {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useId,
} from "react";
import { Pencil, X } from "lucide-react";
import { IconCornerDownLeft, IconPlayerStopFilled } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  attachmentSnapshotsMatch,
  skillDraftSnapshotsMatch,
} from "../lib/chatInputSnapshots";
import {
  draftAttachmentsEqual,
  makeRemountSafeDraftAttachments,
} from "../lib/draftAttachments";
import {
  getChatInputAgentLabel,
  getChatInputPlaceholder,
} from "../lib/chatInputPlaceholder";
import { eventMatchesShortcutCommand } from "@/features/shortcuts/lib/shortcutRegistry";
import {
  onPluginDraftSet,
  onPluginSubmissionOutcome,
  syncPluginDraft,
} from "@/features/plugins/api/plugins";
import { cn } from "@/shared/lib/cn";
import { Badge } from "@/shared/ui/badge";
import { Popover, PopoverAnchor } from "@/shared/ui/popover";
import { MentionAutocomplete } from "./MentionAutocomplete";
import { useMentionHandlers } from "../hooks/useMentionHandlers";
import { DecorationOrnament } from "@/shared/decorations/visuals/runtime";
import { ChatInputToolbar } from "./ChatInputToolbar";
import { formatProviderLabel } from "@/shared/ui/icons/ProviderIcons";
import { TooltipProvider } from "@/shared/ui/tooltip";
import { useAttachmentDropTarget } from "../hooks/useAttachmentDropTarget";
import { useChatInputAttachments } from "../hooks/useChatInputAttachments";
import { useChatInputFilePicker } from "../hooks/useChatInputFilePicker";
import { ChatInputAttachments } from "./ChatInputAttachments";
import { ChatInputSelectionChips } from "./ChatInputSelectionChips";
import { useChatInputSubmit } from "../hooks/useChatInputSubmit";
import {
  effectiveNativeCommandsForComposer,
  resolveSubmittedNativeCommand,
} from "../lib/nativeSlashCommands";
import type { NativeCommandRefusal } from "../lib/submitComposerMessage";
import { useNativeCommandStore } from "../stores/nativeCommandStore";
import { resolveDisplayModelLabel } from "../lib/modelDisplayLabel";
import {
  personaIntentFromComposer,
  type PersonaIntent,
} from "../lib/admittedSend";
import { getImageFilesFromClipboardItems } from "../lib/clipboardAttachments";
import type { ChatInputProps, ChatSendOptions, ChatSkillDraft } from "../types";
import {
  getStreamingShortcutAction,
  useStreamingShortcutPreference,
} from "../lib/streamingShortcutPreference";
import type { ChatAttachmentDraft, MessageChip } from "@/shared/types/messages";
import { useTextareaAutosize } from "@/shared/hooks/useTextareaAutosize";
import { DEFAULT_HARNESS_ID } from "@/features/providers/curatedProviders";
import {
  QueuedAccountQuotaWait,
  useAccountQuotaWaitUntil,
} from "./QueuedAccountQuotaWait";
import { StoppedMessageRows } from "./StoppedMessageRows";
import { useIsMessageBeingPrepared } from "../stores/queuedAttemptStore";
import type { StoppedMessages } from "../hooks/useMessageQueue";
import type { StoppedMessage } from "../stores/chatStore";

const DOCKED_TEXTAREA_MIN_HEIGHT_PX = 140;
const DOCKED_TEXTAREA_MAX_HEIGHT_PX = 300;
const DOCKED_TEXTAREA_VIEWPORT_RATIO = 0.24;
const FLOCKCTL_CROSS_SESSION_ORIGIN = "distillctl_cross_session";

function stripCrossSessionOrigin<T extends Record<string, unknown>>(
  metadata: T | undefined,
): T | undefined {
  if (metadata?.origin !== FLOCKCTL_CROSS_SESSION_ORIGIN) {
    return metadata;
  }

  const {
    origin: _origin,
    distillSenderLabel: _distillSenderLabel,
    distillDeliveryId: _distillDeliveryId,
    ...rest
  } = metadata;
  return Object.keys(rest).length > 0 ? (rest as T) : undefined;
}

function getManualEditQueuedSendOptions(
  sendOptions: ChatSendOptions | undefined,
): ChatSendOptions | null {
  if (!sendOptions) {
    return null;
  }

  const {
    userMessageMetadata,
    acpPromptMetadata,
    executionSystemPrompt: _executionSystemPrompt,
    capturedPersonaSystemPrompt: _capturedPersonaSystemPrompt,
    nativeCommand: previousNativeCommand,
    displayText,
    ...rest
  } = sendOptions;
  const nextUserMessageMetadata = stripCrossSessionOrigin(userMessageMetadata);
  const nextAcpGooseMetadata = stripCrossSessionOrigin(acpPromptMetadata);

  return {
    ...rest,
    // Drop displayText inherited from a native command so editing `/antigravity:goal`
    // into ordinary text does not carry stale native-command metadata.
    ...(!previousNativeCommand && displayText !== undefined
      ? { displayText }
      : {}),
    ...(nextUserMessageMetadata
      ? { userMessageMetadata: nextUserMessageMetadata }
      : {}),
    ...(nextAcpGooseMetadata
      ? { acpPromptMetadata: nextAcpGooseMetadata }
      : {}),
    // Sent again from the composer, the edited text is the operator's.
    commandOrigin: "composer",
  };
}

function refreshRestoredQueuedChips(
  sendOptions: ChatSendOptions,
  currentChips: MessageChip[],
): ChatSendOptions {
  const restoredNonAgentChips =
    sendOptions.chips?.filter((chip) => chip.type !== "agent") ?? [];
  const chips = [...currentChips, ...restoredNonAgentChips];
  const { chips: _chips, ...rest } = sendOptions;

  return chips.length > 0 ? { ...rest, chips } : rest;
}

const QUEUED_MESSAGE_VISIBILITY_DELAY_MS = 200;

/**
 * Presentation-only gate for queued-message pills. Every composer send passes
 * through the queue (LAWS/CHAT.md), so an ordinary send on an idle session
 * briefly exists as a queue record before dispatch. Holding new records back
 * for a short grace period keeps that pass-through invisible, while records
 * queued during an active response (`revealImmediately`) and records that
 * already exist on mount show at once. Records that leave the queue during
 * the grace period never render. Queue behavior itself is unaffected.
 */
function useVisibleQueuedMessageIds(
  recordIds: string[],
  revealImmediately: boolean,
): ReadonlySet<string> {
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(
    () => new Set(recordIds),
  );
  const timersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const currentIds = new Set(recordIds);

    for (const [recordId, timer] of timersRef.current) {
      if (!currentIds.has(recordId)) {
        clearTimeout(timer);
        timersRef.current.delete(recordId);
      }
    }

    setVisibleIds((current) => {
      const retained = new Set(
        [...current].filter((recordId) => currentIds.has(recordId)),
      );
      const unchanged =
        retained.size === current.size &&
        [...retained].every((recordId) => current.has(recordId));
      return unchanged ? current : retained;
    });

    for (const recordId of recordIds) {
      if (visibleIds.has(recordId)) continue;
      // A record already inside its grace period keeps its timer even if the
      // session starts responding: an ordinary idle send often flips the
      // session to streaming while its record is still being dismissed, and
      // upgrading it to immediate visibility would reintroduce the flash.
      if (timersRef.current.has(recordId)) continue;
      if (revealImmediately) {
        setVisibleIds((current) => new Set(current).add(recordId));
        continue;
      }
      const timer = setTimeout(() => {
        timersRef.current.delete(recordId);
        setVisibleIds((current) => new Set(current).add(recordId));
      }, QUEUED_MESSAGE_VISIBILITY_DELAY_MS);
      timersRef.current.set(recordId, timer);
    }
  }, [recordIds, revealImmediately, visibleIds]);

  useEffect(
    () => () => {
      for (const timer of timersRef.current.values()) clearTimeout(timer);
      timersRef.current.clear();
    },
    [],
  );

  return visibleIds;
}

export function ChatInput({
  composerActions,
  initialValue = "",
  initialAttachments,
  placeholder,
  onDraftChange,
  pluginDraftSessionId = null,
  onDraftAttachmentsChange,
  selectedSkills: selectedSkillsProp,
  onSkillsChange,
  skillProjectDirs,
  fileMentionProjectDirs: fileMentionProjectDirsProp,
  skillProviderId,
  attachmentsEnabled = true,
  className,
  queuedMessageAccessory,
  personaPicker,
  agentModelPicker,
  reasoningEffort,
  fastMode,
  runSettingsNotice,
  projectPicker,
  contextUsage,
  controls,
  onRecallLastUserMessage,
  attachmentDropTargetRef,
  onAttachmentDragOverChange,
  innerBareSurface = false,
  surface = "pill",
  stoppedMessages,
}: ChatInputProps & {
  /** What the operator stopped here before it was sent. */
  stoppedMessages?: StoppedMessages;
}) {
  const {
    onSend,
    onLoadChat,
    onSteerMessage,
    onStop,
    onSteerQueuedMessage,
    canSteerMessage = false,
    canSteerQueuedMessage = false,
    isStreaming = false,
    disabled = false,
    sendDisabled = false,
    sendDisabledReason,
    queuedMessage = null,
    queuedMessages,
    onSendQueue,
    onDismissQueue,
    onUpdateQueue,
    onEditQueue,
    onCancelQueueEdit,
    editingMessage = null,
    onUpdateMessage,
    onCancelMessageEdit,
  } = composerActions;
  const {
    personas = [],
    selectedPersonaId = null,
    onPersonaChange,
  } = personaPicker ?? {};
  const {
    providers = [],
    providersLoading = false,
    selectedProvider = DEFAULT_HARNESS_ID,
    onProviderChange,
    currentModelId = null,
    currentModelProviderId = null,
    currentModel,
    availableModels = [],
    modelsLoading = false,
    modelStatusMessage = null,
    readExecutorSuggestion,
    onModelChange,
    onPickerOpen,
    providerColumnMode,
  } = agentModelPicker ?? {};
  const {
    selectedProjectId = null,
    availableProjects = [],
    onProjectChange,
    onCreateProject,
  } = projectPicker ?? {};
  const {
    contextTokens = 0,
    contextLimit = 0,
    accumulatedCost = null,
    costBilling = null,
    isContextUsageReady,
    onCompactContext,
    canCompactContext = false,
    isCompactingContext = false,
    supportsCompactionControls,
  } = contextUsage ?? {};
  const { t } = useTranslation("chat");
  const streamingShortcutPreference = useStreamingShortcutPreference();
  const scopedControls = {
    agentModelPicker: controls?.agentModelPicker ?? true,
    attachments: controls?.attachments ?? attachmentsEnabled,
    autoFocus: controls?.autoFocus ?? true,
    fileMentions: controls?.fileMentions ?? true,
    projectPicker: controls?.projectPicker ?? true,
    skills: controls?.skills ?? true,
  };
  const [text, setTextRaw] = useState(initialValue);
  const [editingQueuedRecordId, setEditingQueuedRecordId] = useState<
    string | null
  >(null);
  const [editingQueuedPersona, setEditingQueuedPersona] =
    useState<PersonaIntent | null>(null);
  const editingQueuedRecordIdRef = useRef<string | null>(null);
  const onCancelQueueEditRef = useRef(onCancelQueueEdit);
  onCancelQueueEditRef.current = onCancelQueueEdit;
  useEffect(() => {
    return () => {
      const recordId = editingQueuedRecordIdRef.current;
      if (recordId) {
        onCancelQueueEditRef.current?.(recordId);
      }
    };
  }, []);
  const setEditingQueuedRecord = useCallback((recordId: string | null) => {
    editingQueuedRecordIdRef.current = recordId;
    setEditingQueuedRecordId(recordId);
  }, []);
  const [internalSelectedSkills, setInternalSelectedSkills] = useState<
    ChatSkillDraft[]
  >([]);
  const selectedSkills = selectedSkillsProp ?? internalSelectedSkills;
  const visibleSelectedSkills = scopedControls.skills ? selectedSkills : [];
  const setSelectedSkills = scopedControls.skills
    ? (onSkillsChange ?? setInternalSelectedSkills)
    : () => {};
  const textRef = useRef(initialValue);
  useEffect(() => {
    setTextRaw(initialValue);
    textRef.current = initialValue;
  }, [initialValue]);
  // Plugins: a capture's dictation stands after what the operator wrote, and
  // only until they change the text themselves. The host learns of every
  // such change, so text that was heard before it is refused there.
  const pluginCaptureRef = useRef<{ capture: string; base: string } | null>(
    null,
  );
  const operatorDraftRevisionRef = useRef(0);
  // This mounted box, as the host counts it: the same chat may be open in
  // another view, and the chat's box is closed only when the last one left.
  const [pluginDraftViewId] = useState(() => crypto.randomUUID());
  const noteOperatorDraftChange = useCallback(() => {
    pluginCaptureRef.current = null;
    if (!pluginDraftSessionId) return;
    void syncPluginDraft(pluginDraftSessionId, pluginDraftViewId, true)
      .then((revision) => {
        if (typeof revision === "number") {
          operatorDraftRevisionRef.current = Math.max(
            operatorDraftRevisionRef.current,
            revision,
          );
        }
      })
      .catch((error) => {
        console.error("Failed to tell plugins of a changed draft:", error);
      });
  }, [pluginDraftSessionId, pluginDraftViewId]);
  const setText = useCallback(
    (value: string) => {
      textRef.current = value;
      setTextRaw(value);
      onDraftChange?.(value);
      noteOperatorDraftChange();
    },
    [noteOperatorDraftChange, onDraftChange],
  );
  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  useEffect(() => {
    if (!pluginDraftSessionId) return;
    // The box is on screen: a capture may write here from now on.
    noteOperatorDraftChange();
    const show = (shown: string) => {
      textRef.current = shown;
      setTextRaw(shown);
      onDraftChangeRef.current?.(shown);
    };
    const listening = Promise.all([
      onPluginDraftSet((dictated) => {
        if (
          dictated.sessionId !== pluginDraftSessionId ||
          dictated.revision <= operatorDraftRevisionRef.current
        ) {
          return;
        }
        const held =
          pluginCaptureRef.current?.capture === dictated.capture
            ? pluginCaptureRef.current
            : { capture: dictated.capture, base: textRef.current };
        pluginCaptureRef.current = held;
        const joined =
          held.base === "" || dictated.text === "" || /\s$/.test(held.base)
            ? ""
            : " ";
        show(`${held.base}${joined}${dictated.text}`);
      }),
    ]).catch((error) => {
      console.error("Failed to listen for dictation:", error);
      return [];
    });
    const stopOutcomes = onPluginSubmissionOutcome(
      ({ submitted, accepted }) => {
        if (submitted.sessionId !== pluginDraftSessionId) return;
        const held = pluginCaptureRef.current;
        if (held?.capture !== submitted.capture) return;
        // What was sent leaves the box. What the operator wrote stays, and so
        // does dictation the app did not send: it is theirs to send or drop.
        if (accepted) show(held.base);
        else pluginCaptureRef.current = null;
      },
    );
    return () => {
      stopOutcomes();
      void listening.then((stops) => {
        for (const stop of stops) stop();
      });
      void syncPluginDraft(
        pluginDraftSessionId,
        pluginDraftViewId,
        false,
      ).catch(() => undefined);
    };
  }, [noteOperatorDraftChange, pluginDraftSessionId, pluginDraftViewId]);
  const [isCompact, setIsCompact] = useState(false);
  const [attachmentWorkCount, setAttachmentWorkCount] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingCursorOffsetRef = useRef<number | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const effectiveAttachmentDropTargetRef =
    attachmentDropTargetRef ?? containerRef;
  const usesExternalAttachmentDropTarget = Boolean(attachmentDropTargetRef);
  const {
    attachments,
    addBrowserFiles,
    addPathAttachments,
    removeAttachment,
    replaceAttachments,
    clearAttachments,
  } = useChatInputAttachments(initialAttachments ?? []);
  const attachmentWorkPending = attachmentWorkCount > 0;
  const runAttachmentWork = useCallback(async (task: () => Promise<void>) => {
    setAttachmentWorkCount((count) => count + 1);
    try {
      await task();
    } finally {
      setAttachmentWorkCount((count) => Math.max(0, count - 1));
    }
  }, []);
  const addPathAttachmentsWithPending = useCallback(
    (paths: string[]) => runAttachmentWork(() => addPathAttachments(paths)),
    [addPathAttachments, runAttachmentWork],
  );
  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const lastPersistedDraftAttachmentsRef = useRef<ChatAttachmentDraft[] | null>(
    null,
  );
  useEffect(() => {
    if (!onDraftAttachmentsChange) {
      return;
    }

    const nextDraftAttachments = makeRemountSafeDraftAttachments(attachments);
    if (nextDraftAttachments !== attachments) {
      attachmentsRef.current = nextDraftAttachments;
    }
    if (
      draftAttachmentsEqual(
        lastPersistedDraftAttachmentsRef.current ?? undefined,
        nextDraftAttachments,
      )
    ) {
      return;
    }

    lastPersistedDraftAttachmentsRef.current = nextDraftAttachments;
    onDraftAttachmentsChange(nextDraftAttachments);
  }, [attachments, onDraftAttachmentsChange]);
  const selectedSkillsRef = useRef(selectedSkills);
  selectedSkillsRef.current = visibleSelectedSkills;
  const handleFileMentionAttachmentSelect = useCallback(
    (file: { resolvedPath: string }) => {
      void addPathAttachmentsWithPending([file.resolvedPath]);
    },
    [addPathAttachmentsWithPending],
  );

  // Cap how tall the textarea grows before it scrolls internally. The docked
  // composer scales down on shorter windows so it doesn't crowd the transcript;
  // the Home pill keeps its fixed cap. Keep this in sync with the textarea's
  // max-h-* class.
  const getTextareaMaxHeightPx = useCallback(() => {
    if (surface !== "bare") {
      return 200;
    }

    if (typeof window === "undefined") {
      return DOCKED_TEXTAREA_MAX_HEIGHT_PX;
    }

    return Math.min(
      DOCKED_TEXTAREA_MAX_HEIGHT_PX,
      Math.max(
        DOCKED_TEXTAREA_MIN_HEIGHT_PX,
        Math.floor(window.innerHeight * DOCKED_TEXTAREA_VIEWPORT_RATIO),
      ),
    );
  }, [surface]);

  const { scheduleAutosize: scheduleResizeTextarea } = useTextareaAutosize({
    textareaRef,
    value: text,
    getMaxHeightPx: getTextareaMaxHeightPx,
    layoutKey: surface,
  });

  useLayoutEffect(() => {
    const cursorOffset = pendingCursorOffsetRef.current;
    if (cursorOffset === null) {
      return;
    }
    pendingCursorOffsetRef.current = null;
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.selectionStart = cursorOffset;
      textarea.selectionEnd = cursorOffset;
    }
  });

  useEffect(() => {
    if (surface !== "bare") {
      return;
    }

    window.addEventListener("resize", scheduleResizeTextarea);
    return () => {
      window.removeEventListener("resize", scheduleResizeTextarea);
    };
  }, [scheduleResizeTextarea, surface]);

  const shouldReduceMotion = useReducedMotion();
  // A callback ref rather than a `useRef`, so the height effect below can key
  // on the element and re-run only when it actually appears or disappears.
  const [queuedMessageContent, setQueuedMessageContent] =
    useState<HTMLDivElement | null>(null);
  const [queuedMessageContentHeight, setQueuedMessageContentHeight] =
    useState<number>();
  const allQueuedMessages =
    queuedMessages ??
    (queuedMessage ? [{ recordId: "legacy", payload: queuedMessage }] : []);
  const queuedRecordIds = useMemo(
    () => allQueuedMessages.map(({ recordId }) => recordId),
    [allQueuedMessages],
  );
  const visibleQueuedMessageIds = useVisibleQueuedMessageIds(
    queuedRecordIds,
    isStreaming,
  );
  const visibleQueuedMessages = allQueuedMessages.filter(
    ({ payload }) => payload.showInComposer !== false,
  );
  const presentedQueuedMessages = visibleQueuedMessages.filter(({ recordId }) =>
    visibleQueuedMessageIds.has(recordId),
  );
  // A record being edited lives in the composer, so its pill is hidden to
  // avoid showing the same message both queued and in the composer. Queue
  // positions (head-only actions) still come from the unfiltered list.
  const queuedMessagePills = presentedQueuedMessages
    .map((entry, index) => ({ ...entry, index }))
    .filter(({ recordId }) => recordId !== editingQueuedRecordId);
  // Keyed on the observed element itself, so the effect re-runs exactly when
  // the pill group mounts or unmounts. It used to have no dependency array at
  // all, and `ChatView` re-renders the composer once per streamed frame: that
  // meant a forced `scrollHeight` read plus a fresh ResizeObserver every frame
  // for as long as a queued pill was visible — precisely the double-enter
  // steering flow this pill exists for. One observer now lives as long as the
  // group does, and every height change inside it (pill text, wrapping, a
  // steer/send button appearing) is what the observer is there to catch.
  useLayoutEffect(() => {
    if (!queuedMessageContent) {
      setQueuedMessageContentHeight(undefined);
      return;
    }
    const updateHeight = () =>
      setQueuedMessageContentHeight(queuedMessageContent.scrollHeight);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(queuedMessageContent);
    return () => observer.disconnect();
  }, [queuedMessageContent]);
  // The first queued message is on its way to the agent and nothing of it is
  // written yet. Stop ends it there, so the composer offers Stop as in a turn.
  // Open in an edit it is not on its way, and what is typed is its new text.
  const [queueHead, nextQueued] = allQueuedMessages;
  const isPreparing =
    useIsMessageBeingPrepared(queueHead?.recordId) &&
    !isStreaming &&
    queueHead?.recordId !== editingQueuedRecordId;
  const hasDraftContext =
    (scopedControls.attachments && attachments.length > 0) ||
    visibleSelectedSkills.length > 0;
  const hasComposedMessage = text.trim().length > 0 || hasDraftContext;
  const hasDraftContent = text.length > 0 || hasDraftContext;
  const effectiveNativeProviderId = skillProviderId ?? selectedProvider;
  const liveSessionId = agentModelPicker?.accountSessionId;
  const liveSessionNativeCommands = useNativeCommandStore((state) =>
    liveSessionId ? state.bySession[liveSessionId] : undefined,
  );
  const effectiveNativeCommands = useMemo(
    () =>
      effectiveNativeCommandsForComposer(
        effectiveNativeProviderId,
        liveSessionNativeCommands,
      ),
    [effectiveNativeProviderId, liveSessionNativeCommands],
  );
  const nativeRefusalDraftKey = `${effectiveNativeProviderId ?? ""}\0${text}\0${attachments.length}\0${visibleSelectedSkills.length}`;
  const [nativeCommandRefusalState, setNativeCommandRefusalState] = useState<{
    draftKey: string;
    refusal: NativeCommandRefusal;
  } | null>(null);
  const nativeCommandRefusal =
    nativeCommandRefusalState?.draftKey === nativeRefusalDraftKey
      ? nativeCommandRefusalState.refusal
      : null;
  const handleNativeCommandRefused = useCallback(
    (refusal: NativeCommandRefusal) => {
      setNativeCommandRefusalState({
        draftKey: nativeRefusalDraftKey,
        refusal,
      });
    },
    [nativeRefusalDraftKey],
  );
  const canQueueMessage =
    hasComposedMessage && !disabled && !sendDisabled && !attachmentWorkPending;
  // Steering acts on the true queue head, so it is only offered when that
  // head is also the message the user can see. In practice hidden records
  // (reliable startup handoffs) cannot coexist with an active run today;
  // this is a tripwire so a future longer-lived hidden record makes
  // steering go inert instead of steering something off-screen.
  const queuedHeadIsVisible =
    allQueuedMessages.length > 0 &&
    allQueuedMessages[0].payload.showInComposer !== false;
  // With an empty composer, the send shortcut steers the first queued
  // message instead of no-oping — the double-enter flow (enter queues,
  // enter again steers). Draft content keeps the shortcut on the draft so
  // it can never discard or bypass what the user is composing, and an
  // in-progress queue edit keeps the shortcut inert because the edited
  // message lives in the composer, not the queue.
  const canSteerQueuedMessageWithShortcut =
    !hasDraftContent &&
    !attachmentWorkPending &&
    !disabled &&
    !sendDisabled &&
    isStreaming &&
    canSteerQueuedMessage &&
    editingQueuedRecordId === null &&
    queuedHeadIsVisible &&
    Boolean(onSteerQueuedMessage);
  // The message Stop makes room for: the one after the message being prepared,
  // or, behind a turn that takes no steering, the first in the queue.
  const stopAndSendRecordId = !onStop
    ? undefined
    : isPreparing
      ? nextQueued?.recordId
      : isStreaming &&
          !canSteerMessage &&
          !canSteerQueuedMessage &&
          queuedHeadIsVisible
        ? queueHead?.recordId
        : undefined;

  const effectivePersonaId = editingQueuedPersona
    ? editingQueuedPersona.kind === "persona"
      ? editingQueuedPersona.id
      : editingQueuedPersona.kind === "none"
        ? null
        : undefined
    : selectedPersonaId;
  const handleEffectivePersonaChange = useCallback(
    (personaId: string | null) => {
      if (editingQueuedPersona) {
        setEditingQueuedPersona(personaIntentFromComposer(personaId));
        return;
      }
      onPersonaChange?.(personaId);
    },
    [editingQueuedPersona, onPersonaChange],
  );
  const activePersona = useMemo(
    () => personas.find((persona) => persona.id === effectivePersonaId) ?? null,
    [effectivePersonaId, personas],
  );
  const selectedProject = useMemo(
    () =>
      availableProjects.find((project) => project.id === selectedProjectId) ??
      null,
    [availableProjects, selectedProjectId],
  );
  const selectedProjectWorkingDirs = selectedProject?.workingDirs;
  const skillMentionProjectDirs =
    skillProjectDirs ?? selectedProjectWorkingDirs;
  const fileMentionProjectDirs =
    fileMentionProjectDirsProp ?? selectedProjectWorkingDirs;
  const selectedMessageChips = useMemo<MessageChip[]>(
    () =>
      activePersona
        ? [
            {
              id: activePersona.id,
              label: activePersona.displayName,
              agentRole: "active",
              type: "agent",
            },
          ]
        : [],
    [activePersona],
  );
  const selectedMessageChipsRef = useRef(selectedMessageChips);
  selectedMessageChipsRef.current = selectedMessageChips;

  const canSend = canQueueMessage;

  const handleSkillMentionAdded = useCallback(
    (skill: (typeof selectedSkills)[number]) => {
      if (
        selectedSkills.some((selectedSkill) => selectedSkill.id === skill.id)
      ) {
        return;
      }
      setSelectedSkills([...selectedSkills, skill]);
    },
    [selectedSkills, setSelectedSkills],
  );

  const {
    mentionOpen,
    atMentionCategory,
    mentionSelectedIndex,
    filteredPersonas,
    filteredSkills,
    filteredCommands,
    filteredNativeCommands,
    skillNameSet,
    handleCommandSelect,
    handleNativeCommandSelect,
    filteredFiles,
    fileMentionsLoading,
    fileMentionsError,
    resolveSkillSlashCommand,
    detectMention,
    dismissMention,
    navigateMention,
    setAtMentionCategory,
    handleMentionCategoryKey,
    confirmMention,
    handlePersonaMentionSelect,
    handleSkillMentionSelect,
    handleFileMentionSelect,
    handleMentionConfirm,
  } = useMentionHandlers({
    personas,
    skillProjectDirs: skillMentionProjectDirs,
    fileMentionProjectDirs,
    skillProviderId,
    nativeCommandProviderId: effectiveNativeProviderId,
    nativeCommands: effectiveNativeCommands,
    skillsEnabled: scopedControls.skills,
    fileMentionsEnabled: scopedControls.fileMentions,
    text,
    setText,
    textareaRef,
    activePersonaId: effectivePersonaId ?? null,
    onPersonaChange: handleEffectivePersonaChange,
    onSkillMentionSelect: handleSkillMentionAdded,
    onFileMentionSelect: scopedControls.attachments
      ? handleFileMentionAttachmentSelect
      : undefined,
  });
  const mentionListboxId = useId();
  const mentionStatusId = useId();
  const draftLooksLikeNativeCommand = useMemo(
    () =>
      resolveSubmittedNativeCommand({
        text,
        providerId: effectiveNativeProviderId,
        commands: effectiveNativeCommands,
        skillNames: skillNameSet,
        hasAttachments: false,
        hasSkills: false,
      }).kind === "native",
    [text, effectiveNativeProviderId, effectiveNativeCommands, skillNameSet],
  );
  const canSteerCurrentMessage =
    hasComposedMessage &&
    !disabled &&
    !sendDisabled &&
    !attachmentWorkPending &&
    isStreaming &&
    canSteerMessage &&
    visibleQueuedMessages.length === 0 &&
    // The composer holds a transcript message being edited, not something
    // to say to the agent.
    editingMessage === null &&
    !draftLooksLikeNativeCommand &&
    Boolean(onSteerMessage);
  const mentionOptionCount =
    filteredFiles.length +
    filteredPersonas.length +
    filteredSkills.length +
    filteredCommands.length +
    filteredNativeCommands.length;
  const mentionStatusText = mentionOpen
    ? fileMentionsLoading
      ? t("mention.status.loadingPaths")
      : fileMentionsError
        ? t("mention.status.loadError")
        : mentionOptionCount > 0
          ? t("mention.status.referencesAvailable", {
              count: mentionOptionCount,
            })
          : t("mention.status.noMatches")
    : undefined;

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextIsCompact = entry.contentRect.width < 580;
        setIsCompact((current) =>
          current === nextIsCompact ? current : nextIsCompact,
        );
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (scopedControls.autoFocus && textarea) {
      textarea.focus();
      // A draft the chat opens with goes on where it ends.
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }, [scopedControls.autoFocus]);

  const { submitChatInputMessage } = useChatInputSubmit({
    selectedChipsRef: selectedMessageChipsRef,
    selectedPersonaId,
    skillProviderId,
    nativeCommandProviderId: effectiveNativeProviderId,
    nativeCommands: effectiveNativeCommands,
    skillNames: skillNameSet,
    onNativeCommandRefused: handleNativeCommandRefused,
    onSend,
    resolveSkillSlashCommand,
  });
  const [restoredQueuedSendOptions, setRestoredQueuedSendOptions] =
    useState<ChatSendOptions | null>(null);

  // The edited record's pill is hidden, so the record can only leave the
  // queue through external paths (drain, dismissal elsewhere). When it does,
  // drop the edit state so the composer submits as a fresh message instead of
  // targeting a record that no longer exists. Cancel the edit in the store
  // first: if the record was only filtered out of the prop (for example a
  // composer handoff passes an empty list while the store still holds it),
  // a lingering editing flag would block the queue from ever draining it.
  // Canceling leaves the message itself unchanged and no-ops when the record
  // is truly gone.
  useEffect(() => {
    if (!editingQueuedRecordId || editingQueuedRecordId === "legacy") {
      return;
    }
    const stillQueued = (queuedMessages ?? []).some(
      ({ recordId }) => recordId === editingQueuedRecordId,
    );
    if (!stillQueued) {
      onCancelQueueEditRef.current?.(editingQueuedRecordId);
      setEditingQueuedRecord(null);
      setEditingQueuedPersona(null);
      setRestoredQueuedSendOptions(null);
    }
  }, [editingQueuedRecordId, queuedMessages, setEditingQueuedRecord]);

  const submitRestoredQueuedMessage = useCallback(
    async (
      submittedText: string,
      submittedAttachments: typeof attachments,
      sendOptions: ChatSendOptions,
      submitHandler: typeof onSend,
    ) => {
      const displayText = submittedText.trim();
      const restoredSendOptions =
        sendOptions.displayText === undefined
          ? refreshRestoredQueuedChips(
              sendOptions,
              selectedMessageChipsRef.current,
            )
          : refreshRestoredQueuedChips(
              { ...sendOptions, displayText },
              selectedMessageChipsRef.current,
            );
      const sendResult = submitHandler(
        displayText || " ",
        effectivePersonaId,
        submittedAttachments.length > 0 ? submittedAttachments : undefined,
        restoredSendOptions,
      );
      const accepted = await Promise.resolve(sendResult);
      return accepted !== false;
    },
    [effectivePersonaId],
  );

  const submitCurrentMessage = useCallback(
    async (
      submitHandler: typeof onSend,
      canSubmitCurrentMessage: boolean,
      submittedTextOverride?: string,
    ) => {
      if (!canSubmitCurrentMessage) {
        return false;
      }

      const submittedText = submittedTextOverride ?? text;
      const submittedSkills = visibleSelectedSkills;
      const submittedAttachments = scopedControls.attachments
        ? attachmentsRef.current
        : [];
      const restoredSendOptions =
        restoredQueuedSendOptions && submittedSkills.length === 0
          ? restoredQueuedSendOptions
          : null;
      // A transcript message being edited is rewritten where it sits; nothing
      // is sent. The composer keeps the text until the owner ends the edit,
      // which brings the draft it displaced back (see the edit effect).
      if (editingMessage && onUpdateMessage) {
        // Claimed before the call: the owner may end the edit while the
        // update is awaited, and the effect must already know it was ours.
        editEndedHereRef.current = true;
        const updated = await Promise.resolve(
          onUpdateMessage(editingMessage.messageId, submittedText.trim()),
        );
        if (updated === false) {
          editEndedHereRef.current = false;
        }
        return updated !== false;
      }
      // Re-classify native slash commands when saving or re-submitting an
      // edited/restored queued message so stale native metadata can never
      // survive edits and `/antigravity:goal` still resolves cleanly.
      const revalidatedNative =
        editingQueuedRecordId || restoredSendOptions
          ? resolveSubmittedNativeCommand({
              text: submittedText,
              providerId: effectiveNativeProviderId,
              commands: effectiveNativeCommands,
              skillNames: skillNameSet,
              hasAttachments: submittedAttachments.length > 0,
              hasSkills: submittedSkills.length > 0,
            })
          : null;
      if (revalidatedNative?.kind === "refuse") {
        handleNativeCommandRefused(revalidatedNative);
        return false;
      }
      const accepted =
        editingQueuedRecordId && onUpdateQueue
          ? onUpdateQueue(editingQueuedRecordId, {
              text:
                revalidatedNative?.kind === "native"
                  ? revalidatedNative.wireText
                  : submittedText.trim() || " ",
              persona:
                editingQueuedPersona ??
                personaIntentFromComposer(selectedPersonaId),
              attachments:
                revalidatedNative?.kind === "native"
                  ? undefined
                  : submittedAttachments.length > 0
                    ? submittedAttachments
                    : undefined,
              sendOptions:
                revalidatedNative?.kind === "native"
                  ? {
                      ...(restoredSendOptions ?? {}),
                      assistantPrompt: undefined,
                      displayText: revalidatedNative.displayText,
                      commandOrigin: "composer",
                      nativeCommand: {
                        name: revalidatedNative.name,
                        providerId: revalidatedNative.providerId,
                      },
                    }
                  : restoredSendOptions
                    ? {
                        ...restoredSendOptions,
                        ...(restoredSendOptions.displayText === undefined
                          ? {}
                          : { displayText: submittedText.trim() }),
                      }
                    : undefined,
            })
          : restoredSendOptions && revalidatedNative?.kind !== "native"
            ? await submitRestoredQueuedMessage(
                submittedText,
                submittedAttachments,
                restoredSendOptions,
                submitHandler,
              )
            : await submitChatInputMessage(
                submittedText,
                submittedAttachments,
                submittedSkills,
                submitHandler,
              );
      if (!accepted) {
        return false;
      }
      setRestoredQueuedSendOptions(null);
      setEditingQueuedRecord(null);
      setEditingQueuedPersona(null);
      const textStillMatchesSubmission = textRef.current === submittedText;
      const skillsStillMatchSubmission = skillDraftSnapshotsMatch(
        selectedSkillsRef.current,
        submittedSkills,
      );
      const attachmentsStillMatchSubmission = attachmentSnapshotsMatch(
        attachmentsRef.current,
        submittedAttachments,
      );
      if (textStillMatchesSubmission) {
        setText("");
      }
      if (skillsStillMatchSubmission) {
        setSelectedSkills([]);
      }
      if (attachmentsStillMatchSubmission) {
        clearAttachments();
      }
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
      return true;
    },
    [
      clearAttachments,
      editingMessage,
      editingQueuedRecordId,
      effectiveNativeCommands,
      effectiveNativeProviderId,
      handleNativeCommandRefused,
      onUpdateMessage,
      onUpdateQueue,
      scopedControls.attachments,
      setEditingQueuedRecord,
      setSelectedSkills,
      setText,
      restoredQueuedSendOptions,
      editingQueuedPersona,
      selectedPersonaId,
      skillNameSet,
      submitRestoredQueuedMessage,
      submitChatInputMessage,
      text,
      visibleSelectedSkills,
    ],
  );

  const handleSend = useCallback(async () => {
    await submitCurrentMessage(onSend, canQueueMessage);
  }, [canQueueMessage, onSend, submitCurrentMessage]);

  const handleSteerCurrentMessage = useCallback(() => {
    if (!onSteerMessage || !canSteerCurrentMessage) {
      return;
    }

    const submittedText = text;
    const submittedSkills = visibleSelectedSkills;
    const submittedAttachments = scopedControls.attachments
      ? attachmentsRef.current
      : [];

    const restoredSendOptions =
      restoredQueuedSendOptions && submittedSkills.length === 0
        ? restoredQueuedSendOptions
        : null;

    const steerMessage: typeof onSteerMessage = (
      submittedText,
      personaId,
      submittedAttachments,
      sendOptions,
    ) =>
      sendOptions === undefined
        ? onSteerMessage(
            submittedText,
            personaId ?? undefined,
            submittedAttachments,
          )
        : onSteerMessage(
            submittedText,
            personaId ?? undefined,
            submittedAttachments,
            sendOptions,
          );

    if (restoredSendOptions) {
      void submitRestoredQueuedMessage(
        submittedText,
        submittedAttachments,
        restoredSendOptions,
        steerMessage,
      );
    } else {
      void submitChatInputMessage(
        submittedText,
        submittedAttachments,
        submittedSkills,
        steerMessage,
      );
    }

    if (editingQueuedRecordId) {
      onCancelQueueEdit?.(editingQueuedRecordId);
      setEditingQueuedRecord(null);
      setEditingQueuedPersona(null);
    }
    setRestoredQueuedSendOptions(null);
    setText("");
    setSelectedSkills([]);
    clearAttachments();
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }, [
    canSteerCurrentMessage,
    clearAttachments,
    editingQueuedRecordId,
    onCancelQueueEdit,
    onSteerMessage,
    restoredQueuedSendOptions,
    scopedControls.attachments,
    setEditingQueuedRecord,
    setSelectedSkills,
    setText,
    submitChatInputMessage,
    submitRestoredQueuedMessage,
    text,
    visibleSelectedSkills,
  ]);

  const handleSteerQueuedMessage = useCallback(() => {
    if (!onSteerQueuedMessage || !canSteerQueuedMessage) {
      return;
    }
    void onSteerQueuedMessage();
  }, [canSteerQueuedMessage, onSteerQueuedMessage]);

  const setTextWithCursorAtEnd = useCallback(
    (value: string) => {
      setText(value);
      pendingCursorOffsetRef.current = value.length;
    },
    [setText],
  );

  const putMessageInComposer = useCallback(
    (message: NonNullable<typeof queuedMessage>) => {
      setTextWithCursorAtEnd(message.sendOptions?.displayText ?? message.text);
      setRestoredQueuedSendOptions(
        getManualEditQueuedSendOptions(message.sendOptions),
      );
      setEditingQueuedPersona(message.persona);
      replaceAttachments(
        scopedControls.attachments ? (message.attachments ?? []) : [],
      );
      setSelectedSkills([]);
    },
    [
      replaceAttachments,
      scopedControls.attachments,
      setSelectedSkills,
      setTextWithCursorAtEnd,
    ],
  );

  const restoreQueuedMessage = useCallback(
    (recordId: string, message: NonNullable<typeof queuedMessage>) => {
      const isLegacyMessage = recordId === "legacy";
      if (isLegacyMessage ? !onDismissQueue : !onUpdateQueue) return false;
      if (!isLegacyMessage) {
        const previousRecordId = editingQueuedRecordIdRef.current;
        if (!onEditQueue?.(recordId)) return false;
        if (previousRecordId && previousRecordId !== recordId) {
          onCancelQueueEdit?.(previousRecordId);
        }
      }
      putMessageInComposer(message);
      setEditingQueuedRecord(isLegacyMessage ? null : recordId);
      if (isLegacyMessage) onDismissQueue?.();
      return true;
    },
    [
      onDismissQueue,
      onEditQueue,
      onCancelQueueEdit,
      onUpdateQueue,
      putMessageInComposer,
      setEditingQueuedRecord,
    ],
  );

  const handleEditQueuedMessage = useCallback(
    (recordId: string, message: NonNullable<typeof queuedMessage>) => {
      if (restoreQueuedMessage(recordId, message)) textareaRef.current?.focus();
    },
    [restoreQueuedMessage],
  );

  // A stopped message goes back to the composer as a draft, never over one.
  const canEditStoppedMessage =
    stoppedMessages !== undefined &&
    !hasDraftContent &&
    !attachmentWorkPending &&
    editingQueuedRecordId === null &&
    editingMessage === null;
  const handleEditStoppedMessage = useCallback(
    ({ recordId, payload }: StoppedMessage) => {
      putMessageInComposer(payload);
      stoppedMessages?.remove(recordId);
      textareaRef.current?.focus();
    },
    [putMessageInComposer, stoppedMessages],
  );
  // What that message carried besides its text (skills, the agent it was for)
  // belongs to it alone: typed into an emptied composer is another message.
  useEffect(() => {
    if (!canEditStoppedMessage) return;
    setRestoredQueuedSendOptions(null);
    setEditingQueuedPersona(null);
  }, [canEditStoppedMessage]);

  // A transcript message being edited takes the composer over: its text
  // replaces the draft, and the draft — text, attachments, skills — is kept
  // aside to come back once the edit is saved or abandoned. A queue edit in
  // progress is cancelled first, unchanged in its queue: two edits cannot
  // share one composer. Keyed on the message's id and text alone so a keystroke
  // while editing never re-runs it and puts the original text back.
  const displacedDraftRef = useRef<{
    text: string;
    attachments: ChatAttachmentDraft[];
    skills: ChatSkillDraft[];
  } | null>(null);
  // Whether the edit ended through this composer — saved or cancelled here.
  // Only then does the displaced draft come back: an edit the owner ended
  // from outside (the chat changed under the composer) leaves the composer
  // to whatever that change put in it.
  const editEndedHereRef = useRef(false);
  const handleCancelMessageEdit = useCallback(() => {
    editEndedHereRef.current = true;
    onCancelMessageEdit?.();
  }, [onCancelMessageEdit]);
  const editingMessageId = editingMessage?.messageId ?? null;
  const editingMessageText = editingMessage?.text ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the setters are read at the moment the edit starts or ends; re-running on their identity would overwrite what the user is typing.
  useEffect(() => {
    if (editingMessageId !== null && editingMessageText !== null) {
      if (displacedDraftRef.current === null) {
        displacedDraftRef.current = {
          text: textRef.current,
          attachments: attachmentsRef.current,
          skills: selectedSkillsRef.current,
        };
      }
      const queuedEdit = editingQueuedRecordIdRef.current;
      if (queuedEdit) {
        if (queuedEdit !== "legacy") {
          onCancelQueueEditRef.current?.(queuedEdit);
        }
        setEditingQueuedRecord(null);
        setEditingQueuedPersona(null);
        setRestoredQueuedSendOptions(null);
      }
      setTextWithCursorAtEnd(editingMessageText);
      clearAttachments();
      setSelectedSkills([]);
      textareaRef.current?.focus();
      return;
    }
    const displaced = displacedDraftRef.current;
    const endedHere = editEndedHereRef.current;
    displacedDraftRef.current = null;
    editEndedHereRef.current = false;
    if (!displaced || !endedHere) {
      return;
    }
    setTextWithCursorAtEnd(displaced.text);
    replaceAttachments(scopedControls.attachments ? displaced.attachments : []);
    setSelectedSkills(displaced.skills);
  }, [editingMessageId, editingMessageText]);

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const isComposing =
      event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
    if (!isComposing && handleMentionCategoryKey(event.nativeEvent)) {
      event.preventDefault();
      return;
    }
    if (mentionOpen && !isComposing) {
      if (
        eventMatchesShortcutCommand(event.nativeEvent, "chat.mention.close")
      ) {
        event.preventDefault();
        event.stopPropagation();
        dismissMention();
        return;
      }
      if (eventMatchesShortcutCommand(event.nativeEvent, "chat.mention.next")) {
        event.preventDefault();
        navigateMention("down");
        return;
      }
      if (
        eventMatchesShortcutCommand(event.nativeEvent, "chat.mention.previous")
      ) {
        event.preventDefault();
        navigateMention("up");
        return;
      }
      if (event.key === "Enter") {
        // The open menu consumes Enter with any modifiers (the fixed
        // chat.mention.confirm command) so send/send-now never fire with a
        // half-typed mention in the composer.
        event.preventDefault();
        const item = confirmMention();
        if (item) {
          handleMentionConfirm(item);
        }
        return;
      }
      if (
        eventMatchesShortcutCommand(
          event.nativeEvent,
          "chat.mention.acceptSuggestion",
        )
      ) {
        // Tab accepts the highlighted suggestion (completing folder paths
        // in place instead of attaching); with nothing to accept it falls
        // through for native focus navigation.
        const item = confirmMention();
        if (item) {
          event.preventDefault();
          handleMentionConfirm(item, { completeDirectories: true });
          return;
        }
      }
    }
    if (
      !isComposing &&
      !hasDraftContent &&
      eventMatchesShortcutCommand(event.nativeEvent, "chat.recallLastMessage")
    ) {
      if (visibleQueuedMessages[0]) {
        if (
          restoreQueuedMessage(
            visibleQueuedMessages[0].recordId,
            visibleQueuedMessages[0].payload,
          )
        ) {
          event.preventDefault();
        }
        return;
      }

      // Recall (↑ by default) in an empty composer restores the most recent
      // sent message (single level).
      const recalled = onRecallLastUserMessage?.() ?? null;
      if (recalled !== null) {
        event.preventDefault();
        setTextWithCursorAtEnd(recalled);
        return;
      }
    }
    if (isComposing) {
      return;
    }
    if (event.key === "Escape" && editingMessage && onCancelMessageEdit) {
      event.preventDefault();
      event.stopPropagation();
      handleCancelMessageEdit();
      return;
    }
    if (event.key === "Escape" && (isStreaming || isPreparing) && onStop) {
      event.preventDefault();
      event.stopPropagation();
      onStop();
      return;
    }
    if (eventMatchesShortcutCommand(event.nativeEvent, "chat.sendNow")) {
      event.preventDefault();
      if (isStreaming) {
        const action = getStreamingShortcutAction(
          streamingShortcutPreference.mode,
          event.metaKey || event.ctrlKey,
        );
        if (action === "steer" && canSteerCurrentMessage) {
          void handleSteerCurrentMessage();
          return;
        }
        if (canSteerQueuedMessageWithShortcut) {
          handleSteerQueuedMessage();
          return;
        }
      }
      void handleSend();
      return;
    }
    if (eventMatchesShortcutCommand(event.nativeEvent, "chat.insertNewline")) {
      if (
        event.key === "Enter" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      ) {
        // Plain/Shift+Enter inserts the newline natively, preserving undo.
        return;
      }
      // Rebound to a combo the textarea won't handle natively: insert the
      // newline through the controlled state, keeping the caret after it.
      event.preventDefault();
      const textarea = textareaRef.current;
      const selectionStart = textarea?.selectionStart ?? text.length;
      const selectionEnd = textarea?.selectionEnd ?? text.length;
      setText(`${text.slice(0, selectionStart)}\n${text.slice(selectionEnd)}`);
      pendingCursorOffsetRef.current = selectionStart + 1;
      return;
    }
    if (eventMatchesShortcutCommand(event.nativeEvent, "chat.sendMessage")) {
      event.preventDefault();
      if (isStreaming) {
        const action = getStreamingShortcutAction(
          streamingShortcutPreference.mode,
          event.metaKey || event.ctrlKey,
        );
        if (action === "steer" && canSteerCurrentMessage) {
          void handleSteerCurrentMessage();
          return;
        }
        if (canSteerQueuedMessageWithShortcut) {
          handleSteerQueuedMessage();
          return;
        }
      }

      void handleSend();
    }
  };

  const handleInput = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    setText(value);
    const cursorPosition = event.target.selectionStart ?? value.length;
    detectMention(value, cursorPosition);
  };

  const handlePaste = useCallback(
    (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
      if (!scopedControls.attachments) {
        return;
      }
      const files = getImageFilesFromClipboardItems(event.clipboardData.items);

      if (files.length === 0) {
        return;
      }

      event.preventDefault();
      void runAttachmentWork(() => addBrowserFiles(files));
    },
    [addBrowserFiles, runAttachmentWork, scopedControls.attachments],
  );

  const {
    isAttachmentDragOver,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  } = useAttachmentDropTarget({
    disabled: disabled || !scopedControls.attachments,
    targetRef: effectiveAttachmentDropTargetRef,
    bindTargetEvents: usesExternalAttachmentDropTarget,
    onDropFiles: (files) => {
      void runAttachmentWork(() => addBrowserFiles(files));
    },
    onDropPaths: (paths) => {
      void addPathAttachmentsWithPending(paths);
    },
  });
  const { handleAttachFiles, handleAttachFolders } = useChatInputFilePicker({
    disabled: disabled || !scopedControls.attachments,
    addPathAttachments: addPathAttachmentsWithPending,
  });

  useEffect(() => {
    onAttachmentDragOverChange?.(isAttachmentDragOver);
  }, [isAttachmentDragOver, onAttachmentDragOverChange]);

  useEffect(() => {
    return () => {
      onAttachmentDragOverChange?.(false);
    };
  }, [onAttachmentDragOverChange]);

  const providerDisplayName =
    providers.find((provider) => provider.id === selectedProvider)?.label ??
    formatProviderLabel(selectedProvider);
  const nativeProviderDisplayName =
    providers.find((provider) => provider.id === effectiveNativeProviderId)
      ?.label ?? formatProviderLabel(effectiveNativeProviderId);
  const accountQuotaWaitUntil = useAccountQuotaWaitUntil(
    agentModelPicker?.accountSessionId,
  );
  const agentDisplayName = getChatInputAgentLabel(
    activePersona?.displayName,
    providerDisplayName,
  );
  const resolvedCurrentModel = useMemo(() => {
    return (
      resolveDisplayModelLabel({
        currentModelId,
        currentModelName: currentModel,
        currentModelProviderId,
        availableModels,
      }) ?? undefined
    );
  }, [availableModels, currentModel, currentModelId, currentModelProviderId]);
  const inputPlaceholder = getChatInputPlaceholder(
    t,
    agentDisplayName,
    placeholder,
  );
  const handleRemovePersona = useCallback(
    (_personaId: string) => {
      handleEffectivePersonaChange(null);
    },
    [handleEffectivePersonaChange],
  );

  const handleRemoveSkill = useCallback(
    (skillId: string) => {
      setSelectedSkills(selectedSkills.filter((skill) => skill.id !== skillId));
    },
    [selectedSkills, setSelectedSkills],
  );

  // Bare composer nests inside the chat panel inset, so it uses the next inner
  // radius step; the floating Home pill keeps its softer composer radius.
  const composerRadius = surface === "bare" ? "rounded-sm" : "rounded-composer";

  return (
    <TooltipProvider>
      <div
        className={cn(
          "relative z-10",
          // The floating Home pill needs outer breathing room from the screen
          // edge; the bare chat composer is inset by its panel wrapper instead.
          surface === "pill" && "px-2 pb-3 pt-0 sm:px-4 sm:pb-6",
          className,
        )}
      >
        <div
          className={cn(
            surface === "bare"
              ? "w-full"
              : "mx-auto max-w-[var(--chat-composer-max-width)]",
          )}
        >
          {!queuedMessageAccessory && <DecorationOrnament slot="composer" />}
          <Popover open={mentionOpen}>
            {queuedMessageAccessory ? (
              <div
                data-slot="queued-message-accessory"
                className="relative z-0 -mb-2 overflow-hidden rounded-t-sm bg-surface-composer-action pb-2"
              >
                {queuedMessageAccessory}
              </div>
            ) : null}

            {/* biome-ignore lint/a11y/noStaticElementInteractions: drop zone for file attachments */}
            <div
              ref={containerRef}
              className={cn(
                "relative z-10 transition-colors",
                "chat-composer-shell",
                surface === "bare"
                  ? cn(
                      "px-4 pb-2.5 pt-3",
                      innerBareSurface &&
                        "bg-surface-chat-composer ring-1 ring-input focus-within:ring-ring [backdrop-filter:var(--backdrop-composer-glass)] [-webkit-backdrop-filter:var(--backdrop-composer-glass)]",
                    )
                  : "px-5 pb-3 pt-4",
                composerRadius,
                surface === "pill" &&
                  "bg-surface-composer ring-1 ring-input backdrop-blur-md focus-within:ring-ring",
                isAttachmentDragOver &&
                  !usesExternalAttachmentDropTarget &&
                  "bg-surface-composer/60",
              )}
              onDragEnter={
                usesExternalAttachmentDropTarget ? undefined : handleDragEnter
              }
              onDragOver={
                usesExternalAttachmentDropTarget ? undefined : handleDragOver
              }
              onDragLeave={
                usesExternalAttachmentDropTarget ? undefined : handleDragLeave
              }
              onDrop={usesExternalAttachmentDropTarget ? undefined : handleDrop}
            >
              {isAttachmentDragOver && !usesExternalAttachmentDropTarget && (
                <div
                  className={cn(
                    "pointer-events-none absolute inset-0 z-10 flex items-center justify-center border border-dashed border-border/80 bg-card/60",
                    composerRadius,
                  )}
                >
                  <Badge variant="secondary" className="px-3 py-1 text-sm">
                    {t("attachments.dropToAttach")}
                  </Badge>
                </div>
              )}

              <MentionAutocomplete
                filteredPersonas={filteredPersonas}
                filteredCommands={filteredCommands}
                onSelectCommand={handleCommandSelect}
                filteredNativeCommands={filteredNativeCommands}
                onSelectNativeCommand={handleNativeCommandSelect}
                nativeCommandProviderLabel={nativeProviderDisplayName}
                filteredSkills={filteredSkills}
                filteredFiles={filteredFiles}
                isOpen={mentionOpen}
                onSelectPersona={handlePersonaMentionSelect}
                onSelectSkill={handleSkillMentionSelect}
                onSelectFile={handleFileMentionSelect}
                onDismiss={dismissMention}
                selectedIndex={mentionSelectedIndex}
                listboxId={mentionListboxId}
                atCategory={atMentionCategory}
                onAtCategoryChange={setAtMentionCategory}
                pathsLoading={fileMentionsLoading}
                pathsError={fileMentionsError}
              />

              {nativeCommandRefusal ? (
                <div
                  role="alert"
                  data-slot="native-command-refusal"
                  className="-mx-1 mb-2 flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
                >
                  <span className="min-w-0 flex-1">
                    {nativeCommandRefusal.code === "attachmentsUnsupported"
                      ? t("nativeCommand.attachmentsUnsupported", {
                          command: `/${nativeCommandRefusal.commandName}`,
                        })
                      : t("nativeCommand.foreignHarness", {
                          command: `/${nativeCommandRefusal.namespace}:${nativeCommandRefusal.commandName}`,
                          expectedProvider: formatProviderLabel(
                            nativeCommandRefusal.expectedProviderId ??
                              nativeCommandRefusal.namespace ??
                              "",
                          ),
                          currentProvider: nativeProviderDisplayName,
                        })}
                  </span>
                  <button
                    type="button"
                    onClick={() => setNativeCommandRefusalState(null)}
                    className="shrink-0 rounded-full p-0.5 text-current opacity-75 hover:opacity-100"
                    aria-label={t("common:actions.close")}
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : null}

              <ChatInputAttachments
                attachments={scopedControls.attachments ? attachments : []}
                onRemove={removeAttachment}
              />

              <ChatInputSelectionChips
                persona={activePersona}
                skills={visibleSelectedSkills}
                onRemovePersona={handleRemovePersona}
                onRemoveSkill={handleRemoveSkill}
              />

              {editingMessage ? (
                <div
                  data-slot="editing-message"
                  className="-mx-1 mb-2 flex items-center gap-2 rounded-full bg-surface-chat-responding-pill-bg px-3 py-1 text-surface-chat-responding-pill-fg shadow-[var(--shadow-chat)]"
                >
                  <Pencil
                    className="size-3.5 shrink-0 opacity-75"
                    aria-hidden="true"
                  />
                  <span className="flex-1 truncate text-sm opacity-75">
                    {editingMessage.role === "user"
                      ? t("message.editingUser")
                      : editingMessage.part?.kind === "reasoning"
                        ? t("message.editingReasoning")
                        : editingMessage.part
                          ? t("message.editingStep")
                          : t("message.editingAssistant")}
                  </span>
                  {onCancelMessageEdit ? (
                    <button
                      type="button"
                      onClick={handleCancelMessageEdit}
                      className="shrink-0 rounded-full p-0.5 text-current opacity-75 hover:opacity-100"
                      aria-label={t("message.editCancel")}
                      title={t("message.editCancel")}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              ) : null}

              {stoppedMessages && stoppedMessages.messages.length > 0 ? (
                <StoppedMessageRows
                  stopped={stoppedMessages}
                  canEdit={canEditStoppedMessage}
                  onEdit={handleEditStoppedMessage}
                />
              ) : null}

              {queuedMessagePills.length > 0 && (
                <div className="-mx-1 mb-2 max-h-36 overflow-y-auto">
                  <motion.div
                    initial={false}
                    animate={
                      queuedMessageContentHeight == null
                        ? undefined
                        : { height: queuedMessageContentHeight }
                    }
                    data-slot="queued-message-group"
                    transition={
                      shouldReduceMotion
                        ? { duration: 0 }
                        : {
                            height: {
                              duration: 0.18,
                              ease: [0.215, 0.61, 0.355, 1],
                            },
                          }
                    }
                    className={cn(
                      "overflow-hidden bg-surface-chat-responding-pill-bg text-surface-chat-responding-pill-fg shadow-[var(--shadow-chat)]",
                      queuedMessagePills.length > 1 ||
                        accountQuotaWaitUntil != null
                        ? "rounded-xs"
                        : "rounded-full",
                    )}
                  >
                    <div
                      ref={setQueuedMessageContent}
                      className="flex flex-col gap-1.5 p-1.5"
                    >
                      <AnimatePresence initial={false} mode="popLayout">
                        {queuedMessagePills.map(
                          ({ recordId, payload, index }) => (
                            <motion.div
                              key={recordId}
                              data-slot="queued-message"
                              initial={
                                shouldReduceMotion ? false : { opacity: 0 }
                              }
                              animate={{ opacity: 1 }}
                              exit={{
                                opacity: 0,
                                transition: {
                                  duration: shouldReduceMotion ? 0 : 0.08,
                                },
                              }}
                              transition={{
                                duration: shouldReduceMotion ? 0 : 0.14,
                                ease: [0.165, 0.84, 0.44, 1],
                              }}
                              className="flex items-center gap-2"
                            >
                              <span className="flex-1 truncate pl-1.5 text-sm opacity-75">
                                {payload.sendOptions?.userMessageMetadata
                                  ?.delivery === "steer_unconfirmed"
                                  ? `${t("message.steerUnconfirmedLabel")} `
                                  : ""}
                                {messagePreviewText(payload.text)}
                              </span>
                              {index === 0 &&
                              isStreaming &&
                              canSteerQueuedMessage &&
                              queuedHeadIsVisible ? (
                                <button
                                  type="button"
                                  onClick={handleSteerQueuedMessage}
                                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium text-current opacity-75 hover:bg-surface-chat-responding-pill-fg/15 hover:opacity-100"
                                  aria-label={t("toolbar.steer")}
                                  title={t("toolbar.steerQueued")}
                                >
                                  <IconCornerDownLeft
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                  {t("toolbar.steer")}
                                </button>
                              ) : null}
                              {recordId === stopAndSendRecordId ? (
                                // Where the agent cannot be steered the way
                                // to send now is to stop its turn: the queue
                                // then sends by itself. A button says so
                                // where the message waits, beside the hint
                                // that names the same Esc. A message being
                                // prepared can be stopped for any agent.
                                <button
                                  type="button"
                                  onClick={onStop}
                                  data-slot="queued-message-stop-and-send"
                                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium text-current opacity-75 hover:bg-surface-chat-responding-pill-fg/15 hover:opacity-100"
                                  title={
                                    isPreparing
                                      ? t("queue.stopPreparingAndSendHint")
                                      : t("queue.stopAndSendHint", {
                                          agent: agentDisplayName,
                                        })
                                  }
                                >
                                  <IconPlayerStopFilled
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                  {t("queue.stopAndSend")}
                                </button>
                              ) : null}
                              {index === 0 && onSendQueue ? (
                                <button
                                  type="button"
                                  onClick={() => void onSendQueue()}
                                  className="shrink-0 rounded-full px-2 text-xs"
                                >
                                  {t("common:actions.send")}
                                </button>
                              ) : null}
                              {(
                                recordId === "legacy"
                                  ? Boolean(onDismissQueue)
                                  : Boolean(onUpdateQueue)
                              ) ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleEditQueuedMessage(recordId, payload)
                                  }
                                  className="shrink-0 rounded-full p-0.5 text-current opacity-75 hover:opacity-100"
                                  aria-label={t("queue.edit")}
                                  title={t("queue.edit")}
                                >
                                  <Pencil
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                </button>
                              ) : null}
                              {onDismissQueue ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (
                                      editingQueuedRecordIdRef.current ===
                                      recordId
                                    ) {
                                      setEditingQueuedRecord(null);
                                      setEditingQueuedPersona(null);
                                    }
                                    onDismissQueue?.(
                                      recordId === "legacy"
                                        ? undefined
                                        : recordId,
                                    );
                                  }}
                                  className="shrink-0 rounded-full p-0.5 text-current opacity-75 hover:opacity-100"
                                  aria-label={t("queue.dismiss")}
                                >
                                  <X className="size-3.5" />
                                </button>
                              ) : null}
                            </motion.div>
                          ),
                        )}
                      </AnimatePresence>
                      {accountQuotaWaitUntil != null ? (
                        <QueuedAccountQuotaWait
                          sessionId={agentModelPicker?.accountSessionId}
                          until={accountQuotaWaitUntil}
                          providerLabel={providerDisplayName}
                        />
                      ) : null}
                      {isStreaming && !canSteerMessage ? (
                        // Steering into a live turn is an extension only some
                        // agents implement; on the rest a message waits for
                        // the turn to end. Saying so, and that Esc stops the
                        // turn and sends it at once (Codex's own way out), is
                        // the difference between "queued on purpose" and "my
                        // message was ignored".
                        <p
                          className="px-2 pb-0.5 text-[11px] opacity-80"
                          data-slot="queued-message-no-steering"
                        >
                          {t("queue.noSteeringHere", {
                            agent: agentDisplayName,
                          })}
                        </p>
                      ) : isStreaming ? (
                        // The same wait where the agent can steer: the line
                        // names it (a wait names its cause), also for a turn
                        // the host started without this window, which the
                        // chat shows as running until the host ends it.
                        <p
                          className="px-2 pb-0.5 text-[11px] opacity-80"
                          data-slot="queued-message-waits-for-turn"
                        >
                          {t("queue.waitsForCurrentTurn", {
                            agent: agentDisplayName,
                          })}
                        </p>
                      ) : isPreparing ? (
                        <p
                          className="px-2 pb-0.5 text-[11px] opacity-80"
                          data-slot="queued-message-preparing"
                        >
                          {t("queue.preparing", { agent: agentDisplayName })}
                        </p>
                      ) : null}
                    </div>
                  </motion.div>
                </div>
              )}

              <div
                id={mentionStatusId}
                role="status"
                aria-live="polite"
                className="sr-only"
              >
                {mentionStatusText}
              </div>
              <div className="relative mb-2 min-h-[36px]">
                <PopoverAnchor asChild>
                  <textarea
                    ref={textareaRef}
                    value={text}
                    onChange={handleInput}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    placeholder={inputPlaceholder}
                    disabled={disabled}
                    rows={1}
                    className={cn(
                      "min-h-[36px] w-full resize-none overflow-x-hidden overflow-y-auto bg-transparent px-1 text-sm font-normal leading-relaxed text-foreground placeholder:text-placeholder-composer placeholder:opacity-100 focus:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 disabled:opacity-60",
                      // Backstop for the JS auto-resize cap.
                      surface === "bare"
                        ? "max-h-[clamp(140px,24dvh,300px)]"
                        : "max-h-[200px]",
                      "scrollbar-subtle overscroll-contain",
                    )}
                    aria-label={t("input.ariaLabel")}
                    aria-controls={mentionOpen ? mentionListboxId : undefined}
                    aria-describedby={mentionOpen ? mentionStatusId : undefined}
                    // Lets the global archive-session shortcut (default mod+e)
                    // fire while the composer is focused; other editable fields
                    // keep blocking it (see isArchiveShortcutBlockedTarget).
                    data-chat-composer=""
                    data-testid="chat-composer"
                  />
                </PopoverAnchor>
              </div>

              <ChatInputToolbar
                agentModelPicker={{
                  enabled: scopedControls.agentModelPicker,
                  accountSessionId: agentModelPicker?.accountSessionId,
                  providers,
                  providersLoading,
                  selectedProvider,
                  onProviderChange,
                  currentModelId,
                  currentModelProviderId,
                  currentModel: resolvedCurrentModel,
                  availableModels,
                  modelsLoading,
                  modelStatusMessage,
                  readExecutorSuggestion,
                  onModelChange,
                  onPickerOpen,
                  providerColumnMode,
                }}
                projectPicker={{
                  enabled:
                    scopedControls.projectPicker && projectPicker?.enabled,
                  selectedProjectId,
                  availableProjects,
                  onProjectChange,
                  onCreateProject,
                }}
                reasoningEffort={reasoningEffort}
                fastMode={fastMode}
                runSettingsNotice={runSettingsNotice}
                onRequestComposerFocus={() => textareaRef.current?.focus()}
                contextUsage={{
                  contextTokens,
                  contextLimit,
                  accumulatedCost,
                  costBilling,
                  isContextUsageReady,
                  onCompactContext,
                  canCompactContext,
                  isCompactingContext,
                  supportsCompactionControls,
                }}
                composerActions={{
                  canSend,
                  isStreaming,
                  isPreparing,
                  attachmentsEnabled: scopedControls.attachments,
                  onAttachFiles: handleAttachFiles,
                  onAttachFolders: handleAttachFolders,
                  onLoadChat,
                  disabled,
                  sendDisabledReason,
                  onSend: handleSend,
                  onStop,
                  onSteer: handleSteerCurrentMessage,
                  canSteer: canSteerCurrentMessage,
                }}
                isCompact={isCompact}
              />
            </div>
          </Popover>
        </div>
      </div>
    </TooltipProvider>
  );
}
