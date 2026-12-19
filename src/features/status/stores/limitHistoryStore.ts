import { create } from "zustand";
import { flockDocument } from "@/shared/lib/flockDocument";
import { isDesktopRuntime } from "@/shared/api/flockStore";
import { getLocalLimitReadings } from "@/features/providers/api/providerAccounts";
import { useProviderAccountsStore } from "@/features/providers/stores/providerAccountsStore";
import { accountUsageFor } from "../lib/accountUsage";
import {
  appendReading,
  mergeReadings,
  parseHistory,
  seriesKey,
  type History,
} from "../lib/limitHistory";
import { getUsageSections } from "../lib/rateLimitWindows";

export const useLimitHistory = create<{
  history: History;
  failed: boolean;
  range: "day" | "week" | null;
  recovery: Record<string, "loading" | "done" | "failed">;
}>(() => ({ history: {}, failed: false, range: null, recovery: {} }));
const storage = flockDocument<History>({
  path: "state/limit-history.json",
  legacyStorageKey: "flock:limit-history",
  parse: parseHistory,
  serialize: (value) => value,
  onWriteError: () => useLimitHistory.setState({ failed: true }),
});

let loading: Promise<void> | undefined;

// First chart open only. Let the live monitor keep sampling while native
// history is read, and merge against the latest state after the await.
export async function restoreLimitHistory(accountId: string) {
  if (!isDesktopRuntime()) return;
  await loading;
  const account = useProviderAccountsStore
    .getState()
    .accounts.find((a) => a.id === accountId);
  if (
    !account?.enabled ||
    account.authMethod !== "oauth" ||
    !["codex-acp", "claude-acp"].includes(account.providerId)
  )
    return;
  const state = useLimitHistory.getState();
  const sections = ["weekly", "session", "fableWeekly"] as const;
  const series = (key: (typeof sections)[number]) =>
    seriesKey(account.providerId, accountId, { key });
  if (
    state.failed ||
    state.recovery[accountId] === "loading" ||
    state.recovery[accountId] === "done" ||
    sections.some((key) => state.history[series(key)]?.[0]?.restored)
  )
    return;
  useLimitHistory.setState({
    recovery: { ...state.recovery, [accountId]: "loading" },
  });
  try {
    const rows = await getLocalLimitReadings(accountId);
    const latest = useLimitHistory.getState();
    if (
      latest.failed ||
      !useProviderAccountsStore
        .getState()
        .accounts.some(
          (a) =>
            a.id === accountId &&
            a.enabled &&
            a.authMethod === account.authMethod &&
            a.providerId === account.providerId,
        )
    ) {
      const recovery = { ...latest.recovery };
      delete recovery[accountId];
      useLimitHistory.setState({ recovery });
      return;
    }
    const history = { ...latest.history };
    for (const section of sections) {
      const key = series(section);
      const periods = mergeReadings(
        history[key] ?? [],
        rows.filter(
          (r) =>
            (r.fable
              ? "fableWeekly"
              : r.minutes === 300
                ? "session"
                : "weekly") === section,
        ),
      );
      if (!periods.length) continue;
      periods[0] = { ...periods[0], restored: true };
      history[key] = periods;
    }
    storage.write(history);
    useLimitHistory.setState({
      history,
      recovery: { ...latest.recovery, [accountId]: "done" },
    });
  } catch (error) {
    console.error("Could not restore local quota history", error);
    useLimitHistory.setState((s) => ({
      recovery: { ...s.recovery, [accountId]: "failed" },
    }));
  }
}

function sampleAccounts() {
  const { accounts, statuses } = useProviderAccountsStore.getState();
  const { history } = useLimitHistory.getState();
  let next = history;
  for (const account of accounts) {
    const status = statuses[account.id];
    const provider = accountUsageFor(account, status);
    if (
      !status ||
      provider.status !== "ok" ||
      status.refused ||
      status.usageRetryAt ||
      !status.lastUpdatedAt
    )
      continue;
    for (const section of getUsageSections(provider)) {
      const key = seriesKey(account.providerId, account.id, section);
      const prior = history[key] ?? [];
      const updated = appendReading(prior, section, status.lastUpdatedAt);
      if (updated === prior) continue;
      if (next === history) next = { ...history };
      next[key] = updated;
    }
  }
  if (next !== history) {
    useLimitHistory.setState({ history: next });
    storage.write(next);
  }
}

// Subscribe to the existing monitor. Opening the chart never polls a provider.
export function recordLimitHistory() {
  loading ??= storage
    .read()
    .then((history) => {
      useLimitHistory.setState({ history: history ?? {} });
    })
    .catch((error: unknown) => {
      console.error("Could not load quota history", error);
      useLimitHistory.setState({ failed: true });
    });
  const capture = () => {
    if (!useLimitHistory.getState().failed) sampleAccounts();
  };
  void loading.then(capture);
}
