import { create } from "zustand";
import { flockDocument } from "@/shared/lib/flockDocument";
import { useProviderAccountsStore } from "@/features/providers/stores/providerAccountsStore";
import { accountUsageFor } from "../lib/accountUsage";
import {
  appendReading,
  parseHistory,
  seriesKey,
  type History,
} from "../lib/limitHistory";
import { getUsageSections } from "../lib/rateLimitWindows";

export const useLimitHistory = create<{
  history: History;
  failed: boolean;
  range: "day" | "week";
}>(() => ({ history: {}, failed: false, range: "day" }));
const storage = flockDocument<History>({
  path: "state/limit-history.json",
  legacyStorageKey: "flock:limit-history",
  parse: parseHistory,
  serialize: (value) => value,
  onWriteError: () => useLimitHistory.setState({ failed: true }),
});

let loading: Promise<void> | undefined;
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
