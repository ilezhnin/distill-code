import { describe, expect, it } from "vitest";
import type { TextContent } from "@/shared/types/messages";
import {
  agentMessageBoundarySeparator,
  appendSegmentedTextBlock,
  appendSegmentedTextBlockInPlace,
  getAgentMessageSegment,
  isDistinctAgentMessageSegment,
  rememberTextBlockSegment,
} from "../agentMessageSegments";

describe("agentMessageSegments", () => {
  it("prefers _meta.providerMessageId over rewritten wire messageId and reads AIR phase", () => {
    expect(
      getAgentMessageSegment({
        messageId: "host-reply-1",
        _meta: {
          providerMessageId: "msg_native_1",
          jetbrains: { air: { version: 1, phase: "commentary" } },
        },
      }),
    ).toEqual({ itemId: "msg_native_1", phase: "commentary" });

    expect(
      getAgentMessageSegment({
        messageId: "msg_wire_1",
      }),
    ).toEqual({ itemId: "msg_wire_1", phase: null });

    expect(getAgentMessageSegment({})).toEqual({ itemId: null, phase: null });
  });

  it("treats only provably changed itemId or phase as a distinct message item", () => {
    expect(
      isDistinctAgentMessageSegment(
        { itemId: "msg_1", phase: "commentary" },
        { itemId: "msg_1", phase: "commentary" },
      ),
    ).toBe(false);
    expect(
      isDistinctAgentMessageSegment(
        { itemId: null, phase: null },
        { itemId: null, phase: null },
      ),
    ).toBe(false);
    expect(
      isDistinctAgentMessageSegment(
        { itemId: "msg_1", phase: null },
        { itemId: null, phase: null },
      ),
    ).toBe(false);
    expect(
      isDistinctAgentMessageSegment(
        { itemId: "msg_1", phase: null },
        { itemId: "msg_2", phase: null },
      ),
    ).toBe(true);
    expect(
      isDistinctAgentMessageSegment(
        { itemId: null, phase: "commentary" },
        { itemId: null, phase: "final_answer" },
      ),
    ).toBe(true);
  });

  it("computes the exact newline padding needed for a single blank-line boundary", () => {
    expect(agentMessageBoundarySeparator("Sentence.", "```distill-wave")).toBe(
      "\n\n",
    );
    expect(
      agentMessageBoundarySeparator("Sentence.\n", "```distill-wave"),
    ).toBe("\n");
    expect(
      agentMessageBoundarySeparator("Sentence.\r\n", "\r\n```distill-wave"),
    ).toBe("");
    expect(
      agentMessageBoundarySeparator("Sentence.\n\n", "```distill-wave"),
    ).toBe("");
    expect(agentMessageBoundarySeparator("", "```distill-wave")).toBe("");
    expect(agentMessageBoundarySeparator("Sentence.", "")).toBe("");
  });

  it("does not consume a boundary on an empty leading chunk of a new item", () => {
    let block: TextContent = { type: "text", text: "Commentary." };
    rememberTextBlockSegment(block, { itemId: "msg_1", phase: "commentary" });

    // Empty chunk on msg_2 must not advance the tracked segment early.
    block = appendSegmentedTextBlock(block, "", {
      itemId: "msg_2",
      phase: "final_answer",
    });
    block = appendSegmentedTextBlock(block, "```distill-wave\n{}\n```", {
      itemId: "msg_2",
      phase: "final_answer",
    });

    expect(block.text).toBe("Commentary.\n\n```distill-wave\n{}\n```");

    const replayBlock: TextContent = { type: "text", text: "Commentary." };
    rememberTextBlockSegment(replayBlock, {
      itemId: "msg_1",
      phase: "commentary",
    });
    appendSegmentedTextBlockInPlace(replayBlock, "", {
      itemId: "msg_2",
      phase: "final_answer",
    });
    appendSegmentedTextBlockInPlace(replayBlock, "```distill-wave\n{}\n```", {
      itemId: "msg_2",
      phase: "final_answer",
    });

    expect(replayBlock.text).toBe("Commentary.\n\n```distill-wave\n{}\n```");
  });
});
