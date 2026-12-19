import type { SkillCommandMatch } from "@/features/skills/lib/skillChatPrompt";
import { isPromiseLike } from "@/shared/lib/isPromiseLike";
import type { ChatAttachmentDraft, MessageChip } from "@/shared/types/messages";
import type { NativeSlashCommand } from "../stores/nativeCommandStore";
import type { ChatInputSendHandler, ChatSkillDraft } from "../types";
import {
  type NativeCommandResolution,
  resolveSubmittedNativeCommand,
} from "./nativeSlashCommands";
import { buildSkillSendPayload } from "./skillSendPayload";

export type NativeCommandRefusal = Extract<
  NativeCommandResolution,
  { kind: "refuse" }
>;

interface SubmitComposerMessageOptions {
  text: string;
  attachments: ChatAttachmentDraft[];
  skills: ChatSkillDraft[];
  chips?: MessageChip[];
  skillProviderId?: string | null;
  nativeCommandProviderId?: string | null;
  selectedPersonaId?: string | null;
  nativeCommands?: readonly NativeSlashCommand[];
  skillNames?: ReadonlySet<string>;
  onNativeCommandRefused?: (refusal: NativeCommandRefusal) => void;
  onSend: ChatInputSendHandler;
  resolveSkillSlashCommand: (
    message: string,
  ) => SkillCommandMatch<ChatSkillDraft> | null;
}

export async function submitComposerMessage({
  text,
  attachments,
  skills,
  chips = [],
  skillProviderId,
  nativeCommandProviderId,
  selectedPersonaId,
  nativeCommands = [],
  skillNames,
  onNativeCommandRefused,
  onSend,
  resolveSkillSlashCommand,
}: SubmitComposerMessageOptions) {
  const nativeResolution = resolveSubmittedNativeCommand({
    text,
    providerId: nativeCommandProviderId ?? skillProviderId,
    commands: nativeCommands,
    skillNames: skillNames ?? new Set<string>(),
    hasAttachments: attachments.length > 0,
    hasSkills: skills.length > 0,
  });
  if (nativeResolution.kind === "refuse") {
    onNativeCommandRefused?.(nativeResolution);
    return false;
  }
  if (nativeResolution.kind === "native") {
    const sendResult = onSend(
      nativeResolution.wireText,
      selectedPersonaId,
      undefined,
      {
        displayText: nativeResolution.displayText,
        ...(chips.length > 0 ? { chips } : {}),
        commandOrigin: "composer" as const,
        nativeCommand: {
          name: nativeResolution.name,
          providerId: nativeResolution.providerId,
        },
      },
    );
    const accepted = isPromiseLike<boolean>(sendResult)
      ? await sendResult
      : sendResult;
    return accepted !== false;
  }

  const slashSkillCommand =
    skills.length === 0 ? resolveSkillSlashCommand(text) : null;
  const { messageText, sendOptions } = buildSkillSendPayload(
    text,
    skills,
    slashSkillCommand,
    { providerId: skillProviderId },
  );
  const mergedChips =
    sendOptions?.chips && sendOptions.chips.length > 0
      ? [...chips, ...sendOptions.chips]
      : chips;
  // Typed here, so it is the operator's: the one origin besides their own
  // terminal whose /goal or /loop runs as the command (`automationCommand`).
  const mergedSendOptions = {
    ...sendOptions,
    ...(mergedChips.length > 0 ? { chips: mergedChips } : {}),
    commandOrigin: "composer" as const,
  };
  const submittedText = sendOptions ? messageText : messageText.trim();
  const submittedAttachments = attachments.length > 0 ? attachments : undefined;
  const sendResult = onSend(
    submittedText,
    selectedPersonaId,
    submittedAttachments,
    mergedSendOptions,
  );
  const accepted = isPromiseLike<boolean>(sendResult)
    ? await sendResult
    : sendResult;
  return accepted !== false;
}
