import { describe, expect, it } from "vitest";
import { buildUsageOverview } from "../usageOverviewModel";
import type { UsageLedger } from "../usageTypes";

const ledger: UsageLedger = {
  version: 1,
  firstEventAt: 1,
  lastUpdatedAt: 2,
  sessions: {
    a: {
      providerId: "goose",
      modelId: "gpt-5",
      modelName: "GPT-5",
      createdAt: Date.parse("2026-08-01T12:00:00"),
      lastActivityAt: Date.parse("2026-08-01T12:00:00"),
      messageCount: 3,
      started: true,
      inputTokens: 80,
      outputTokens: 20,
      cacheTokens: 100,
      totalTokens: 200,
      costUsd: 1.5,
      costCurrency: null,
      turns: 3,
      workedMs: 0,
    },
    b: {
      providerId: "claude-acp",
      modelId: "opus",
      modelName: "Opus",
      createdAt: Date.parse("2026-08-02T12:00:00"),
      lastActivityAt: Date.parse("2026-08-02T12:00:00"),
      messageCount: 1,
      started: true,
      inputTokens: 10,
      outputTokens: 5,
      cacheTokens: 0,
      totalTokens: 15,
      costUsd: null,
      costCurrency: null,
      turns: 0,
      workedMs: 0,
    },
  },
  daily: {
    "2026-08-01": {
      totalTokens: 200,
      inputTokens: 80,
      outputTokens: 20,
      cacheTokens: 100,
      byProvider: { goose: 200 },
    },
    "2026-08-02": {
      totalTokens: 15,
      inputTokens: 10,
      outputTokens: 5,
      cacheTokens: 0,
      byProvider: { "claude-acp": 15 },
    },
  },
};

describe("usageOverviewModel", () => {
  it.each<[string, string | null, string, number]>([
    ["opus[1m]", "Opus 5.6", "Claude Opus 5.6", 29.2],
    ["sonnet", "Sonnet 5.6", "Claude Sonnet 5.6", 14.6],
    ["default", "Opus 5.6", "Claude Opus 5.6", 29.2],
    ["claude-opus-5-6", null, "Claude Opus 5.6", 29.2],
    ["claude-sonnet-5-6", null, "Claude Sonnet 5.6", 14.6],
    ["claude-opus-5-5", "Opus 5.6", "Claude Opus 5.5", 29.2],
    ["sonnet", "Sonnet 5.5", "Claude Sonnet 5.5", 14.6],
  ])("prices %s (%s) including cache reads and writes", (modelId, modelName, label, cost) => {
    const b = {
      ...ledger.sessions.b,
      modelId,
      modelName,
      lastActivityAt: Date.UTC(2026, 11, 22),
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheTokens: 2_000_000,
      cacheWriteTokens: 1_000_000,
      totalTokens: 4_000_000,
    };
    const overview = buildUsageOverview({
      ledger: { ...ledger, sessions: { b } },
    });
    expect(overview.providers[0].models[0].label).toBe(label);
    expect(overview.estimatedCostUsd).toBeCloseTo(cost);
  });

  it("dates an unversioned alias only when usage omitted the release", () => {
    const labelAt = (lastActivityAt: number) => {
      const b = { ...ledger.sessions.b, lastActivityAt };
      return buildUsageOverview({
        ledger: { ...ledger, sessions: { b } },
      }).providers[0].models[0].label;
    };
    const release = Date.UTC(2026, 11, 21);
    expect(labelAt(release - 1)).toBe("Claude Opus 5.5");
    expect(labelAt(release)).toBe("Claude Opus 5.6");
  });

  it("keeps usage from both sides of the Opus alias change in one chat", () => {
    const slice = ledger.sessions.b;
    const b = {
      ...slice,
      lastActivityAt: Date.UTC(2026, 11, 22),
      byModel: {
        "claude-opus-5-5": slice,
        "claude-opus-5-6": slice,
      },
    };
    const overview = buildUsageOverview({
      ledger: { ...ledger, sessions: { b } },
    });
    expect(
      overview.providers[0].models.map((model) => model.label).sort(),
    ).toEqual(["Claude Opus 5.5", "Claude Opus 5.6"]);
  });

  it("aggregates providers, cache share, and catalog-estimated cost", () => {
    const overview = buildUsageOverview({
      ledger,
      enabledProviderIds: ["goose", "claude-acp"],
    });

    expect(overview.totalTokens).toBe(215);
    expect(overview.cacheShare).toBeCloseTo(100 / 190);
    expect(overview.hasPartialCost).toBe(false);
    // goose reported $1.50; claude-acp (Opus 5 on 2026-08-02) estimates
    // (10 * $5 + 5 * $25) / 1e6 = $0.000175.
    expect(overview.estimatedCostUsd).toBeCloseTo(1.500175, 6);
    expect(overview.providers[0]?.id).toBe("goose");
    expect(overview.daily.map((d) => d.totalTokens)).toEqual([200, 15]);
  });

  it("flags partial cost when a costed provider has uncosted sessions", () => {
    const { a } = ledger.sessions;
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: {
          a,
          c: { ...a, costUsd: null, totalTokens: 50 },
        },
      },
      enabledProviderIds: ["goose"],
    });

    expect(overview.estimatedCostUsd).toBe(1.5);
    expect(overview.hasPartialCost).toBe(true);
  });

  it("counts the totals of sessions that aged out of the ledger", () => {
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        archived: {
          goose: {
            sessions: 4,
            chatsStarted: 4,
            messageCount: 8,
            turns: 6,
            inputTokens: 40,
            outputTokens: 20,
            cacheTokens: 40,
            totalTokens: 100,
            costUsd: 0.5,
            costCurrency: null,
            workedMs: 1_000,
            activeDays: 3,
          },
        },
      },
      enabledProviderIds: ["goose", "claude-acp"],
    });

    const goose = overview.providers.find(
      (provider) => provider.id === "goose",
    );
    expect(goose?.sessions).toBe(5);
    expect(goose?.totalTokens).toBe(300);
    expect(goose?.activeDays).toBe(4);
    expect(overview.totalTokens).toBe(315);
    expect(overview.estimatedCostUsd).toBeCloseTo(2.000175, 6);
  });
  it("does not add up costs a provider reported in different currencies", () => {
    const { a } = ledger.sessions;
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: {
          a,
          credits: { ...a, costUsd: 200, costCurrency: "CREDITS" },
        },
      },
      enabledProviderIds: ["goose"],
    });

    const goose = overview.providers.find(
      (provider) => provider.id === "goose",
    );
    expect(goose?.estimatedCostUsd).toBeNull();
    expect(overview.estimatedCostUsd).toBeNull();
    expect(overview.hasPartialCost).toBe(true);
  });

  it("reads an archived fold that dropped a cost as partial", () => {
    // Past the 90-day prune a mixed-currency provider's dropped amounts are
    // gone from the record. The figure that is left is real but short, and a
    // confident "$" total that omits the EUR sessions is the failure.
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: {},
        archived: {
          goose: {
            sessions: 4,
            chatsStarted: 4,
            messageCount: 8,
            turns: 6,
            inputTokens: 40,
            outputTokens: 20,
            cacheTokens: 40,
            totalTokens: 100,
            costUsd: 0.5,
            costCurrency: "USD",
            hasMissingCost: true,
            workedMs: 1_000,
            activeDays: 3,
          },
        },
      },
      enabledProviderIds: ["goose"],
    });

    expect(overview.hasPartialCost).toBe(true);
    // The known part is still reported; it is the completeness that is flagged.
    expect(overview.estimatedCostUsd).toBe(0.5);
  });

  it("keeps a single non-USD currency on the figure it belongs to", () => {
    const { a } = ledger.sessions;
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: { a: { ...a, costUsd: 12, costCurrency: "EUR" } },
      },
      enabledProviderIds: ["goose"],
    });

    expect(overview.estimatedCostUsd).toBe(12);
    expect(overview.costCurrency).toBe("EUR");
    expect(
      overview.providers.find((provider) => provider.id === "goose")
        ?.costCurrency,
    ).toBe("EUR");
  });

  it("treats unspecified currency (null) and explicit USD as the same currency", () => {
    const { a } = ledger.sessions;
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: {
          legacyUsd: {
            ...a,
            providerId: "claude-acp",
            costUsd: 4.5,
            costCurrency: null,
          },
          explicitUsd: {
            ...a,
            providerId: "claude-acp",
            costUsd: 10.25,
            costCurrency: "USD",
          },
          otherProvider: {
            ...a,
            providerId: "grok-acp",
            costUsd: 2.0,
            costCurrency: "USD",
          },
        },
      },
      enabledProviderIds: ["claude-acp", "grok-acp"],
    });

    const claude = overview.providers.find((p) => p.id === "claude-acp");
    expect(claude?.estimatedCostUsd).toBeCloseTo(14.75);
    expect(overview.estimatedCostUsd).toBeCloseTo(16.75);
    expect(overview.hasPartialCost).toBe(false);
  });

  it("reports unavailable cost instead of $0.00 when a zero-cost provider has unpriced sessions", () => {
    const { a } = ledger.sessions;
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: {
          zero: {
            ...a,
            providerId: "kimi-acp",
            costUsd: 0,
            costCurrency: "USD",
            totalTokens: 100,
          },
          unpriced: {
            ...a,
            providerId: "kimi-acp",
            costUsd: null,
            costCurrency: null,
            totalTokens: 500,
          },
        },
      },
      enabledProviderIds: ["kimi-acp"],
    });

    const kimi = overview.providers.find((p) => p.id === "kimi-acp");
    expect(kimi?.estimatedCostUsd).toBeNull();
    expect(overview.estimatedCostUsd).toBeNull();
    expect(overview.hasPartialCost).toBe(true);
  });

  it("marks disconnected providers with historical data as disabled, not enabled", () => {
    const overview = buildUsageOverview({
      ledger,
      enabledProviderIds: ["goose"],
    });

    expect(overview.enabledProviderCount).toBe(1);
    expect(overview.dataProviderCount).toBe(2);
    expect(overview.providers.find((p) => p.id === "goose")?.enabled).toBe(
      true,
    );
    expect(overview.providers.find((p) => p.id === "claude-acp")?.enabled).toBe(
      false,
    );
  });

  it("ignores unstarted zero-activity draft sessions and counts token-bearing active days when tokens exist", () => {
    const { a } = ledger.sessions;
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: {
          a,
          importedZero: {
            ...a,
            createdAt: Date.parse("2024-02-21T12:00:00"),
            lastActivityAt: Date.parse("2024-02-21T12:00:00"),
            messageCount: 6,
            started: true,
            inputTokens: 0,
            outputTokens: 0,
            cacheTokens: 0,
            totalTokens: 0,
            costUsd: null,
            turns: 0,
          },
          blankDraft: {
            ...a,
            createdAt: Date.parse("2026-08-03T12:00:00"),
            lastActivityAt: Date.parse("2026-08-03T12:00:00"),
            messageCount: 0,
            started: false,
            inputTokens: 0,
            outputTokens: 0,
            cacheTokens: 0,
            totalTokens: 0,
            costUsd: null,
            turns: 0,
          },
        },
        daily: {
          "2026-08-01": {
            totalTokens: 200,
            inputTokens: 80,
            outputTokens: 20,
            cacheTokens: 100,
            byProvider: { goose: 200 },
          },
        },
      },
      enabledProviderIds: ["goose"],
    });

    expect(overview.sessions).toBe(2);
    expect(overview.activeDays).toBe(1);
  });

  it("attributes multi-provider session slices to each provider without double-counting sessions", () => {
    const { a } = ledger.sessions;
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: {
          switched: {
            ...a,
            providerId: "antigravity-acp",
            inputTokens: 150,
            outputTokens: 50,
            cacheTokens: 300,
            totalTokens: 500,
            costUsd: 12.5,
            costCurrency: "USD",
            turns: 5,
            byProvider: {
              "claude-acp": {
                inputTokens: 100,
                outputTokens: 30,
                cacheTokens: 200,
                totalTokens: 330,
                costUsd: 12.5,
                costCurrency: "USD",
                turns: 3,
                modelId: "opus[1m]",
                modelName: "opus[1m]",
              },
              "antigravity-acp": {
                inputTokens: 50,
                outputTokens: 20,
                cacheTokens: 100,
                totalTokens: 170,
                costUsd: null,
                costCurrency: null,
                turns: 2,
                modelId: "gemini-4-neon",
                modelName: "Gemini 4 Neon",
              },
            },
          },
        },
        daily: {},
      },
      enabledProviderIds: ["claude-acp", "antigravity-acp"],
    });

    const claude = overview.providers.find((p) => p.id === "claude-acp");
    const ag = overview.providers.find((p) => p.id === "antigravity-acp");
    expect(claude?.totalTokens).toBe(330);
    expect(claude?.estimatedCostUsd).toBe(12.5);
    expect(claude?.activityCount).toBe(3);
    expect(ag?.totalTokens).toBe(170);
    // Gemini 4 Neon: (50 * $3 + 20 * $15 + 100 * $0.15) / 1e6 = $0.000465
    expect(ag?.estimatedCostUsd).toBeCloseTo(0.000465, 6);
    expect(ag?.activityCount).toBe(2);
    expect(overview.totalTokens).toBe(500);
    expect(overview.sessions).toBe(1);
    expect(overview.hasPartialCost).toBe(false);
  });

  it("builds per-model breakdowns sorted by tokens, prices cache writes, and ignores zero-token providers for partial cost", () => {
    const { a } = ledger.sessions;
    const overview = buildUsageOverview({
      ledger: {
        ...ledger,
        sessions: {
          codexHistorical: {
            ...a,
            providerId: "codex-acp",
            modelId: "gpt-5.6-sol",
            modelName: null,
            inputTokens: 1_000_000,
            outputTokens: 100_000,
            cacheTokens: 10_000_000,
            totalTokens: 11_100_000,
            costUsd: null,
            turns: 12,
          },
          codexSmallMany: {
            ...a,
            providerId: "codex-acp",
            modelId: "gpt-6-luna",
            modelName: null,
            inputTokens: 10_000,
            outputTokens: 2_000,
            cacheTokens: 0,
            totalTokens: 12_000,
            costUsd: 0,
            turns: 20,
          },
          claudeWithSubagents: {
            ...a,
            providerId: "claude-acp",
            modelId: "claude-opus-5-5",
            modelName: null,
            inputTokens: 100_000,
            outputTokens: 50_000,
            cacheTokens: 1_200_000,
            cacheWriteTokens: 200_000,
            totalTokens: 1_350_000,
            costUsd: null,
            turns: 6,
            byModel: {
              "claude-opus-5-5": {
                modelId: "claude-opus-5-5",
                modelName: null,
                inputTokens: 80_000,
                outputTokens: 40_000,
                cacheTokens: 1_000_000,
                cacheWriteTokens: 200_000,
                totalTokens: 1_120_000,
                costUsd: null,
                costCurrency: null,
                turns: 4,
              },
              "claude-haiku-5-5": {
                modelId: "claude-haiku-5-5",
                modelName: null,
                inputTokens: 20_000,
                outputTokens: 10_000,
                cacheTokens: 200_000,
                totalTokens: 230_000,
                costUsd: null,
                costCurrency: null,
                turns: 2,
              },
            },
          },
          copilotEmpty: {
            ...a,
            providerId: "copilot-acp",
            modelId: "copilot/auto",
            modelName: "copilot/auto",
            inputTokens: 0,
            outputTokens: 0,
            cacheTokens: 0,
            totalTokens: 0,
            costUsd: null,
            turns: 0,
            messageCount: 1,
          },
        },
      },
      enabledProviderIds: ["codex-acp", "claude-acp", "copilot-acp"],
    });

    const codex = overview.providers.find((p) => p.id === "codex-acp");
    expect(codex?.topModel).toBe("GPT-5.6 Sol");
    expect(codex?.models.map((m) => m.label)).toEqual([
      "GPT-5.6 Sol",
      "GPT-6 Luna",
    ]);
    // GPT-5.6 Sol: 1M * $4 + 0.1M * $20 + 10M * $0.40 = 4 + 2 + 4 = $10.00
    expect(codex?.models[0]?.estimatedCostUsd).toBeCloseTo(10, 5);

    const claude = overview.providers.find((p) => p.id === "claude-acp");
    expect(claude?.sessions).toBe(1);
    expect(claude?.models.map((m) => m.label)).toEqual([
      "Claude Opus 5.5",
      "Claude Haiku 5.5",
    ]);
    // Claude Opus 5.5: 80k * $4 + 40k * $20 + 800k * $0.20 + 200k * $5.00
    // = 0.32 + 0.80 + 0.16 + 1.00 = $2.28
    expect(claude?.models[0]?.estimatedCostUsd).toBeCloseTo(2.28, 5);
    expect(overview.hasPartialCost).toBe(false);
  });
});
