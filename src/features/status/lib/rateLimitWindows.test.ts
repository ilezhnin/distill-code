import { describe, expect, it } from "vitest";

import type { ProviderRateLimits, RateLimitWindow } from "./rateLimitTypes";
import {
  getStatusBarUsageSections,
  getTightestUsageSection,
  platformLimitState,
  platformUsedPercent,
  providerMaxUsed,
} from "./rateLimitWindows";

function window(usedPercent: number): RateLimitWindow {
  return {
    usedPercent,
    windowMinutes: 10_080,
    resetsAt: null,
    resetDescription: null,
  };
}

function provider(overrides: Partial<ProviderRateLimits>): ProviderRateLimits {
  return {
    provider: "codex-acp",
    session: null,
    weekly: null,
    updatedAt: 1,
    error: null,
    status: "ok",
    configured: true,
    ...overrides,
  };
}

describe("platformUsedPercent", () => {
  it("uses both Gemini windows for a matching Antigravity model and neither for another family", () => {
    const id = "antigravity-acp";
    const providers = [
      provider({
        provider: id,
        modelWindows: [
          { modelId: "Gemini", period: "session", window: window(25) },
          { modelId: "Gemini", period: "weekly", window: window(100) },
        ],
      }),
    ];
    expect(
      platformLimitState(providers, id, { modelId: "gemini-example" }),
    ).toBe("at-limit");
    expect(
      platformLimitState(providers, id, { modelId: "example-other" }),
    ).toBe("clear");
  });
  it("is the fullest window the candidate spends, never one scoped to another model", () => {
    const providers = [
      provider({
        session: window(20),
        weekly: window(98),
        fableWeekly: window(5),
      }),
    ];
    expect(platformUsedPercent(providers, "codex-acp")).toBe(98);
    expect(
      platformUsedPercent(providers, "codex-acp", {
        scopedWindow: "fableWeekly",
      }),
    ).toBe(98);
    // Fable's own window does not fill up a model that never spends it.
    expect(
      platformUsedPercent(
        [provider({ session: window(20), fableWeekly: window(99) })],
        "codex-acp",
      ),
    ).toBe(20);
  });

  it("has no number for a platform that reports no usage", () => {
    expect(platformUsedPercent([provider({})], "codex-acp")).toBeUndefined();
    expect(
      platformUsedPercent([provider({ weekly: window(50) })], "grok-acp"),
    ).toBeUndefined();
  });

  it("is the number platformLimitState judges", () => {
    const providers = [provider({ weekly: window(98) })];
    expect(
      platformLimitState(providers, "codex-acp", { nearLimitPercent: 85 }),
    ).toBe("near-limit");
    expect(
      platformLimitState(providers, "codex-acp", { nearLimitPercent: 99 }),
    ).toBe("clear");
  });
});

describe("status bar summary windows", () => {
  it("excludes Fable and other single-model caps when account-wide windows exist", () => {
    const claude = provider({
      provider: "claude-acp",
      session: window(20),
      weekly: window(89),
      fableWeekly: window(100),
      modelWindows: [
        { modelId: "sonnet", period: "weekly", window: window(100) },
      ],
    });
    expect(getStatusBarUsageSections(claude).map((s) => s.key)).toEqual([
      "session",
      "weekly",
    ]);
    expect(getTightestUsageSection(claude)?.key).toBe("weekly");
    expect(providerMaxUsed(claude)).toBe(89);
  });

  it("keeps model-scoped windows for providers without account-wide quotas", () => {
    const antigravity = provider({
      provider: "antigravity-acp",
      modelWindows: [
        { modelId: "Gemini", period: "session", window: window(15) },
        { modelId: "Gemini", period: "weekly", window: window(31) },
      ],
    });
    expect(getStatusBarUsageSections(antigravity).map((s) => s.key)).toEqual([
      "model:Gemini:session",
      "model:Gemini:weekly",
    ]);
    expect(getTightestUsageSection(antigravity)?.key).toBe(
      "model:Gemini:weekly",
    );
    expect(providerMaxUsed(antigravity)).toBe(31);
  });

  it("keeps the summary on Gemini when Google's allowance for Claude models is spent", () => {
    const antigravity = provider({
      provider: "antigravity-acp",
      modelWindows: [
        { modelId: "Gemini", period: "weekly", window: window(31) },
        { modelId: "Gemini", period: "session", window: window(15) },
        { modelId: "Claude", period: "session", window: window(100) },
      ],
    });
    expect(providerMaxUsed(antigravity)).toBe(31);
    expect(
      platformLimitState([antigravity], "antigravity-acp", {
        modelId: "claude-opus-5-5",
      }),
    ).toBe("at-limit");
    expect(
      platformLimitState([antigravity], "antigravity-acp", {
        modelId: "gemini-4-neon",
      }),
    ).toBe("clear");
  });

  it("never falls back to Fable alone for the summary percentage", () => {
    const fableOnly = provider({
      provider: "claude-acp",
      fableWeekly: window(100),
    });
    expect(getStatusBarUsageSections(fableOnly)).toEqual([]);
    expect(getTightestUsageSection(fableOnly)).toBeNull();
    expect(providerMaxUsed(fableOnly)).toBe(0);
  });
});
