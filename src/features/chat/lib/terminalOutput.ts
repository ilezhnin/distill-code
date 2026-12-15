import type { Message } from "@/shared/types/messages";

const MAX_TERMINAL_HEAD_CHARS = 64 * 1024;
const MAX_TERMINAL_TAIL_CHARS = 192 * 1024;
const MAX_TERMINAL_OUTPUT_CHARS =
  MAX_TERMINAL_HEAD_CHARS + MAX_TERMINAL_TAIL_CHARS;
const TERMINAL_TRUNCATION_MARKER = "\n… [terminal output truncated] …\n";

function clampTerminalOutput(text: string): string {
  if (text.length <= MAX_TERMINAL_OUTPUT_CHARS) return text;
  const head = text.slice(0, MAX_TERMINAL_HEAD_CHARS);
  const tail = text.slice(text.length - MAX_TERMINAL_TAIL_CHARS);
  return `${head}${TERMINAL_TRUNCATION_MARKER}${tail}`;
}

export function appendTerminalOutputToMessage(
  message: Message,
  toolCallId: string,
  data: string,
): Message {
  if (!data) return message;
  let changed = false;
  const content = message.content.map((block) => {
    if (block.type !== "toolRequest" || block.id !== toolCallId) return block;
    changed = true;
    const prev = block.terminalOutput ?? "";
    const next =
      prev.length + data.length <= MAX_TERMINAL_OUTPUT_CHARS
        ? prev + data
        : clampTerminalOutput(
            prev.length <= MAX_TERMINAL_HEAD_CHARS
              ? prev + data
              : prev.slice(0, MAX_TERMINAL_HEAD_CHARS) +
                  (data.length >= MAX_TERMINAL_TAIL_CHARS
                    ? data.slice(data.length - MAX_TERMINAL_TAIL_CHARS)
                    : prev.slice(
                        Math.max(
                          MAX_TERMINAL_HEAD_CHARS,
                          prev.length - (MAX_TERMINAL_TAIL_CHARS - data.length),
                        ),
                      ) + data),
          );
    return { ...block, terminalOutput: next };
  });
  return changed ? { ...message, content } : message;
}

/**
 * The output a running tool has reported so far, as a whole: ACP carries it
 * in `content` of a `tool_call_update` that is not the completion, and each
 * report replaces the one before (the Z.ai/OpenCode bridge sends the whole
 * output every ~90 s). Kept as the request's streamed output, so a long
 * command shows what it is doing and not only for how long.
 */
export function setStreamedToolOutputOnMessage(
  message: Message,
  toolCallId: string,
  output: string,
): Message {
  if (!output) return message;
  const clamped = clampTerminalOutput(output);
  let changed = false;
  const content = message.content.map((block) => {
    if (block.type !== "toolRequest" || block.id !== toolCallId) return block;
    if (block.terminalOutput === clamped) return block;
    changed = true;
    return { ...block, terminalOutput: clamped };
  });
  return changed ? { ...message, content } : message;
}
