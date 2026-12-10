import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addSessionWorkedMs,
  buildUsageSummary,
  flushUsageLedger,
  getUsageLedger,
  mergeUsageLedgers,
  noteSessionWorkState,
  projectBenchmarkUsage,
  reconcileHostSessionUsage,
  recordTurnElapsedMs,
  subscribeUsageLedger,
  recordSessionTokens,
  resetUsageLedgerForTests,
  syncUsageSessions,
} from "../usageLedger";
import type { UsageLedger, UsageSessionRecord } from "../usageTypes";
import { USAGE_LEDGER_STORAGE_KEY } from "../usageTypes";

const DAY_MS = 24 * 60 * 60 * 1000;

function storedLedger(): UsageLedger {
  const raw = window.localStorage.getItem(USAGE_LEDGER_STORAGE_KEY);
  expect(raw).toBeTruthy();
  return JSON.parse(raw ?? "{}") as UsageLedger;
}

describe("usageLedger", () => {
  afterEach(() => {
    resetUsageLedgerForTests();
  });

  it("persists session metadata and token snapshots", () => {
    syncUsageSessions([
      {
        id: "s1",
        createdAt: "2026-08-01T00:00:00.000Z",
        updatedAt: "2026-08-02T00:00:00.000Z",
        lastMessageAt: "2026-08-02T00:00:00.000Z",
        messageCount: 4,
        providerId: "goose",
        modelId: "gpt-5",
        modelName: "GPT-5",
      },
    ]);
    recordSessionTokens("s1", {
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      costUsd: 0.42,
    });

    const ledger = getUsageLedger();
    expect(ledger.sessions.s1?.totalTokens).toBe(150);
    expect(ledger.sessions.s1?.costUsd).toBe(0.42);
    expect(ledger.sessions.s1?.modelName).toBe("GPT-5");
    expect(ledger.sessions.s1?.started).toBe(true);

    flushUsageLedger();
    const stored = window.localStorage.getItem(USAGE_LEDGER_STORAGE_KEY);
    expect(stored).toContain('"s1"');
  });

  it("keeps token totals monotonic on replace and adds on add", () => {
    recordSessionTokens("s1", {
      mode: "replace",
      inputTokens: 100,
      outputTokens: 20,
      totalTokens: 120,
    });
    recordSessionTokens("s1", {
      mode: "replace",
      inputTokens: 80,
      outputTokens: 10,
      totalTokens: 90,
    });
    expect(getUsageLedger().sessions.s1?.totalTokens).toBe(120);

    recordSessionTokens("s1", {
      mode: "add",
      inputTokens: 5,
      outputTokens: 5,
      cacheTokens: 10,
      turnsDelta: 1,
    });
    const session = getUsageLedger().sessions.s1;
    expect(session?.inputTokens).toBe(105);
    expect(session?.cacheTokens).toBe(10);
    expect(session?.turns).toBe(1);
  });

  it("adds later smaller token snapshots instead of dropping them", () => {
    recordSessionTokens("s1", {
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
    });
    recordSessionTokens("s1", {
      inputTokens: 40,
      outputTokens: 10,
      totalTokens: 50,
    });
    expect(getUsageLedger().sessions.s1?.totalTokens).toBe(200);
  });

  it("adds each per-turn snapshot, even one above the running total", () => {
    recordSessionTokens("s1", {
      inputTokens: 100,
      outputTokens: 50,
      cacheTokens: 10,
      totalTokens: 150,
      turnsDelta: 1,
    });
    recordSessionTokens("s1", {
      inputTokens: 200,
      outputTokens: 60,
      cacheTokens: 30,
      totalTokens: 260,
      turnsDelta: 1,
    });
    const session = getUsageLedger().sessions.s1;
    expect(session?.inputTokens).toBe(300);
    expect(session?.outputTokens).toBe(110);
    expect(session?.cacheTokens).toBe(40);
    expect(session?.totalTokens).toBe(410);
    expect(session?.turns).toBe(2);
  });
});

describe("usageLedger persistence", () => {
  afterEach(() => {
    resetUsageLedgerForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("flushes a pending write when the window goes away", () => {
    vi.useFakeTimers();
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    addSessionWorkedMs("s1", 1_000);
    expect(setItem).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("pagehide"));
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(storedLedger().sessions.s1?.workedMs).toBe(1_000);
  });
});

describe("two windows writing the same ledger", () => {
  afterEach(() => {
    resetUsageLedgerForTests();
  });

  /** What another window's write looks like to this one. */
  function otherWindowWrites(ledger: UsageLedger): void {
    window.localStorage.setItem(
      USAGE_LEDGER_STORAGE_KEY,
      JSON.stringify(ledger),
    );
    window.dispatchEvent(
      new StorageEvent("storage", { key: USAGE_LEDGER_STORAGE_KEY }),
    );
  }

  it("merges the other window's session instead of overwriting it", () => {
    // The detached session window is a real feature. Flushing our copy over
    // theirs lost their delta; dropping ours lost the debounced mutation.
    // Sessions are keyed by id and a chat lives in one window, so both survive.
    vi.useFakeTimers();
    const unsubscribe = subscribeUsageLedger(() => {});
    try {
      recordSessionTokens(
        "ours",
        { mode: "add", totalTokens: 10, turnsDelta: 1 },
        { providerId: "goose" },
      );
      flushUsageLedger();
      const base = storedLedger();

      // Ours is pending (debounced, not yet flushed)…
      recordSessionTokens("ours", { mode: "add", totalTokens: 5 });
      // …and the other window writes its own chat at the same moment.
      otherWindowWrites({
        ...base,
        sessions: {
          ...base.sessions,
          theirs: {
            ...base.sessions.ours,
            totalTokens: 99,
            inputTokens: 99,
            outputTokens: 0,
          },
        },
      });

      const merged = getUsageLedger();
      expect(merged.sessions.theirs?.totalTokens).toBe(99);
      expect(merged.sessions.ours?.totalTokens).toBe(15);
      // The merge is not written back at once — two busy windows answering
      // each other's write with one of their own was a write loop…
      expect(storedLedger().sessions.ours?.totalTokens).toBe(10);
      // …but the pending write carries it, so the other window converges too.
      vi.advanceTimersByTime(1_000);
      const stored = storedLedger();
      expect(stored.sessions.theirs?.totalTokens).toBe(99);
      expect(stored.sessions.ours?.totalTokens).toBe(15);
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
  });
});

describe("usageLedger writes only what changed", () => {
  afterEach(() => {
    resetUsageLedgerForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // Recent enough that the flush's retention prune keeps the record.
  const source = {
    id: "s1",
    createdAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
    updatedAt: new Date(Date.now() - DAY_MS).toISOString(),
    lastMessageAt: new Date(Date.now() - DAY_MS).toISOString(),
    messageCount: 3,
    providerId: "claude-acp",
    modelId: "fable",
    modelName: "Fable",
    effort: "high",
  };

  it("does not rewrite the ledger when a session sync changes nothing", () => {
    vi.useFakeTimers();
    syncUsageSessions([source]);
    flushUsageLedger();
    const before = getUsageLedger();
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    // The stats page re-syncs the whole list on every change to it.
    syncUsageSessions([source, { ...source }]);
    vi.advanceTimersByTime(1_000);

    expect(setItem).not.toHaveBeenCalled();
    expect(getUsageLedger()).toBe(before);
  });

  it("still writes a sync that moves a session forward", () => {
    vi.useFakeTimers();
    syncUsageSessions([source]);
    flushUsageLedger();

    syncUsageSessions([{ ...source, messageCount: 4 }]);
    vi.advanceTimersByTime(1_000);

    expect(storedLedger().sessions.s1?.messageCount).toBe(4);
  });

  it("moves the first event back for a session older than every other", () => {
    syncUsageSessions([source]);
    flushUsageLedger();
    const firstEventAt = getUsageLedger().firstEventAt;

    syncUsageSessions([
      source,
      {
        ...source,
        id: "s0",
        createdAt: new Date(Date.now() - 10 * DAY_MS).toISOString(),
      },
    ]);

    expect(getUsageLedger().firstEventAt).toBeLessThan(firstEventAt ?? 0);
    expect(getUsageLedger().sessions.s0).toBeDefined();
  });

  it("shares the records a usage update did not touch, and edits none in place", () => {
    recordSessionTokens("s1", { mode: "add", totalTokens: 10, costUsd: 0.1 });
    recordSessionTokens("s2", { mode: "add", totalTokens: 20, costUsd: 0.2 });
    const before = getUsageLedger();
    const s1Before = { ...before.sessions.s1 };

    recordSessionTokens("s1", { mode: "add", totalTokens: 5, costUsd: 0.05 });
    const after = getUsageLedger();

    expect(after).not.toBe(before);
    expect(after.sessions.s2).toBe(before.sessions.s2);
    expect(after.sessions.s1).not.toBe(before.sessions.s1);
    // The previous ledger a subscriber may still hold is left as it was.
    expect(before.sessions.s1).toEqual(s1Before);
    expect(after.sessions.s1?.totalTokens).toBe(15);
    expect(after.sessions.s1?.costUsd).toBe(0.1 + 0.05);
  });
});

describe("mergeUsageLedgers", () => {
  function ledger(over: Partial<UsageLedger> = {}): UsageLedger {
    return {
      version: 1,
      firstEventAt: null,
      lastUpdatedAt: null,
      sessions: {},
      daily: {},
      ...over,
    };
  }

  function session(over: Partial<UsageSessionRecord> = {}): UsageSessionRecord {
    return {
      providerId: "goose",
      modelId: null,
      modelName: null,
      createdAt: 1,
      lastActivityAt: 1,
      messageCount: 0,
      started: true,
      inputTokens: 0,
      outputTokens: 0,
      cacheTokens: 0,
      totalTokens: 0,
      costUsd: null,
      costCurrency: null,
      turns: 0,
      workedMs: 0,
      ...over,
    };
  }

  it("keeps the copy of a session that saw more of it", () => {
    const merged = mergeUsageLedgers(
      ledger({
        sessions: { s1: session({ lastActivityAt: 20, totalTokens: 8 }) },
      }),
      ledger({
        sessions: { s1: session({ lastActivityAt: 10, totalTokens: 3 }) },
      }),
    );

    expect(merged.sessions.s1?.totalTokens).toBe(8);
  });

  it("keeps the larger of two same-day rollups and the earliest first event", () => {
    const merged = mergeUsageLedgers(
      ledger({
        firstEventAt: 50,
        lastUpdatedAt: 80,
        daily: {
          "2026-09-01": {
            totalTokens: 10,
            inputTokens: 6,
            outputTokens: 4,
            cacheTokens: 0,
            byProvider: { goose: 10 },
          },
        },
      }),
      ledger({
        firstEventAt: 20,
        lastUpdatedAt: 90,
        daily: {
          "2026-09-01": {
            totalTokens: 7,
            inputTokens: 7,
            outputTokens: 0,
            cacheTokens: 0,
            byProvider: { goose: 7, claude: 3 },
          },
        },
      }),
    );

    expect(merged.daily["2026-09-01"]).toEqual({
      totalTokens: 10,
      inputTokens: 7,
      outputTokens: 4,
      cacheTokens: 0,
      byProvider: { goose: 10, claude: 3 },
    });
    expect(merged.firstEventAt).toBe(20);
    expect(merged.lastUpdatedAt).toBe(90);
  });
});

describe("usageLedger cost currency", () => {
  afterEach(() => {
    resetUsageLedgerForTests();
  });

  it("keeps the reported currency with the cost", () => {
    recordSessionTokens("s1", {
      mode: "add",
      totalTokens: 10,
      costUsd: 1.5,
      costCurrency: "eur",
    });
    recordSessionTokens("s1", {
      mode: "add",
      totalTokens: 10,
      costUsd: 0.5,
      costCurrency: "EUR",
    });

    const session = getUsageLedger().sessions.s1;
    expect(session?.costUsd).toBe(2);
    expect(session?.costCurrency).toBe("EUR");
  });

  it("retains old session identities and costs in both currencies", () => {
    // A bridge that reported EUR for a while and USD after, both past the
    // 90-day prune: the archived record keeps one currency and silently drops
    // the other amounts, so a "$" total on the Stats page was short with no
    // partial-cost marker anywhere.
    const staleAt = Date.now() - 120 * DAY_MS;
    recordSessionTokens(
      "eur-session",
      { mode: "add", totalTokens: 10, costUsd: 3, costCurrency: "EUR" },
      { providerId: "goose" },
      staleAt,
    );
    recordSessionTokens(
      "usd-session",
      { mode: "add", totalTokens: 10, costUsd: 5, costCurrency: "USD" },
      { providerId: "goose" },
      staleAt,
    );

    flushUsageLedger();

    const ledger = storedLedger();
    expect(ledger.sessions["eur-session"]?.costUsd).toBe(3);
    expect(ledger.sessions["eur-session"]?.costCurrency).toBe("EUR");
    expect(ledger.sessions["usd-session"]?.costUsd).toBe(5);
    expect(ledger.sessions["usd-session"]?.costCurrency).toBe("USD");
  });

  it("preserves old counters for later cumulative updates", () => {
    const staleAt = Date.now() - 120 * DAY_MS;
    for (const id of ["a", "b"]) {
      recordSessionTokens(
        id,
        { mode: "add", totalTokens: 10, costUsd: 2, costCurrency: "USD" },
        { providerId: "goose" },
        staleAt,
      );
    }

    flushUsageLedger();

    expect(storedLedger().sessions.a?.costUsd).toBe(2);
    expect(storedLedger().sessions.b?.costUsd).toBe(2);
    recordSessionTokens("a", {
      mode: "replace",
      totalTokens: 15,
      costUsd: 3,
      costCurrency: "USD",
    });
    flushUsageLedger();
    expect(storedLedger().sessions.a?.totalTokens).toBe(15);
    expect(storedLedger().sessions.a?.costUsd).toBe(3);
  });

  it("replaces rather than sums a cost that arrives in another currency", () => {
    recordSessionTokens("s1", {
      mode: "add",
      totalTokens: 10,
      costUsd: 4,
      costCurrency: "USD",
    });
    recordSessionTokens("s1", {
      mode: "add",
      totalTokens: 10,
      costUsd: 120,
      costCurrency: "credits",
    });

    const session = getUsageLedger().sessions.s1;
    expect(session?.costUsd).toBe(120);
    expect(session?.costCurrency).toBe("CREDITS");
  });

  it("treats null and USD as the same currency when adding costs", () => {
    recordSessionTokens("s1", {
      mode: "add",
      totalTokens: 10,
      costUsd: 1.5,
      costCurrency: null,
    });
    recordSessionTokens("s1", {
      mode: "add",
      totalTokens: 10,
      costUsd: 2.5,
      costCurrency: "USD",
    });

    const session = getUsageLedger().sessions.s1;
    expect(session?.costUsd).toBe(4);
    expect(session?.costCurrency).toBe("USD");
  });
});

describe("usageLedger provider switching, summary, worked time, and host reconciliation", () => {
  afterEach(() => {
    resetUsageLedgerForTests();
  });

  it("preserves prior provider usage in byProvider when a session switches providers", () => {
    recordSessionTokens(
      "chat-1",
      {
        mode: "add",
        inputTokens: 100,
        outputTokens: 50,
        cacheTokens: 200,
        totalTokens: 350,
        costUsd: 5.25,
        costCurrency: "USD",
        turnsDelta: 2,
      },
      { providerId: "claude-acp", modelId: "opus[1m]", modelName: "opus[1m]" },
    );

    syncUsageSessions([
      {
        id: "chat-1",
        createdAt: "2026-12-01T10:00:00.000Z",
        updatedAt: "2026-12-02T10:00:00.000Z",
        messageCount: 6,
        providerId: "antigravity-acp",
        modelId: "gemini-4-neon",
        modelName: "Gemini 4 Neon",
      },
    ]);

    recordSessionTokens(
      "chat-1",
      {
        mode: "add",
        inputTokens: 40,
        outputTokens: 10,
        cacheTokens: 50,
        totalTokens: 100,
        turnsDelta: 1,
      },
      {
        providerId: "antigravity-acp",
        modelId: "gemini-4-neon",
        modelName: "Gemini 4 Neon",
      },
    );

    const session = getUsageLedger().sessions["chat-1"];
    expect(session?.providerId).toBe("antigravity-acp");
    expect(session?.totalTokens).toBe(450);
    expect(session?.byProvider?.["claude-acp"]).toMatchObject({
      totalTokens: 350,
      costUsd: 5.25,
      costCurrency: "USD",
      turns: 2,
    });
    expect(session?.byProvider?.["antigravity-acp"]).toMatchObject({
      totalTokens: 100,
      costUsd: null,
      turns: 1,
    });
  });

  it("separates chatsStarted from benchmark and worker agents, and anchors firstEventAt to tracked usage", () => {
    syncUsageSessions([
      {
        id: "imported-2024",
        createdAt: "2024-02-21T12:00:00.000Z",
        updatedAt: "2024-02-21T12:00:05.000Z",
        messageCount: 6,
        providerId: "claude-acp",
      },
      {
        id: "user-chat",
        createdAt: "2026-09-13T10:00:00.000Z",
        updatedAt: "2026-09-13T10:05:00.000Z",
        messageCount: 4,
        providerId: "claude-acp",
      },
      {
        id: "worker-1",
        createdAt: "2026-09-14T10:00:00.000Z",
        updatedAt: "2026-09-14T10:05:00.000Z",
        messageCount: 2,
        started: true,
        providerId: "claude-acp",
      },
    ]);
    recordSessionTokens(
      "user-chat",
      { mode: "add", inputTokens: 10, outputTokens: 5, turnsDelta: 1 },
      { providerId: "claude-acp" },
      Date.parse("2026-09-13T10:05:00.000Z"),
    );
    projectBenchmarkUsage({
      sessionId: "bench-1",
      providerId: "grok-acp",
      modelId: "grok-4.7",
      effort: null,
      inputTokens: 100,
      outputTokens: 20,
      cacheTokens: 500,
      costUsd: 0.1,
      durationMs: 1_000,
      finishedAt: Date.parse("2026-10-01T10:00:00.000Z"),
    });

    const summary = buildUsageSummary(new Set(["worker-1"]));
    expect(summary.chatsStarted).toBe(2); // imported-2024 + user-chat (not worker-1, not bench-1)
    expect(summary.agentsSpawned).toBe(4); // all 4 started sessions
    expect(summary.firstEventAt).toBe(Date.parse("2026-09-13T10:00:00.000Z"));
  });

  it("does not double-count workedMs when a live work timer is active", () => {
    noteSessionWorkState("live-1", "streaming", 1_000);
    recordTurnElapsedMs("live-1", 50_000, 3_000);
    noteSessionWorkState("live-1", "idle", 4_000);

    expect(getUsageLedger().sessions["live-1"]?.workedMs).toBe(3_000);

    // Without an active live work timer, elapsedMs is still recorded.
    recordTurnElapsedMs("bg-1", 120, 5_000);
    expect(getUsageLedger().sessions["bg-1"]?.workedMs).toBe(120);
  });

  it("reconciles missed host usage and re-attributes leaked Claude cost", () => {
    syncUsageSessions([
      {
        id: "missed-grok",
        createdAt: "2026-11-10T10:00:00.000Z",
        updatedAt: "2026-11-10T10:30:00.000Z",
        messageCount: 2,
        providerId: "grok-acp",
      },
      {
        id: "switched-ag",
        createdAt: "2026-12-04T10:00:00.000Z",
        updatedAt: "2026-12-04T11:00:00.000Z",
        messageCount: 4,
        providerId: "antigravity-acp",
      },
    ]);
    recordSessionTokens(
      "switched-ag",
      {
        mode: "replace",
        inputTokens: 100,
        outputTokens: 50,
        costUsd: 9.5,
        costCurrency: "USD",
      },
      { providerId: "antigravity-acp" },
      Date.parse("2026-12-04T11:00:00.000Z"),
    );

    reconcileHostSessionUsage([
      {
        sessionId: "missed-grok",
        messageUsage: {
          inputTokens: 1_000,
          outputTokens: 200,
          cacheTokens: 8_000,
          turns: 1,
          elapsedMs: 0,
          lastEventAt: Date.parse("2026-11-10T10:30:00.000Z"),
        },
        latestCost: null,
      },
      {
        sessionId: "switched-ag",
        messageUsage: null,
        latestCost: {
          amount: 9.5,
          currency: "USD",
          providerId: "claude-acp",
        },
      },
    ]);

    const ledger = getUsageLedger();
    expect(ledger.sessions["missed-grok"]).toMatchObject({
      inputTokens: 1_000,
      outputTokens: 200,
      cacheTokens: 8_000,
      totalTokens: 9_200,
      turns: 1,
    });
    expect(
      ledger.sessions["switched-ag"]?.byProvider?.["claude-acp"],
    ).toMatchObject({
      costUsd: 9.5,
      costCurrency: "USD",
    });
    expect(
      ledger.sessions["switched-ag"]?.byProvider?.["antigravity-acp"]?.costUsd,
    ).toBeNull();
  });

  it("drops zero-token legacy archived counters once their provider sessions are already re-synced", () => {
    window.localStorage.setItem(
      USAGE_LEDGER_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        firstEventAt: 1_000,
        lastUpdatedAt: 2_000,
        sessions: {
          s1: {
            providerId: "codex-acp",
            modelId: null,
            modelName: null,
            createdAt: 1_000,
            lastActivityAt: 1_500,
            messageCount: 10,
            started: true,
            inputTokens: 0,
            outputTokens: 0,
            cacheTokens: 0,
            totalTokens: 0,
            costUsd: null,
            costCurrency: null,
            turns: 0,
            workedMs: 0,
          },
          s2: {
            providerId: "codex-acp",
            modelId: null,
            modelName: null,
            createdAt: 1_100,
            lastActivityAt: 1_600,
            messageCount: 12,
            started: true,
            inputTokens: 0,
            outputTokens: 0,
            cacheTokens: 0,
            totalTokens: 0,
            costUsd: null,
            costCurrency: null,
            turns: 0,
            workedMs: 0,
          },
        },
        daily: {},
        archived: {
          "codex-acp": {
            sessions: 2,
            chatsStarted: 2,
            messageCount: 22,
            turns: 0,
            inputTokens: 0,
            outputTokens: 0,
            cacheTokens: 0,
            totalTokens: 0,
            costUsd: null,
            costCurrency: null,
            workedMs: 0,
            activeDays: 2,
          },
        },
      }),
    );

    const ledger = getUsageLedger();
    expect(ledger.archived).toBeUndefined();
    const summary = buildUsageSummary();
    expect(summary.chatsStarted).toBe(2);
    expect(summary.agentsSpawned).toBe(2);
  });
});
