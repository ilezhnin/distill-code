import { expect, it } from "vitest";
import type { Message } from "@/shared/types/messages";
import { sanitizeReplayMessages } from "../lib/replaySanitizer";
import { useChatStore } from "../stores/chatStore";
import { getTimelineMessageIdentity } from "./messageTimelineShared";

it("replays a stored voice utterance without its delivery notice", () => {
  const notice = [
    "[voice: tts-delivery-failed]",
    "Native TTS could not deliver the assistant reply.",
    "Original text: Previous answer",
    "This is TTS delivery state, not live user voice input. Do not respond to this control message or repeat the reply unless re-delivery is still appropriate.",
  ].join("\n");
  const stored: Message = {
    id: "stored-message",
    role: "user",
    created: 1,
    metadata: {
      origin: "voice_conversation",
      voiceUtteranceId: "utterance-1",
      userVisible: true,
    },
    content: [{ type: "text", text: `${notice}\n\nRead the next page.` }],
  };

  const messages = sanitizeReplayMessages([stored]);
  expect(messages).toEqual([
    { ...stored, content: [{ type: "text", text: "Read the next page." }] },
  ]);
  expect(getTimelineMessageIdentity(messages[0])).toBe("voice:utterance-1");
  expect(
    sanitizeReplayMessages([
      { ...stored, content: [{ type: "text", text: notice }] },
    ]),
  ).toEqual([]);
});

it("keeps its own message and content arrays when replacing history", () => {
  const messages: Message[] = [
    { id: "prompt", role: "user", created: 1, content: [] },
  ];
  const session = "history-replacement";
  useChatStore.getState().setMessages(session, messages);
  const saved = useChatStore.getState().messagesBySession[session];
  expect(saved).toEqual(messages);
  expect(saved).not.toBe(messages);
  expect(saved[0].content).not.toBe(messages[0].content);
});
