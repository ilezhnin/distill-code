import { beforeEach, expect, it, vi } from "vitest";
import type {
  LocalLimitReading,
  ProviderAccount,
  ProviderAccountStatus,
} from "@/features/providers/api/providerAccounts";
import { useProviderAccountsStore } from "@/features/providers/stores/providerAccountsStore";
import { parseHistory, seriesKey } from "../lib/limitHistory";
import {
  recordLimitHistory,
  restoreLimitHistory,
  useLimitHistory,
} from "./limitHistoryStore";

const { scan, write } = vi.hoisted(() => ({
  scan: vi.fn<(id: string) => Promise<LocalLimitReading[]>>(),
  write: vi.fn(),
}));
vi.mock("@/shared/api/flockStore", () => ({ isDesktopRuntime: () => true }));
vi.mock("@/shared/lib/flockDocument", () => ({
  flockDocument: () => ({ read: async () => null, write }),
}));
vi.mock("@/features/providers/api/providerAccounts", () => ({
  getLocalLimitReadings: scan,
}));

const account: ProviderAccount = {
  id: "one",
  providerId: "claude-acp",
  label: "Work",
  authMethod: "oauth",
  enabled: true,
  autoSwitch: false,
  createdAt: 1,
  updatedAt: 1,
};
const other = { ...account, id: "two" };
const end = 1800000000000;
const at = end - 120 * 60000;
const reading = { at, end, minutes: 10080, used: 21, fable: false };
const weekly = seriesKey(account.providerId, account.id, { key: "weekly" });

beforeEach(() => {
  vi.resetAllMocks();
  useProviderAccountsStore.setState({ accounts: [account, other] });
  useLimitHistory.setState(useLimitHistory.getInitialState());
});

it("shares the scan, preserves intervening updates and restores each account and window independently", async () => {
  let finish!: (rows: LocalLimitReading[]) => void;
  scan
    .mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
    .mockResolvedValueOnce([{ ...reading, used: 80 }]);
  const pending = restoreLimitHistory(account.id);
  const repeated = restoreLimitHistory(account.id);
  await restoreLimitHistory(other.id);
  expect(scan.mock.calls).toEqual([[account.id], [other.id]]);
  expect(useLimitHistory.getState().recovery[account.id]).toBe("loading");
  const live = at + 3 * 60000;
  useLimitHistory.setState(({ history }) => ({
    history: {
      ...history,
      [weekly]: [{ end, minutes: 10080, samples: [[live, 22]] }],
    },
  }));
  finish([
    reading,
    { ...reading, at: live, used: 25 },
    { ...reading, minutes: 300, used: 12 },
    { ...reading, fable: true, used: 57 },
  ]);
  await Promise.all([pending, repeated]);
  const { history } = useLimitHistory.getState();
  expect(history[weekly][0].samples).toEqual([
    [at, 21],
    [live, 22],
  ]);
  for (const [id, key, used] of [
    [other.id, "weekly", 80],
    [account.id, "session", 12],
    [account.id, "fableWeekly", 57],
  ] as const) {
    const series = seriesKey(account.providerId, id, { key });
    expect(history[series][0].samples).toEqual([[at, used]]);
  }
  expect(write).toHaveBeenLastCalledWith(history);
  useLimitHistory.setState({ recovery: {}, history: parseHistory(history) });
  await restoreLimitHistory(account.id);
  expect(scan).toHaveBeenCalledTimes(2);
});

it("retries a failed scan on reopening, then remembers an empty result", async () => {
  const error = new Error("read failed");
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  scan.mockRejectedValueOnce(error).mockResolvedValueOnce([]);
  await restoreLimitHistory(account.id);
  expect(useLimitHistory.getState().recovery[account.id]).toBe("failed");
  expect(log).toHaveBeenCalledWith(expect.any(String), error);
  log.mockRestore();
  expect(write).not.toHaveBeenCalled();
  await restoreLimitHistory(account.id);
  await restoreLimitHistory(account.id);
  expect(scan).toHaveBeenCalledTimes(2);
  expect(useLimitHistory.getState().recovery[account.id]).toBe("done");
});

it("discards a disabled account's pending scan and allows a fresh one after re-enabling", async () => {
  scan.mockImplementationOnce(async () => {
    useProviderAccountsStore.setState({
      accounts: [{ ...account, enabled: false }],
    });
    return [reading];
  });
  await restoreLimitHistory(account.id);
  expect(write).not.toHaveBeenCalled();
  expect(useLimitHistory.getState().history).toEqual({});
  useProviderAccountsStore.setState({ accounts: [account] });
  scan.mockResolvedValueOnce([{ ...reading, used: 42 }]);
  await restoreLimitHistory(account.id);
  expect(scan).toHaveBeenCalledTimes(2);
  expect(useLimitHistory.getState().history[weekly][0].samples).toEqual([
    [at, 42],
  ]);
});

it("records a good reading a failed read has overtaken, never a refused turn's time", async () => {
  const status: ProviderAccountStatus = {
    accountId: account.id,
    providerId: account.providerId,
    state: "error",
    subscription: null,
    accountLabel: null,
    credits: null,
    resetTokens: null,
    stale: true,
    error: "Claude usage requests are paused by the provider.",
    usageRetryAt: at + 60000,
    lastUpdatedAt: at,
    lastAttemptAt: at + 20000,
    limits: [
      {
        id: "weekly",
        label: "Weekly",
        usedPercent: 21,
        remaining: 79,
        resetsAt: end,
        windowMinutes: 10080,
        modelId: null,
      },
    ],
  };
  const record = async (patch: Partial<ProviderAccountStatus>) => {
    useProviderAccountsStore.setState({
      statuses: { [account.id]: { ...status, ...patch } },
    });
    recordLimitHistory();
    await vi.dynamicImportSettled();
    return useLimitHistory.getState().history[weekly]?.[0].samples;
  };
  expect(await record({})).toEqual([[at, 21]]);
  const later = at + 60000;
  expect(await record({ state: "limited", lastUpdatedAt: later })).toEqual([
    [at, 21],
  ]);
  expect(await record({ refused: "No balance", lastUpdatedAt: later })).toEqual(
    [[at, 21]],
  );
});
