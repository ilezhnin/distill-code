import { automationCommandNames } from "@/features/chat-automation/commands";
import type { NativeSlashCommand } from "../stores/nativeCommandStore";

export interface ResolvedNativeCommand {
  /** Native command name on the harness wire (without leading `/`). */
  name: string;
  /** Token inserted into the composer after `/` (may carry `<stem>:` prefix on collision). */
  insertName: string;
  description: string;
  hint?: string;
  /** True when disambiguated with `<stem>:` because bare name belongs to Flock. */
  namespaced: boolean;
  providerId: string;
}

export type NativeCommandResolution =
  | { kind: "none" }
  | {
      kind: "native";
      name: string;
      wireText: string;
      displayText: string;
      providerId: string;
    }
  | {
      kind: "refuse";
      code: "attachmentsUnsupported" | "foreignHarness";
      commandName: string;
      namespace?: string;
      expectedProviderId?: string;
    };

const FLOCK_AUTOMATION_SET: ReadonlySet<string> = new Set(
  automationCommandNames.map((name) => name.toLowerCase()),
);

/**
 * Built-in Antigravity CLI slash commands shown before a brand-new composer
 * has opened a live `agy acp` session; replaced verbatim as soon as the live
 * session emits `available_commands_update`.
 */
export const ANTIGRAVITY_FALLBACK_COMMANDS: readonly NativeSlashCommand[] =
  Object.freeze([
    {
      name: "swarm",
      description:
        "Run parallel named agents and a verifier on a shared message board.",
    },
    {
      name: "boost",
      description:
        "Invoke the Boost multi-agent orchestrator for hard bugs and deep reasoning.",
    },
    {
      name: "teamwork",
      description:
        "Invoke an autonomous team of agents for multi-milestone projects.",
    },
    {
      name: "run-workflow",
      description:
        "Run a dynamic Python workflow orchestrating parallel and staged agents.",
    },
    {
      name: "plan",
      description: "Plan carefully before executing a task.",
    },
    {
      name: "grill-me",
      description: "Interview me to align on a plan before making edits.",
    },
    {
      name: "browser",
      description: "Invoke a browser agent for web checks and UI testing.",
    },
    {
      name: "goal",
      description: "Antigravity's own goal runner.",
    },
    {
      name: "schedule",
      description: "Run an instruction on a recurring schedule or timer.",
    },
    {
      name: "compact",
      description: "Summarize conversation history to free context window.",
    },
    {
      name: "learn",
      description: "Capture reusable rules or skills from recent corrections.",
    },
    {
      name: "usage",
      description: "Show session token usage and account quota.",
    },
  ]);

/**
 * Explicit `<stem>:<cmd>` harness namespaces reserved by Flock for
 * disambiguating native slash commands (e.g. `/antigravity:goal`).
 * Keeping this scoped to harnesses that actually namespace native commands
 * avoids colliding with plugin commands on other harnesses (such as Claude's
 * `/codex:review` plugin).
 */
const STEM_TO_PROVIDER_ID: ReadonlyMap<string, string> = new Map([
  ["antigravity", "antigravity-acp"],
  ["agy", "antigravity-acp"],
]);

export function harnessNamespaceStem(
  providerId: string | null | undefined,
): string {
  const trimmed = providerId?.trim().toLowerCase() ?? "";
  if (!trimmed) return "";
  return trimmed.endsWith("-acp") ? trimmed.slice(0, -4) : trimmed;
}

/** The ACP slash menu also contains Codex skill mentions. Codex treats
 * them as part of a normal prompt, including its context and attachments. */
export function nativeCommandToken(command: ResolvedNativeCommand): string {
  return command.providerId === "codex-acp" && command.name.startsWith("$")
    ? command.name
    : `/${command.insertName}`;
}

function hasIndependentCommands(provider: string): boolean {
  return provider === "claude-acp" || provider === "codex-acp";
}

export function isAntigravityProvider(
  providerId: string | null | undefined,
): boolean {
  return providerId?.trim().toLowerCase() === "antigravity-acp";
}

export function effectiveNativeCommandsForComposer(
  providerId: string | null | undefined,
  sessionCommands: readonly NativeSlashCommand[] | undefined,
): readonly NativeSlashCommand[] {
  if (sessionCommands !== undefined) {
    return sessionCommands;
  }
  if (isAntigravityProvider(providerId)) {
    return ANTIGRAVITY_FALLBACK_COMMANDS;
  }
  return [];
}

/**
 * Resolves live ACP `availableCommands` against Flock's own `/cron`, `/loop`,
 * `/goal` commands and discovered Flock skills:
 * - Collisions with Flock automation commands are namespaced as `/<stem>:<name>`
 *   (e.g. `/antigravity:goal`) so Flock's own commands stay authoritative while
 *   the harness command remains reachable.
 * - Claude's and Codex's native commands are independent of Flock skills. Keep both when
 *   they share a name. Other harnesses may simply mirror Flock's skills.
 */
export function resolveNativeCommands(
  commands: readonly NativeSlashCommand[],
  providerId: string | null | undefined,
  skillNames: ReadonlySet<string>,
): ResolvedNativeCommand[] {
  const normalizedProvider = providerId?.trim().toLowerCase() ?? "";
  if (!normalizedProvider || commands.length === 0) return [];
  const stem = harnessNamespaceStem(normalizedProvider);
  const independent = hasIndependentCommands(normalizedProvider);
  const advertised = new Set(commands.map((c) => c.name.trim().toLowerCase()));
  const resolved: ResolvedNativeCommand[] = [];
  const seenInsert = new Set<string>();

  for (const command of commands) {
    const name = command.name.trim();
    if (!name) continue;
    const lower = name.toLowerCase();
    const automation = FLOCK_AUTOMATION_SET.has(lower);
    if (!automation && !independent && skillNames.has(lower)) continue;
    let insertName = name;
    if (automation || skillNames.has(lower)) {
      if (!stem) continue;
      insertName = `${stem}:${name}`;
      // A plugin may itself own "claude:review". Never strip its prefix.
      while (
        independent &&
        (advertised.has(insertName.toLowerCase()) ||
          skillNames.has(insertName.toLowerCase()))
      ) {
        insertName = `${stem}:${insertName}`;
      }
    }
    if (seenInsert.has(insertName.toLowerCase())) continue;
    seenInsert.add(insertName.toLowerCase());
    resolved.push({
      name,
      insertName,
      description: command.description,
      ...(command.hint ? { hint: command.hint } : {}),
      namespaced: insertName !== name,
      providerId: normalizedProvider,
    });
  }
  return resolved;
}

/**
 * Classifies a composer submission to decide whether it invokes a native ACP
 * slash command, must be refused in place (attachments/skills or foreign
 * harness namespace), or should proceed through the ordinary prompt path.
 */
export function resolveSubmittedNativeCommand(input: {
  text: string;
  providerId: string | null | undefined;
  commands: readonly NativeSlashCommand[];
  skillNames: ReadonlySet<string>;
  hasAttachments: boolean;
  hasSkills: boolean;
}): NativeCommandResolution {
  const trimmed = input.text.trim();
  if (!trimmed.startsWith("/")) return { kind: "none" };
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return { kind: "none" };
  const rawToken = match[1];
  const args = match[2] ?? "";
  const lowerToken = rawToken.toLowerCase();

  // Bare Flock automation commands belong to Flock (`LAWS/CHAT.md`).
  if (FLOCK_AUTOMATION_SET.has(lowerToken)) {
    return { kind: "none" };
  }

  const normalizedProvider = input.providerId?.trim().toLowerCase() ?? "";
  if (!normalizedProvider) return { kind: "none" };

  // Check explicit `<stem>:<cmd>` namespace only when `<stem>` is a known Flock
  // harness stem. Other `foo:bar` commands (such as Claude plugin commands like
  // `/engineering:debug`) are treated as ordinary command tokens.
  const colonIdx = rawToken.indexOf(":");
  if (colonIdx > 0 && colonIdx < rawToken.length - 1) {
    const ns = rawToken.slice(0, colonIdx).toLowerCase();
    const targetProvider = STEM_TO_PROVIDER_ID.get(ns);
    if (targetProvider) {
      const cmd = rawToken.slice(colonIdx + 1);
      if (targetProvider !== normalizedProvider) {
        return {
          kind: "refuse",
          code: "foreignHarness",
          commandName: cmd,
          namespace: ns,
          expectedProviderId: targetProvider,
        };
      }
      if (input.hasAttachments || input.hasSkills) {
        return {
          kind: "refuse",
          code: "attachmentsUnsupported",
          commandName: cmd,
        };
      }
      const wireText = args ? `/${cmd} ${args}` : `/${cmd}`;
      return {
        kind: "native",
        name: cmd,
        wireText,
        displayText: trimmed,
        providerId: normalizedProvider,
      };
    }
  }

  // Skills win over bare names when a Flock skill exists with that name.
  if (input.skillNames.has(lowerToken)) {
    return { kind: "none" };
  }

  // Keep plugin namespaces intact. Only an advertised command may bypass
  // the regular prompt. Codex skill mentions also take the regular path.
  const advertised = resolveNativeCommands(
    input.commands,
    normalizedProvider,
    input.skillNames,
  ).find((command) => command.insertName.toLowerCase() === lowerToken);
  if (!advertised || !nativeCommandToken(advertised).startsWith("/")) {
    return { kind: "none" };
  }

  if (input.hasAttachments || input.hasSkills) {
    return {
      kind: "refuse",
      code: "attachmentsUnsupported",
      commandName: advertised.name,
    };
  }

  return {
    kind: "native",
    name: advertised.name,
    wireText: hasIndependentCommands(normalizedProvider)
      ? `/${advertised.name}${trimmed.slice(rawToken.length + 1)}`
      : trimmed,
    displayText: trimmed,
    providerId: normalizedProvider,
  };
}
