/**
 * The ledger on the desktop, where it lives in a document and the native store
 * announces every write to every window — the one that made it included.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FlockDocumentChange } from "@/shared/api/flockStore";
import type { UsageLedger } from "../usageTypes";

const LEDGER_PATH = "state/usage-ledger.json";
const ARCHIVE_PATH = "imports/usage-archive-v2.json";

const native = vi.hoisted(() => ({
  disk: null as string | null,
  archive: null as string | null,
  ledgerReads: 0,
  patches: [] as string[],
  writes: [] as string[],
  writerId: null as string | null,
  onChanged: null as ((event: { payload: FlockDocumentChange }) => void) | null,
}));

vi.mock("@/shared/api/flockStore", () => ({
  isDesktopRuntime: () => true,
  readFlockDocument: vi.fn(
    async (path: string, onDigest?: (digest: string) => void) => {
      if (path === LEDGER_PATH) {
        native.ledgerReads++;
        if (native.disk) onDigest?.(native.disk);
        return native.disk;
      }
      if (path === ARCHIVE_PATH) return native.archive;
      return null;
    },
  ),
  writeFlockDocument: vi.fn(
    async (
      _path: string,
      contents: string,
      writerId?: string,
      base?: string,
    ) => {
      if (base) {
        native.patches.push(contents);
        if (base !== native.disk) return null;
        const data = JSON.parse(contents);
        data.sessions = { ...JSON.parse(base).sessions, ...data.sessions };
        contents = JSON.stringify(data);
      }
      native.disk = contents;
      native.writerId = writerId ?? null;
      native.writes.push(contents);
      return contents;
    },
  ),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    async (
      _name: string,
      handler: (event: { payload: FlockDocumentChange }) => void,
    ) => {
      native.onChanged = handler;
      return () => {};
    },
  ),
}));

/** The notice the native store sends after any window writes the ledger. */
async function announceWrite(writerId = native.writerId): Promise<void> {
  native.onChanged?.({ payload: { path: LEDGER_PATH, writerId } });
  await vi.advanceTimersByTimeAsync(0);
}

function otherWindowLedger(tokens = 99): UsageLedger {
  const now = Date.now();
  return {
    version: 1,
    firstEventAt: now - 1_000,
    lastUpdatedAt: now,
    sessions: {
      theirs: {
        providerId: "claude-acp",
        modelId: null,
        modelName: null,
        createdAt: now - 1_000,
        lastActivityAt: now,
        messageCount: 1,
        started: true,
        inputTokens: tokens,
        outputTokens: 0,
        cacheTokens: 0,
        totalTokens: tokens,
        costUsd: null,
        costCurrency: null,
        turns: 1,
        workedMs: 0,
      },
    },
    daily: {},
  };
}

describe("usage ledger change notices on the desktop", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    native.disk = null;
    native.archive = null;
    native.ledgerReads = 0;
    native.patches = [];
    native.writes = [];
    native.writerId = null;
    native.onChanged = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function hydratedLedger() {
    const ledger = await import("../usageLedger");
    await ledger.initializeUsageLedger();
    expect(native.onChanged).not.toBeNull();
    return ledger;
  }

  async function delayExternalRead() {
    const { readFlockDocument } = await import("@/shared/api/flockStore");
    let finish!: (contents: string) => void;
    vi.mocked(readFlockDocument).mockReturnValueOnce(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    await announceWrite("other-window");
    return finish;
  }

  it("ignores the notice of its own write, even with a change pending", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.writes).toHaveLength(1);
    expect(native.writerId).toEqual(expect.any(String));

    // A usage update lands before the notice of that write comes back.
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 5 });
    const pending = ledger.getUsageLedger();
    await announceWrite();
    expect(native.ledgerReads).toBe(1);

    // A pending change must not turn our own notice into another write.
    expect(ledger.getUsageLedger()).toBe(pending);
    expect(native.writes).toHaveLength(1);

    // The pending change is still written on its own schedule.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(native.writes).toHaveLength(2);
    const stored = JSON.parse(native.writes[1] ?? "{}") as UsageLedger;
    expect(stored.sessions.ours?.totalTokens).toBe(15);
  });

  it("adopts another window's write when nothing of its own is pending", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);

    native.disk = JSON.stringify(otherWindowLedger());
    await announceWrite("other-window");

    expect(ledger.getUsageLedger().sessions.theirs?.totalTokens).toBe(99);
    expect(native.writes).toHaveLength(1);

    // Our delayed notice cannot mask another window restoring the same bytes.
    await announceWrite();
    expect(native.ledgerReads).toBe(2);
    native.disk = native.writes[0] ?? null;
    await announceWrite("other-window");
    expect(ledger.getUsageLedger().sessions.ours?.totalTokens).toBe(10);
  });

  it("does not let a late read roll back an already adopted external update", async () => {
    const ledger = await hydratedLedger();
    const finish = await delayExternalRead();
    native.disk = JSON.stringify(otherWindowLedger(200));
    await announceWrite("other-window");
    finish(JSON.stringify(otherWindowLedger(100)));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ledger.getUsageLedger().sessions.theirs?.totalTokens).toBe(200);
    expect(native.writes).toHaveLength(0);
  });

  it("accepts a valid earlier read if the newer external read fails", async () => {
    const ledger = await hydratedLedger();
    const finish = await delayExternalRead();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { readFlockDocument } = await import("@/shared/api/flockStore");
    vi.mocked(readFlockDocument).mockRejectedValueOnce(
      new Error("read failed"),
    );
    await announceWrite("other-window");
    finish(JSON.stringify(otherWindowLedger()));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(warning).toHaveBeenCalledOnce();
    expect(ledger.getUsageLedger().sessions.theirs?.totalTokens).toBe(99);
    expect(native.writes).toHaveLength(0);
  });

  it("stops saving when overlapping windows agree in different session order", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });
    const first = await delayExternalRead();
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    first(JSON.stringify(otherWindowLedger()));
    await vi.advanceTimersByTimeAsync(0);

    // Each window merges the other window's sessions first.
    const merged = ledger.getUsageLedger();
    const second = await delayExternalRead();
    await vi.advanceTimersByTimeAsync(1_000);
    native.disk = JSON.stringify({
      ...merged,
      sessions: Object.fromEntries(Object.entries(merged.sessions).reverse()),
    });
    second(native.disk);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(native.writes).toHaveLength(2);
    expect(ledger.getUsageLedger()).toEqual(merged);
  });

  it("keeps the adopted ledger when two equivalent reads outlive a merge", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });
    const first = await delayExternalRead();
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    first(JSON.stringify(otherWindowLedger()));
    await vi.advanceTimersByTimeAsync(0);

    const second = await delayExternalRead();
    const third = await delayExternalRead();
    await vi.advanceTimersByTimeAsync(1_000);
    const merged = native.writes[1];
    second(merged);
    await vi.advanceTimersByTimeAsync(0);
    third(merged);
    await vi.advanceTimersByTimeAsync(0);
    // Closing the window flushes even if the debounce hasn't fired.
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.disk).toBe(merged);
    expect(native.writes).toHaveLength(2);
    expect(ledger.getUsageLedger().sessions.ours?.totalTokens).toBe(10);
    expect(ledger.getUsageLedger().sessions.theirs?.totalTokens).toBe(99);
  });

  it("repairs an overlapping write that missed a local session", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("theirs", { mode: "add", totalTokens: 99 });
    const older = JSON.stringify(ledger.getUsageLedger());
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });
    const finish = await delayExternalRead();
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);

    native.disk = older;
    finish(older);
    await vi.advanceTimersByTimeAsync(1_000);
    const saved = JSON.parse(native.disk ?? "{}") as UsageLedger;
    expect(saved.sessions.ours?.totalTokens).toBe(10);
    expect(saved.sessions.theirs?.totalTokens).toBe(99);
  });

  it("does not keep replying to a merge with a tied session", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", {
      mode: "add",
      totalTokens: 10,
      costUsd: 0.5,
    });
    const local = ledger.getUsageLedger();
    const other = JSON.stringify({
      ...local,
      sessions: { ours: { ...local.sessions.ours, costUsd: 0.25 } },
    });
    const first = await delayExternalRead();
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    first(other);
    await vi.advanceTimersByTimeAsync(0);
    expect(ledger.getUsageLedger().sessions.ours?.costUsd).toBe(0.5);

    // Both windows resolved the same activity tie in favour of their own row.
    const second = await delayExternalRead();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(native.writes).toHaveLength(2);
    native.disk = other;
    second(other);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(native.writes).toHaveLength(2);
  });

  it("protects a new local change added to a pending merge", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });
    const first = await delayExternalRead();
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    first(JSON.stringify(otherWindowLedger()));
    await vi.advanceTimersByTimeAsync(0);

    const earlier = JSON.stringify(ledger.getUsageLedger());
    const second = await delayExternalRead();
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 5 });
    await vi.advanceTimersByTimeAsync(1_000);
    native.disk = earlier;
    second(earlier);
    await vi.advanceTimersByTimeAsync(1_000);
    const saved = JSON.parse(native.disk ?? "{}") as UsageLedger;
    expect(saved.sessions.ours?.totalTokens).toBe(15);
    expect(saved.sessions.theirs?.totalTokens).toBe(99);
  });

  it("keeps both sessions when a stale read outlives the merge write", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });
    const older = JSON.stringify(otherWindowLedger());
    const first = await delayExternalRead();
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    first(older);
    await vi.advanceTimersByTimeAsync(0);

    const second = await delayExternalRead();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(native.writes).toHaveLength(2);
    native.disk = older;
    second(older);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ledger.getUsageLedger().sessions.ours?.totalTokens).toBe(10);
    const saved = JSON.parse(native.disk ?? "{}") as UsageLedger;
    expect(saved.sessions.ours?.totalTokens).toBe(10);
    expect(saved.sessions.theirs?.totalTokens).toBe(99);
  });

  it("merges a local save that overtakes a pending external read", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", {
      mode: "add",
      totalTokens: 10,
      costUsd: 0.5,
    });
    const finish = await delayExternalRead();
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    await announceWrite();
    finish(JSON.stringify(otherWindowLedger()));
    await vi.advanceTimersByTimeAsync(0);
    expect(ledger.getUsageLedger().sessions.ours?.costUsd).toBe(0.5);
    expect(ledger.getUsageLedger().sessions.theirs?.totalTokens).toBe(99);
    expect(native.writes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    const saved = JSON.parse(native.disk ?? "{}") as UsageLedger;
    expect(saved.sessions.ours?.costUsd).toBe(0.5);
    expect(saved.sessions.theirs?.totalTokens).toBe(99);
  });

  it("keeps an external update while our own native save is in flight", async () => {
    const ledger = await hydratedLedger();
    const { writeFlockDocument } = await import("@/shared/api/flockStore");
    let complete!: () => void;
    vi.mocked(writeFlockDocument).mockImplementationOnce(
      (_path, contents, writerId) =>
        new Promise<string>((resolve) => {
          complete = () => {
            native.disk = contents;
            native.writerId = writerId ?? null;
            resolve(contents);
          };
        }),
    );
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    native.disk = JSON.stringify(otherWindowLedger());
    await announceWrite("other-window");
    complete();
    await announceWrite();
    await vi.advanceTimersByTimeAsync(1_000);
    const saved = JSON.parse(native.disk ?? "{}") as UsageLedger;
    expect(saved.sessions.ours?.totalTokens).toBe(10);
    expect(saved.sessions.theirs?.totalTokens).toBe(99);
  });

  it("merges another window's write into a pending change and writes it on the debounce", async () => {
    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("ours", { mode: "add", totalTokens: 10 });

    native.disk = JSON.stringify(otherWindowLedger());
    await announceWrite("other-window");

    const merged = ledger.getUsageLedger();
    expect(merged.sessions.theirs?.totalTokens).toBe(99);
    expect(merged.sessions.ours?.totalTokens).toBe(10);
    expect(native.writes).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(native.writes).toHaveLength(1);
    const stored = JSON.parse(native.writes[0] ?? "{}") as UsageLedger;
    expect(stored.sessions.theirs?.totalTokens).toBe(99);
    expect(stored.sessions.ours?.totalTokens).toBe(10);

    // And that write's own notice does not start another round.
    await announceWrite();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(native.writes).toHaveLength(1);
  });

  it("adopts imports/usage-archive-v2.json idempotently, preserves multi-year daily history, and excludes subagents from chatsStarted", async () => {
    const oldTs = Date.parse("2024-06-15T12:00:00Z");
    const archive: UsageLedger = {
      version: 1,
      firstEventAt: oldTs,
      lastUpdatedAt: oldTs,
      sessions: {
        histChat: {
          providerId: "codex-acp",
          modelId: "gpt-5.6-sol",
          modelName: "gpt-5.6-sol",
          createdAt: oldTs,
          lastActivityAt: oldTs,
          messageCount: 12,
          started: true,
          inputTokens: 1_000_000,
          outputTokens: 50_000,
          cacheTokens: 9_000_000,
          totalTokens: 10_050_000,
          costUsd: null,
          costCurrency: null,
          turns: 8,
          workedMs: 0,
        },
        histSubagent: {
          origin: "subagent",
          providerId: "codex-acp",
          modelId: "codex-auto-review",
          modelName: "codex-auto-review",
          createdAt: oldTs,
          lastActivityAt: oldTs,
          messageCount: 2,
          started: true,
          inputTokens: 200_000,
          outputTokens: 10_000,
          cacheTokens: 800_000,
          totalTokens: 1_010_000,
          costUsd: null,
          costCurrency: null,
          turns: 1,
          workedMs: 0,
        },
      },
      daily: {
        "2024-06-15": {
          totalTokens: 11_060_000,
          inputTokens: 1_200_000,
          outputTokens: 60_000,
          cacheTokens: 9_800_000,
          byProvider: { "codex-acp": 11_060_000 },
        },
      },
    };
    native.archive = JSON.stringify(archive);

    const ledger = await hydratedLedger();
    await vi.advanceTimersByTimeAsync(1_500);

    const afterFirst = ledger.getUsageLedger();
    expect(afterFirst.sessions.histChat?.totalTokens).toBe(10_050_000);
    expect(afterFirst.daily["2024-06-15"]?.totalTokens).toBe(11_060_000);

    const summary = ledger.buildUsageSummary();
    expect(summary.agentsSpawned).toBe(2);
    expect(summary.chatsStarted).toBe(1);
    expect(native.writes).toHaveLength(1);

    // Re-adopting the same archive writes nothing and never double-counts.
    ledger.adoptUsageArchive(archive);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(native.writes).toHaveLength(1);
    expect(ledger.getUsageLedger().sessions.histChat?.totalTokens).toBe(
      10_050_000,
    );
  });

  it("debounces large ledgers at 10s while keeping unobserved mutations copy-free and observed snapshots immutable", async () => {
    const now = Date.now();
    const sessions: UsageLedger["sessions"] = {};
    for (let i = 0; i < 2_100; i += 1) {
      sessions[`s-${i}`] = {
        providerId: "codex-acp",
        modelId: null,
        modelName: null,
        createdAt: now - 1_000,
        lastActivityAt: now,
        messageCount: 1,
        started: true,
        inputTokens: 10,
        outputTokens: 5,
        cacheTokens: 0,
        totalTokens: 15,
        costUsd: null,
        costCurrency: null,
        turns: 1,
        workedMs: 0,
      };
    }
    native.disk = JSON.stringify({
      version: 1,
      firstEventAt: now - 1_000,
      lastUpdatedAt: now,
      sessions,
      daily: {},
    } satisfies UsageLedger);

    const ledger = await hydratedLedger();
    ledger.recordSessionTokens("s-0", { mode: "add", totalTokens: 5 });
    ledger.recordSessionTokens("s-1", { mode: "add", totalTokens: 10 });

    await vi.advanceTimersByTimeAsync(1_000);
    expect(native.writes).toHaveLength(0);

    const observed = ledger.getUsageLedger();
    const observedS0 = observed.sessions["s-0"];
    ledger.recordSessionTokens("s-0", { mode: "add", totalTokens: 5 });
    expect(observed.sessions["s-0"]).toBe(observedS0);
    expect(observed.sessions["s-0"]?.totalTokens).toBe(20);
    expect(ledger.getUsageLedger().sessions["s-0"]?.totalTokens).toBe(25);

    await vi.advanceTimersByTimeAsync(9_000);
    expect(native.writes).toHaveLength(1);
    const saved = JSON.parse(native.writes[0] ?? "{}") as UsageLedger;
    expect(saved.sessions["s-0"]?.totalTokens).toBe(25);
    expect(saved.sessions["s-1"]?.totalTokens).toBe(25);
    expect(native.patches).toHaveLength(1);
    expect(Object.keys(JSON.parse(native.patches[0]).sessions)).toEqual([
      "s-0",
      "s-1",
    ]);

    ledger.recordSessionTokens("s-1", { mode: "add", totalTokens: 2 });
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.patches).toHaveLength(2);
    expect(Object.keys(JSON.parse(native.patches[1]).sessions)).toEqual([
      "s-1",
    ]);
    expect(JSON.parse(native.writes[1]).sessions).toEqual(
      ledger.getUsageLedger().sessions,
    );

    // A missing base cannot turn a patch into an incomplete document.
    native.disk = null;
    ledger.recordSessionTokens("s-2", { mode: "add", totalTokens: 4 });
    ledger.flushUsageLedger();
    await vi.advanceTimersByTimeAsync(0);
    expect(native.patches).toHaveLength(3);
    expect(JSON.parse(native.writes[2]).sessions).toEqual(
      ledger.getUsageLedger().sessions,
    );
  });
});
