import { baseModelId } from "@/shared/lib/foldedModelId";

export interface UsageModelRates {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion: number;
  cacheWritePerMillion: number;
}

export interface ResolvedUsageModel {
  key: string;
  label: string;
  named: boolean;
  rates: UsageModelRates | null;
}

interface CatalogModelRule {
  providers: readonly string[] | null;
  bucket: string;
  label: string;
  match: (normalizedId: string, normalizedName: string) => boolean;
  rates: UsageModelRates;
}

/** 2026-10-31T00:00:00Z: Claude Code switched `opus`/`sonnet`/`haiku` to 5.5. */
const CLAUDE_5_5_CUTOVER_MS = Date.UTC(2026, 9, 31, 0, 0, 0);
/** 2026-11-09T00:00:00Z: Claude Code switched `fable` from 5.1 to 5.2. */
const CLAUDE_FABLE_5_2_CUTOVER_MS = Date.UTC(2026, 10, 9, 0, 0, 0);
/** Only for usage without a reported version. Some plans still run 5.5. */
const CLAUDE_5_6_CUTOVER_MS = Date.UTC(2026, 11, 21);

const ANTHROPIC_PROVIDERS = ["claude-acp", "antigravity-acp"] as const;
const CODEX_PROVIDERS = ["codex-acp"] as const;
const GROK_PROVIDERS = ["grok-acp"] as const;
const ANTIGRAVITY_PROVIDERS = ["antigravity-acp"] as const;
const KIMI_PROVIDERS = ["kimi-acp"] as const;
const ZAI_PROVIDERS = ["zai-acp"] as const;

function rates(
  inputPerMillion: number,
  outputPerMillion: number,
  cacheReadPerMillion: number,
  cacheWritePerMillion = inputPerMillion,
): UsageModelRates {
  return {
    inputPerMillion,
    outputPerMillion,
    cacheReadPerMillion,
    cacheWritePerMillion,
  };
}

function stripClaudeContextLane(modelId: string): string {
  const match = /^(.+)\[\d+m\]$/i.exec(modelId);
  return match?.[1] ? match[1] : modelId;
}

function stripVendorPrefix(modelId: string): string {
  for (const prefix of ["kimi-code/", "zai-coding-plan/"]) {
    if (modelId.startsWith(prefix)) {
      return modelId.slice(prefix.length);
    }
  }
  return modelId;
}

function resolveClaudeAlias(
  rawId: string,
  rawName: string,
  at: number | null | undefined,
): string {
  const name = rawName.toLowerCase();
  if (rawId === "opus" || rawId === "sonnet" || rawId === "default") {
    if (rawId === "default") {
      if (name.includes("mythos 5.2")) return "claude-mythos-5-2";
      if (name.includes("fable 5.2")) return "claude-fable-5-2";
      if (name.includes("fable 5.1")) return "claude-fable-5-1";
    }
    const family =
      rawId === "sonnet" || (rawId === "default" && name.includes("sonnet"))
        ? "sonnet"
        : "opus";
    const version = /\b(\d+[.-]\d+|5)\b/.exec(name)?.[1];
    if (version) return `claude-${family}-${version.replace(".", "-")}`;
    if (at != null && at > 0 && at < CLAUDE_5_5_CUTOVER_MS)
      return `claude-${family}-5`;
    return at != null && at > 0 && at < CLAUDE_5_6_CUTOVER_MS
      ? `claude-${family}-5-5`
      : `claude-${family}-5-6`;
  }
  if (rawId === "haiku") {
    if (name.includes("5.5")) return "claude-haiku-5-5";
    if (name.includes("4.5")) return "claude-haiku-4-5";
    return at != null && at > 0 && at < CLAUDE_5_5_CUTOVER_MS
      ? "claude-haiku-4-5"
      : "claude-haiku-5-5";
  }
  if (rawId === "fable") {
    if (name.includes("5.2")) return "claude-fable-5-2";
    if (name.includes("5.1")) return "claude-fable-5-1";
    if (/\bfable\s+5\b/.test(name)) return "claude-fable-5";
    return at != null && at > 0 && at < CLAUDE_FABLE_5_2_CUTOVER_MS
      ? "claude-fable-5-1"
      : "claude-fable-5-2";
  }
  return rawId;
}

const CATALOG_RULES: readonly CatalogModelRule[] = [
  // Anthropic
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-fable-5-2",
    label: "Claude Fable 5.2",
    match: (id, name) => id.includes("fable-5-2") || name.includes("fable 5.2"),
    rates: rates(8.0, 40.0, 0.2, 10.0),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-fable-5-1",
    label: "Claude Fable 5.1",
    match: (id, name) => id.includes("fable-5-1") || name.includes("fable 5.1"),
    rates: rates(10.0, 50.0, 0.25, 12.5),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-fable-5",
    label: "Claude Fable 5",
    match: (id, name) =>
      id === "claude-fable-5" ||
      id.startsWith("claude-fable-5-20") ||
      /\bfable 5\b/.test(name),
    rates: rates(10.0, 50.0, 1.0, 12.5),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-mythos-5-2",
    label: "Claude Mythos 5.2",
    match: (id, name) =>
      id.includes("mythos-5-2") || name.includes("mythos 5.2"),
    rates: rates(8.0, 40.0, 0.2, 10.0),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-mythos-5-1",
    label: "Claude Mythos 5.1",
    match: (id, name) =>
      id.includes("mythos-5-1") || name.includes("mythos 5.1"),
    rates: rates(10.0, 50.0, 0.25, 12.5),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-opus-5-6",
    label: "Claude Opus 5.6",
    match: (id, name) => id.includes("opus-5-6") || name.includes("opus 5.6"),
    rates: rates(4.0, 20.0, 0.2, 5.0),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    match: (id, name) => id.includes("opus-5-5") || name.includes("opus 5.5"),
    rates: rates(4.0, 20.0, 0.2, 5.0),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-opus-5",
    label: "Claude Opus 5",
    match: (id, name) =>
      id === "claude-opus-5" ||
      id.startsWith("claude-opus-5-20") ||
      /\bopus 5\b/.test(name),
    rates: rates(5.0, 25.0, 0.5, 6.25),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-opus-4-8",
    label: "Claude Opus 4.8",
    match: (id, name) => id.includes("opus-4-8") || name.includes("opus 4.8"),
    rates: rates(5.0, 25.0, 0.5, 6.25),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-opus-4-7",
    label: "Claude Opus 4.7",
    match: (id, name) => id.includes("opus-4-7") || name.includes("opus 4.7"),
    rates: rates(5.0, 25.0, 0.5, 6.25),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-opus-4-6",
    label: "Claude Opus 4.6",
    match: (id, name) => id.includes("opus-4-6") || name.includes("opus 4.6"),
    rates: rates(5.0, 25.0, 0.5, 6.25),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-opus-4-5",
    label: "Claude Opus 4.5",
    match: (id, name) => id.includes("opus-4-5") || name.includes("opus 4.5"),
    rates: rates(5.0, 25.0, 0.5, 6.25),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-opus-4",
    label: "Claude Opus 4",
    match: (id, name) =>
      id.startsWith("claude-opus-4") || /\bopus 4(\.1)?\b/.test(name),
    rates: rates(15.0, 75.0, 1.5, 18.75),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-sonnet-5-6",
    label: "Claude Sonnet 5.6",
    match: (id, name) =>
      id.includes("sonnet-5-6") || name.includes("sonnet 5.6"),
    rates: rates(2.0, 10.0, 0.1, 2.5),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    match: (id, name) =>
      id.includes("sonnet-5-5") || name.includes("sonnet 5.5"),
    rates: rates(2.0, 10.0, 0.1, 2.5),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-sonnet-5",
    label: "Claude Sonnet 5",
    match: (id, name) =>
      id === "claude-sonnet-5" ||
      id.startsWith("claude-sonnet-5-20") ||
      /\bsonnet 5\b/.test(name),
    rates: rates(2.0, 10.0, 0.2, 2.5),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-sonnet-4-6",
    label: "Claude Sonnet 4.6",
    match: (id, name) =>
      id.includes("sonnet-4-6") || name.includes("sonnet 4.6"),
    rates: rates(3.0, 15.0, 0.3, 3.75),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-sonnet-4",
    label: "Claude Sonnet 4",
    match: (id, name) =>
      id.includes("sonnet-4") ||
      id.includes("3-7-sonnet") ||
      id.includes("3-5-sonnet") ||
      /\bsonnet (4|3\.7|3\.5)\b/.test(name),
    rates: rates(3.0, 15.0, 0.3, 3.75),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    match: (id, name) => id.includes("haiku-5-5") || name.includes("haiku 5.5"),
    rates: rates(0.1, 0.5, 0.01, 0.125),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-haiku-4-5",
    label: "Claude Haiku 4.5",
    match: (id, name) => id.includes("haiku-4-5") || name.includes("haiku 4.5"),
    rates: rates(1.0, 5.0, 0.1, 1.25),
  },
  {
    providers: ANTHROPIC_PROVIDERS,
    bucket: "claude-3-5-haiku",
    label: "Claude Haiku 3.5",
    match: (id, name) => id.includes("3-5-haiku") || name.includes("haiku 3.5"),
    rates: rates(0.8, 4.0, 0.08, 1.0),
  },

  // OpenAI / Codex
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-6.3-astra",
    label: "GPT-6.3 Astra",
    match: (id) => id === "gpt-6.3-astra",
    rates: rates(8.0, 40.0, 0.4, 10.0),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-6.2-astra",
    label: "GPT-6.2 Astra",
    match: (id) => id === "gpt-6.2-astra",
    rates: rates(8.0, 40.0, 0.4, 10.0),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    match: (id) => id === "gpt-6.2-sol",
    rates: rates(2.0, 10.0, 0.1, 2.5),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-6.1-sol",
    label: "GPT-6.1 Sol",
    match: (id) => id === "gpt-6.1-sol",
    rates: rates(2.0, 10.0, 0.1, 2.5),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    match: (id) => id === "gpt-6.1-terra",
    rates: rates(1.0, 5.0, 0.05, 1.25),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-6-astra",
    label: "GPT-6 Astra",
    match: (id) => id === "gpt-6-astra",
    rates: rates(10.0, 50.0, 1.0, 12.5),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-6-sol",
    label: "GPT-6 Sol",
    match: (id) => id === "gpt-6-sol",
    rates: rates(2.0, 10.0, 0.2, 2.5),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-6-luna",
    label: "GPT-6 Luna",
    match: (id) => id === "gpt-6-luna",
    rates: rates(0.1, 0.5, 0.01, 0.125),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.6-sol",
    label: "GPT-5.6 Sol",
    match: (id) => id === "gpt-5.6-sol",
    rates: rates(4.0, 20.0, 0.4, 5.0),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.6-terra",
    label: "GPT-5.6 Terra",
    match: (id) => id === "gpt-5.6-terra",
    rates: rates(2.0, 12.0, 0.2, 2.5),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.6-luna",
    label: "GPT-5.6 Luna",
    match: (id) => id === "gpt-5.6-luna",
    rates: rates(0.2, 1.2, 0.02, 0.25),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.5",
    label: "GPT-5.5",
    match: (id) => id === "gpt-5.5" || id.startsWith("gpt-5.5-"),
    rates: rates(5.0, 30.0, 0.5),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.4-mini",
    label: "GPT-5.4 Mini",
    match: (id) => id === "gpt-5.4-mini" || id.startsWith("gpt-5.4-mini-"),
    rates: rates(0.75, 4.5, 0.075),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.4",
    label: "GPT-5.4",
    match: (id) => id === "gpt-5.4" || id.startsWith("gpt-5.4-"),
    rates: rates(2.5, 15.0, 0.25),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.3-codex-spark",
    label: "GPT-5.3 Codex Spark",
    match: (id) => id === "gpt-5.3-codex-spark",
    rates: rates(1.75, 14.0, 0.175),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.3-codex",
    label: "GPT-5.3 Codex",
    match: (id) => id === "gpt-5.3-codex" || id.startsWith("gpt-5.3-"),
    rates: rates(1.75, 14.0, 0.175),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.2-codex",
    label: "GPT-5.2 Codex",
    match: (id) => id === "gpt-5.2-codex",
    rates: rates(1.75, 14.0, 0.175),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.2",
    label: "GPT-5.2",
    match: (id) => id === "gpt-5.2" || id.startsWith("gpt-5.2-"),
    rates: rates(1.75, 14.0, 0.175),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.1-codex-max",
    label: "GPT-5.1 Codex Max",
    match: (id) => id === "gpt-5.1-codex-max",
    rates: rates(1.25, 10.0, 0.125),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.1-codex-mini",
    label: "GPT-5.1 Codex Mini",
    match: (id) => id === "gpt-5.1-codex-mini",
    rates: rates(0.25, 2.0, 0.025),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.1-codex",
    label: "GPT-5.1 Codex",
    match: (id) => id === "gpt-5.1-codex",
    rates: rates(1.25, 10.0, 0.125),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5.1",
    label: "GPT-5.1",
    match: (id) => id === "gpt-5.1" || id.startsWith("gpt-5.1-"),
    rates: rates(1.25, 10.0, 0.125),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5-codex",
    label: "GPT-5 Codex",
    match: (id) => id === "gpt-5-codex" || id.startsWith("gpt-5-codex-"),
    rates: rates(1.25, 10.0, 0.125),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5-mini",
    label: "GPT-5 Mini",
    match: (id) => id === "gpt-5-mini" || id.startsWith("gpt-5-mini-"),
    rates: rates(0.25, 2.0, 0.025),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "gpt-5",
    label: "GPT-5",
    match: (id) => id === "gpt-5" || id.startsWith("gpt-5-20"),
    rates: rates(1.25, 10.0, 0.125),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "codex-auto-review",
    label: "Codex Auto Review",
    match: (id) => id === "codex-auto-review",
    rates: rates(2.5, 15.0, 0.25),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "o4-mini",
    label: "o4-mini",
    match: (id) =>
      id === "o4-mini" ||
      id.startsWith("o4-mini-") ||
      id.startsWith("codex-mini"),
    rates: rates(1.1, 4.4, 0.275),
  },
  {
    providers: CODEX_PROVIDERS,
    bucket: "o3",
    label: "o3",
    match: (id) => id === "o3" || id.startsWith("o3-"),
    rates: rates(2.0, 8.0, 0.5),
  },

  // xAI / Grok
  {
    providers: GROK_PROVIDERS,
    bucket: "grok-4.7-build-fast",
    label: "Grok 4.7 Fast",
    match: (id, name) =>
      id === "grok-4.7-build-fast" || name.includes("grok 4.7 fast"),
    rates: rates(2.0, 6.0, 0.5),
  },
  {
    providers: GROK_PROVIDERS,
    bucket: "grok-4.7",
    label: "Grok 4.7",
    match: (id) =>
      id === "grok-4.7" || id === "grok-4.7-build" || id === "current",
    rates: rates(2.0, 6.0, 0.5),
  },
  {
    providers: GROK_PROVIDERS,
    bucket: "grok-4.6",
    label: "Grok 4.6",
    match: (id) => id === "grok-4.6" || id === "grok-4.6-build",
    rates: rates(2.0, 6.0, 0.5),
  },
  {
    providers: GROK_PROVIDERS,
    bucket: "grok-4.5",
    label: "Grok 4.5",
    match: (id) => id === "grok-4.5" || id === "grok-4.5-build",
    rates: rates(2.0, 6.0, 0.3),
  },

  // Google Antigravity
  {
    providers: ANTIGRAVITY_PROVIDERS,
    bucket: "gemini-4-neon",
    label: "Gemini 4 Neon",
    match: (id) => id === "gemini-4-neon",
    rates: rates(3.0, 15.0, 0.15),
  },
  {
    providers: ANTIGRAVITY_PROVIDERS,
    bucket: "gemini-4-carbon",
    label: "Gemini 4 Carbon",
    match: (id) => id === "gemini-4-carbon",
    rates: rates(4.0, 20.0, 0.2),
  },
  {
    providers: ANTIGRAVITY_PROVIDERS,
    bucket: "gemini-helium",
    label: "Gemini Helium",
    match: (id) => id === "gemini-helium" || id === "gemini-4-helium",
    rates: rates(1.5, 7.5, 0.075),
  },
  {
    providers: ANTIGRAVITY_PROVIDERS,
    bucket: "gemini-4-hydrogen",
    label: "Gemini 4 Hydrogen",
    match: (id) => id === "gemini-4-hydrogen",
    rates: rates(1.5, 7.5, 0.075),
  },
  {
    providers: ANTIGRAVITY_PROVIDERS,
    bucket: "gemini-pro-orchestrator-argon",
    label: "Orchestrator (Argon)",
    match: (id) => id === "gemini-pro-orchestrator-argon",
    rates: rates(4.0, 20.0, 0.2),
  },
  {
    providers: ANTIGRAVITY_PROVIDERS,
    bucket: "gemini-pro-orchestrator-neon",
    label: "Orchestrator (Neon)",
    match: (id) => id === "gemini-pro-orchestrator-neon",
    rates: rates(3.0, 15.0, 0.15),
  },
  {
    providers: ANTIGRAVITY_PROVIDERS,
    bucket: "gemini-pro-orchestrator",
    label: "Orchestrator (Carbon)",
    match: (id) => id === "gemini-pro-orchestrator",
    rates: rates(4.0, 20.0, 0.2),
  },

  // Moonshot / Kimi
  {
    providers: KIMI_PROVIDERS,
    bucket: "k3.1-pro-highspeed",
    label: "K3.1 Pro Highspeed",
    match: (id) => id === "k3.1-pro-highspeed",
    rates: rates(4.0, 20.0, 0.2, 4.0),
  },
  {
    providers: KIMI_PROVIDERS,
    bucket: "k3.1-pro",
    label: "K3.1 Pro",
    match: (id) => id === "k3.1-pro",
    rates: rates(2.0, 10.0, 0.2, 2.0),
  },
  {
    providers: KIMI_PROVIDERS,
    bucket: "k3-256k",
    label: "K3-256k",
    match: (id) => id === "k3-256k",
    rates: rates(3.0, 15.0, 0.3, 3.0),
  },
  {
    providers: KIMI_PROVIDERS,
    bucket: "k3",
    label: "K3",
    match: (id) => id === "k3",
    rates: rates(3.0, 15.0, 0.3, 3.0),
  },
  {
    providers: KIMI_PROVIDERS,
    bucket: "kimi-for-coding-highspeed",
    label: "K2.7 Code Highspeed",
    match: (id) => id === "kimi-for-coding-highspeed",
    rates: rates(1.9, 8.0, 0.38),
  },
  {
    providers: KIMI_PROVIDERS,
    bucket: "kimi-for-coding",
    label: "K2.8 Preview",
    match: (id, name) => id === "kimi-for-coding" || name.includes("k2.8"),
    rates: rates(0.95, 4.0, 0.19),
  },

  // Z.ai / GLM
  {
    providers: ZAI_PROVIDERS,
    bucket: "glm-5.3-flash",
    label: "GLM-5.3-Flash",
    match: (id) => id === "glm-5.3-flash",
    rates: rates(0.15, 0.5, 0.03),
  },
  {
    providers: ZAI_PROVIDERS,
    bucket: "glm-5.3",
    label: "GLM-5.3",
    match: (id) => id === "glm-5.3",
    rates: rates(1.4, 4.4, 0.26),
  },
  {
    providers: ZAI_PROVIDERS,
    bucket: "glm-5.4",
    label: "GLM-5.4",
    match: (id) => id === "glm-5.4",
    rates: rates(1.4, 4.4, 0.26),
  },
];

/**
 * Resolves a model record to its canonical bucket key, display label, and
 * list-price USD token rates (when known for that provider).
 */
export function resolveUsageModel({
  providerId,
  modelId,
  modelName,
  at,
}: {
  providerId?: string | null;
  modelId: string | null;
  modelName: string | null;
  at?: number | null;
}): ResolvedUsageModel | null {
  const unfoldedId = baseModelId(modelId);
  const rawName = modelName?.trim() || null;
  if (!unfoldedId && !rawName) return null;
  if (unfoldedId === "<synthetic>" || rawName === "<synthetic>") return null;

  const strippedId = unfoldedId
    ? stripVendorPrefix(
        providerId === "claude-acp"
          ? stripClaudeContextLane(unfoldedId.toLowerCase())
          : unfoldedId.toLowerCase(),
      )
    : "";
  const effectiveId =
    providerId === "claude-acp"
      ? resolveClaudeAlias(strippedId, rawName ?? "", at)
      : strippedId;
  // A concrete id wins over a stale alias label after a model switch.
  const normalizedName =
    providerId === "claude-acp" && strippedId.startsWith("claude-")
      ? ""
      : (rawName ?? "").toLowerCase();

  for (const rule of CATALOG_RULES) {
    if (
      rule.providers &&
      (!providerId || !rule.providers.includes(providerId))
    ) {
      continue;
    }
    if (rule.match(effectiveId, normalizedName)) {
      return {
        key: rule.bucket,
        label: rule.label,
        named: true,
        rates: rule.rates,
      };
    }
  }

  if (!unfoldedId) {
    return rawName
      ? { key: rawName, label: rawName, named: true, rates: null }
      : null;
  }
  const wasFolded = unfoldedId !== modelId;
  if (wasFolded || !rawName || rawName === modelId) {
    return { key: unfoldedId, label: unfoldedId, named: false, rates: null };
  }
  return { key: unfoldedId, label: rawName, named: true, rates: null };
}

/**
 * Estimates USD cost at vendor list prices from token counts when a bridge did
 * not report a positive USD cost.
 */
export function estimateUsageTokenCostUsd(
  rates: UsageModelRates | null,
  tokens: {
    inputTokens: number;
    outputTokens: number;
    cacheTokens: number;
    cacheWriteTokens?: number;
  },
): number | null {
  if (!rates) return null;
  const cacheWrite = Math.min(
    Math.max(0, tokens.cacheTokens),
    Math.max(0, tokens.cacheWriteTokens ?? 0),
  );
  const cacheRead = Math.max(0, tokens.cacheTokens - cacheWrite);
  const input = Math.max(0, tokens.inputTokens);
  const output = Math.max(0, tokens.outputTokens);
  return (
    (input * rates.inputPerMillion +
      output * rates.outputPerMillion +
      cacheRead * rates.cacheReadPerMillion +
      cacheWrite * rates.cacheWritePerMillion) /
    1_000_000
  );
}
