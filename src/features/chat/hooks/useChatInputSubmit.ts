import { useCallback, type RefObject } from "react";
import type { SkillCommandMatch } from "@/features/skills/lib/skillChatPrompt";
import type { ChatAttachmentDraft, MessageChip } from "@/shared/types/messages";
import {
  type NativeCommandRefusal,
  submitComposerMessage,
} from "../lib/submitComposerMessage";
import type { NativeSlashCommand } from "../stores/nativeCommandStore";
import type { ChatInputSendHandler, ChatSkillDraft } from "../types";

interface UseChatInputSubmitOptions {
  selectedChipsRef: RefObject<MessageChip[]>;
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

export function useChatInputSubmit({
  selectedChipsRef,
  skillProviderId,
  nativeCommandProviderId,
  selectedPersonaId,
  nativeCommands,
  skillNames,
  onNativeCommandRefused,
  onSend,
  resolveSkillSlashCommand,
}: UseChatInputSubmitOptions) {
  const submitChatInputMessage = useCallback(
    (
      submittedText: string,
      submittedAttachments: ChatAttachmentDraft[],
      submittedSkills: ChatSkillDraft[],
      submitHandler: ChatInputSendHandler = onSend,
    ) =>
      submitComposerMessage({
        text: submittedText,
        attachments: submittedAttachments,
        skills: submittedSkills,
        chips: selectedChipsRef.current,
        skillProviderId,
        nativeCommandProviderId,
        selectedPersonaId,
        nativeCommands,
        skillNames,
        onNativeCommandRefused,
        onSend: submitHandler,
        resolveSkillSlashCommand,
      }),
    [
      nativeCommands,
      onNativeCommandRefused,
      onSend,
      resolveSkillSlashCommand,
      selectedChipsRef,
      selectedPersonaId,
      skillNames,
      skillProviderId,
      nativeCommandProviderId,
    ],
  );

  return { submitChatInputMessage };
}
