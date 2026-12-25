import { describe, expect, it } from "vitest";
import {
  ANTIGRAVITY_FALLBACK_COMMANDS,
  effectiveNativeCommandsForComposer,
  nativeCommandToken,
  resolveNativeCommands,
  resolveSubmittedNativeCommand,
} from "../nativeSlashCommands";
import {
  getSubagentToolCallInfo,
  resolveSubagentContext,
} from "../subagentToolCalls";
import { selectHarnessBrigade } from "../harnessBrigade";
import { toolCallLabel } from "../../ui/ToolCallAdapter";
import type { MessageContent } from "@/shared/types/messages";

describe("nativeSlashCommands", () => {
  it("sends Codex commands without their Flock namespace and inserts skills as mentions", () => {
    const base = {
      providerId: "codex-acp",
      commands: ["goal", "review", "plan", "$lint"].map((name) => ({
        name,
        description: name,
      })),
      skillNames: new Set(["review"]),
      hasAttachments: false,
      hasSkills: false,
    };
    const menu = resolveNativeCommands(
      base.commands,
      base.providerId,
      base.skillNames,
    );
    expect(menu.map(nativeCommandToken)).toEqual([
      "/codex:goal",
      "/codex:review",
      "/plan",
      "$lint",
    ]);
    for (const [text, wireText] of [
      ["/codex:goal pause", "/goal pause"],
      ["/codex:review check\ntests", "/review check\ntests"],
      ["/plan", "/plan"],
    ]) {
      expect(resolveSubmittedNativeCommand({ ...base, text })).toMatchObject({
        kind: "native",
        displayText: text,
        wireText,
      });
    }
    for (const text of [
      "/goal",
      "/review",
      "/codex:unknown",
      "$lint docs",
      "/$lint docs",
    ]) {
      expect(
        resolveSubmittedNativeCommand({ ...base, text, hasAttachments: true }),
      ).toEqual({ kind: "none" });
    }
    expect(
      resolveSubmittedNativeCommand({
        ...base,
        text: "/codex:review",
        hasAttachments: true,
      }),
    ).toMatchObject({ kind: "refuse", code: "attachmentsUnsupported" });
  });

  it("routes only advertised Claude skills and commands, preserving plugin and Flock names", () => {
    const base = {
      providerId: "claude-acp",
      commands: ["goal", "review", "claude:review", "claude-api"].map(
        (name) => ({ name, description: name }),
      ),
      skillNames: new Set(["review"]),
      hasAttachments: false,
      hasSkills: false,
    };
    const menu = resolveNativeCommands(
      base.commands,
      base.providerId,
      base.skillNames,
    );
    expect(menu.map((item) => item.insertName)).toEqual([
      "claude:goal",
      "claude:claude:review",
      "claude:review",
      "claude-api",
    ]);
    for (const item of menu) {
      const text = `/${item.insertName} check\nthe examples`;
      expect(resolveSubmittedNativeCommand({ ...base, text })).toMatchObject({
        kind: "native",
        name: item.name,
        displayText: text,
        wireText: `/${item.name} check\nthe examples`,
      });
    }
    for (const text of ["/goal", "/review", "/claude:unknown"]) {
      expect(resolveSubmittedNativeCommand({ ...base, text })).toEqual({
        kind: "none",
      });
    }
    for (const extra of [{ hasSkills: true }, { hasAttachments: true }]) {
      expect(
        resolveSubmittedNativeCommand({
          ...base,
          ...extra,
          text: "/claude:goal",
        }),
      ).toMatchObject({ kind: "refuse", code: "attachmentsUnsupported" });
    }
  });

  it("namespaces collisions with Flock automation commands and deduplicates Flock skills", () => {
    const resolved = resolveNativeCommands(
      ANTIGRAVITY_FALLBACK_COMMANDS,
      "antigravity-acp",
      new Set(["plan"]),
    );
    const goal = resolved.find((cmd) => cmd.name === "goal");
    expect(goal).toMatchObject({
      name: "goal",
      insertName: "antigravity:goal",
      namespaced: true,
      providerId: "antigravity-acp",
    });
    expect(resolved.find((cmd) => cmd.name === "plan")).toBeUndefined();
    expect(resolved.find((cmd) => cmd.name === "swarm")).toMatchObject({
      name: "swarm",
      insertName: "swarm",
      namespaced: false,
    });
  });

  it("uses Antigravity fallback commands before a session emits live commands, then trusts the live list verbatim", () => {
    expect(
      effectiveNativeCommandsForComposer("antigravity-acp", undefined).length,
    ).toBeGreaterThan(0);
    expect(effectiveNativeCommandsForComposer("antigravity-acp", [])).toEqual(
      [],
    );
    expect(effectiveNativeCommandsForComposer("claude-acp", undefined)).toEqual(
      [],
    );
  });

  it("resolves bare and namespaced native commands, keeps bare Flock commands untouched, and refuses foreign harnesses or attachments", () => {
    const base = {
      providerId: "antigravity-acp",
      commands: ANTIGRAVITY_FALLBACK_COMMANDS,
      skillNames: new Set<string>(),
      hasAttachments: false,
      hasSkills: false,
    };

    expect(
      resolveSubmittedNativeCommand({ ...base, text: "/swarm Fix the bug" }),
    ).toEqual({
      kind: "native",
      name: "swarm",
      wireText: "/swarm Fix the bug",
      displayText: "/swarm Fix the bug",
      providerId: "antigravity-acp",
    });

    expect(
      resolveSubmittedNativeCommand({
        ...base,
        text: "/antigravity:goal Ship release",
      }),
    ).toEqual({
      kind: "native",
      name: "goal",
      wireText: "/goal Ship release",
      displayText: "/antigravity:goal Ship release",
      providerId: "antigravity-acp",
    });

    expect(
      resolveSubmittedNativeCommand({ ...base, text: "/goal Track progress" }),
    ).toEqual({ kind: "none" });

    expect(
      resolveSubmittedNativeCommand({
        ...base,
        text: "/swarm With file",
        hasAttachments: true,
      }),
    ).toEqual({
      kind: "refuse",
      code: "attachmentsUnsupported",
      commandName: "swarm",
    });

    expect(
      resolveSubmittedNativeCommand({
        ...base,
        providerId: "claude-acp",
        commands: [],
        text: "/antigravity:swarm Run parallel agents",
      }),
    ).toEqual({
      kind: "refuse",
      code: "foreignHarness",
      commandName: "swarm",
      namespace: "antigravity",
      expectedProviderId: "antigravity-acp",
    });

    // Non-harness namespaces (such as Claude plugin commands, including
    // Claude's `/codex:review` plugin) pass through untouched.
    expect(
      resolveSubmittedNativeCommand({
        ...base,
        providerId: "claude-acp",
        commands: [],
        text: "/engineering:debug auth",
      }),
    ).toEqual({ kind: "none" });
    expect(
      resolveSubmittedNativeCommand({
        ...base,
        providerId: "claude-acp",
        commands: [],
        text: "/codex:review src/app.ts",
      }),
    ).toEqual({ kind: "none" });

    // Unknown slash tokens and empty namespaces on Antigravity stay ordinary
    // messages so file paths like `/tmp is full?` never lose preambles/scratch.
    expect(
      resolveSubmittedNativeCommand({
        ...base,
        text: "/tmp is full, why?",
      }),
    ).toEqual({ kind: "none" });
    expect(
      resolveSubmittedNativeCommand({
        ...base,
        text: "/antigravity: trailing",
      }),
    ).toEqual({ kind: "none" });
  });
});

it("describes the duration the Codex agent requested", () => {
  const label = toolCallLabel((key, opts) => [key, opts?.duration].join(" "), {
    name: "Sleep 5s",
    arguments: { durationMs: 5000 },
  });
  expect(label).toEqual({ text: "tools.agentPause 5 s", verbatim: false });
});

describe("Claude tools", () => {
  it("replaces the bridge's Grep flags with the query and its scope", () => {
    const label = toolCallLabel(
      (key, opts) => [key, opts?.pattern, opts?.path].join(" "),
      {
        name: 'grep -n "widget" src',
        toolName: "Grep",
        arguments: { pattern: "widget", path: "src" },
      },
    );
    expect(label.text).toBe("tools.searchTitleIn widget src");
  });

  it("distinguishes a named agent from its role and keeps message delivery separate from completion", () => {
    const launch = {
      type: "toolRequest" as const,
      id: "agent",
      name: "Check the build",
      toolName: "Agent",
      arguments: {
        name: "Scout",
        subagent_type: "Explore",
        description: "Check the build",
      },
      status: "in_progress" as const,
    };
    const message = {
      type: "toolRequest" as const,
      id: "note",
      name: "SendMessage",
      toolName: "SendMessage",
      arguments: { to: "Scout", summary: "Check Linux too" },
      status: "completed" as const,
    };
    expect(getSubagentToolCallInfo(message)).toEqual({
      activity: "messaging",
      agentName: "Scout",
      label: "Check Linux too",
    });
    expect(
      selectHarnessBrigade({ content: [launch, message], turnFinished: false }),
    ).toEqual([
      expect.objectContaining({
        agentName: "Scout",
        label: "Check the build",
        status: "running",
      }),
    ]);
  });

  it("shows the agent's task on nested tools and keeps workflow progress", () => {
    const t = (key: string, options?: Record<string, unknown>) =>
      options?.skill ? `Load skill ${options.skill}` : key;
    const skill = toolCallLabel(t, {
      name: "Skill",
      toolName: "Skill",
      subagentAgentName: "Scout",
      subagentTaskLabel: "Check the build",
      arguments: { skill: "claude-api" },
    });
    expect(skill.text).toBe("Scout · Check the build · Load skill claude-api");
    const workflow = {
      toolName: "Workflow",
      arguments: { script: "export const meta = {}" },
    };
    expect(toolCallLabel(t, { ...workflow, name: "Workflow" }).text).toBe(
      "tools.runWorkflow",
    );
    expect(
      toolCallLabel(t, { ...workflow, name: "Workflow: Reviewing" }).text,
    ).toBe("Workflow: Reviewing");
  });
});

describe("Antigravity subagent and swarm tools", () => {
  it("classifies invoke_subagent, swarm, manage_subagents, run_workflow, and PascalCase send_message", () => {
    expect(
      getSubagentToolCallInfo({
        toolName: "invoke_subagent",
        arguments: {
          Role: "Codebase Researcher",
          TypeName: "research",
          Prompt: "Inspect the router",
        },
      }),
    ).toEqual({
      activity: "delegating",
      agentName: "Codebase Researcher",
      label: "Inspect the router",
    });

    expect(
      getSubagentToolCallInfo({
        toolName: "swarm",
        arguments: {
          action: "add",
          name: "auditor",
          brief: "Review the diff",
        },
      }),
    ).toEqual({
      activity: "delegating",
      agentName: "auditor",
      label: "Review the diff",
    });

    expect(
      getSubagentToolCallInfo({
        toolName: "swarm",
        arguments: { action: "kill", name: "auditor" },
      }),
    ).toEqual({ activity: "cancelling", agentName: "auditor" });

    expect(
      getSubagentToolCallInfo({
        toolName: "run_workflow",
        arguments: { Description: "Fan out audit across modules" },
      }),
    ).toEqual({
      activity: "delegating",
      agentName: "Workflow",
      label: "Fan out audit across modules",
    });

    const uuid = "12345678-1234-4234-8234-123456789abc";
    expect(
      getSubagentToolCallInfo({
        toolName: "send_message",
        arguments: { Recipient: uuid, Message: "Check line 42" },
      }),
    ).toEqual({
      activity: "messaging",
      agentIds: [uuid],
      label: "Check line 42",
    });

    const transcript: Array<{ content: MessageContent[] }> = [
      {
        content: [
          {
            type: "toolRequest",
            id: "call-1",
            name: "invoke_subagent",
            toolName: "invoke_subagent",
            status: "completed",
            arguments: {
              Role: "Codebase Researcher",
              Prompt: "Inspect the router",
            },
          },
          {
            type: "toolResponse",
            id: "call-1",
            name: "invoke_subagent",
            result: JSON.stringify({ conversationId: uuid }),
            isError: false,
          },
        ],
      },
    ];
    expect(
      resolveSubagentContext(
        "send_message",
        { Recipient: uuid, Message: "Check line 42" },
        transcript,
      ),
    ).toEqual({
      subagentAgentName: "Codebase Researcher",
      subagentTaskLabel: "Inspect the router",
    });
  });

  it("projects swarm add and invoke_subagent into harness brigade without minting chips for swarm status/models", () => {
    const content: MessageContent[] = [
      {
        type: "toolRequest",
        id: "t1",
        name: "swarm",
        toolName: "swarm",
        arguments: { action: "status" },
        status: "completed",
      },
      {
        type: "toolRequest",
        id: "t2",
        name: "swarm",
        toolName: "swarm",
        arguments: { action: "add", name: "worker-1", brief: "Implement fix" },
        status: "in_progress",
      },
      {
        type: "toolRequest",
        id: "t3",
        name: "invoke_subagent",
        toolName: "invoke_subagent",
        arguments: { Role: "Verifier", Prompt: "Run checks" },
        status: "completed",
      },
      {
        type: "toolRequest",
        id: "t4",
        name: "send_message",
        toolName: "send_message",
        arguments: {
          Recipient: "12345678-1234-4234-8234-123456789abc",
          Message: "Re-run lint",
        },
        subagentAgentName: "Verifier",
        status: "completed",
      },
    ];
    const entries = selectHarnessBrigade({ content, turnFinished: false });
    expect(entries.map((entry) => entry.agentName)).toEqual([
      "worker-1",
      "Verifier",
    ]);
    expect(entries[1].latestToolCallId).toBe("t4");
  });

  it("labels manage_subagents kill_all as cancelling all subagents", () => {
    expect(
      getSubagentToolCallInfo({
        toolName: "manage_subagents",
        arguments: { Action: "kill_all" },
      }),
    ).toEqual({ activity: "cancelling", agentName: "all subagents" });
  });

  it("renders cancellingAgents for multi-agent cancellations instead of waitingAgents", () => {
    const t = (key: string, opts?: Record<string, unknown>) =>
      `${key}:${String(opts?.names ?? "")}`;
    const label = toolCallLabel(t, {
      name: "manage_subagents",
      toolName: "manage_subagents",
      arguments: {
        Action: "kill",
        ConversationIds: ["alpha", "beta"],
      },
    });
    expect(label.text).toBe("tools.subagent.cancellingAgents:alpha, beta");
  });
});
