import { formatLocalDay } from "./usageFormatters";
import { effectiveCostCurrency } from "./usageLedger";
import { providerDisplayName, usageModelBucket } from "./usageProvider";
import type {
  UsageIntensity,
  UsageLedger,
  UsageOverviewDailyPoint,
  UsageOverviewModel,
  UsageProviderOverview,
  UsageSessionRecord,
} from "./usageTypes";

function isStartedSession(session: UsageSessionRecord): boolean {
  return (
    session.started ||
    session.messageCount > 0 ||
    session.totalTokens > 0 ||
    session.turns > 0 ||
    session.costUsd != null
  );
}

function sessionMatchesProviderFilter(
  session: UsageSessionRecord,
  providerFilter: string | null,
): boolean {
  if (!providerFilter) return true;
  if (session.byProvider) {
    return Object.hasOwn(session.byProvider, providerFilter);
  }
  return session.providerId === providerFilter;
}

const RECENT_DAY_COUNT = 42;

interface ModelTally {
  count: number;
  label: string;
  named: boolean;
}

function getIntensity(totalTokens: number, maxTokens: number): UsageIntensity {
  if (totalTokens <= 0 || maxTokens <= 0) {
    return 0;
  }
  const ratio = totalTokens / maxTokens;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

export function getRecentUsageDays(
  daily: UsageOverviewDailyPoint[],
  dayCount = RECENT_DAY_COUNT,
  anchorDate = new Date(),
): UsageOverviewDailyPoint[] {
  const byDay = new Map(daily.map((entry) => [entry.day, entry]));
  const count = Math.max(1, Math.floor(dayCount));
  const end = new Date(anchorDate);
  end.setHours(0, 0, 0, 0);

  const result: UsageOverviewDailyPoint[] = [];
  for (let offset = count - 1; offset >= 0; offset--) {
    const date = new Date(end);
    date.setDate(end.getDate() - offset);
    const day = formatLocalDay(date);
    result.push(
      byDay.get(day) ?? {
        day,
        totalTokens: 0,
        activity: 0,
        intensity: 0,
      },
    );
  }
  return result;
}

function dailyTotalForFilter(
  record: UsageLedger["daily"][string],
  providerFilter: string | null,
): number {
  if (!providerFilter) return record.totalTokens;
  return record.byProvider[providerFilter] ?? 0;
}

function buildDailyPoints(
  ledger: UsageLedger,
  sessions: UsageLedger["sessions"][string][],
  providerFilter: string | null,
): UsageOverviewDailyPoint[] {
  const byDay = new Map<string, { totalTokens: number; activity: number }>();
  const ensureDay = (day: string) => {
    const existing = byDay.get(day);
    if (existing) return existing;
    const created = { totalTokens: 0, activity: 0 };
    byDay.set(day, created);
    return created;
  };

  for (const [day, record] of Object.entries(ledger.daily)) {
    ensureDay(day).totalTokens += dailyTotalForFilter(record, providerFilter);
  }
  for (const session of sessions) {
    if (session.lastActivityAt <= 0 && session.createdAt <= 0) continue;
    const timestamp = session.lastActivityAt || session.createdAt;
    const day = formatLocalDay(new Date(timestamp));
    ensureDay(day).activity += Math.max(
      session.messageCount,
      session.started ? 1 : 0,
    );
  }

  let maxTokens = 0;
  let maxActivity = 0;
  for (const entry of byDay.values()) {
    maxTokens = Math.max(maxTokens, entry.totalTokens);
    maxActivity = Math.max(maxActivity, entry.activity);
  }
  const intensityBasis = maxTokens > 0 ? "tokens" : "activity";
  return [...byDay.entries()]
    .map(([day, entry]) => ({
      day,
      totalTokens: entry.totalTokens,
      activity: entry.activity,
      intensity: getIntensity(
        intensityBasis === "tokens" ? entry.totalTokens : entry.activity,
        intensityBasis === "tokens" ? maxTokens : maxActivity,
      ),
    }))
    .sort((left, right) => left.day.localeCompare(right.day));
}

export function buildUsageOverview({
  ledger,
  enabledProviderIds = [],
  providerFilter = null,
}: {
  ledger: UsageLedger;
  enabledProviderIds?: readonly string[];
  providerFilter?: string | null;
}): UsageOverviewModel {
  const enabled = new Set(enabledProviderIds);
  const sessions = Object.values(ledger.sessions).filter(
    (session) =>
      isStartedSession(session) &&
      sessionMatchesProviderFilter(session, providerFilter),
  );

  const byProvider = new Map<
    string,
    {
      sessions: number;
      activityCount: number;
      turns: number;
      events: number;
      totalTokens: number;
      newInputTokens: number;
      outputTokens: number;
      cacheTokens: number;
      estimatedCostUsd: number | null;
      hasKnownCost: boolean;
      hasMissingCost: boolean;
      modelCounts: Map<string, ModelTally>;
      activeDays: Set<string>;
      archivedActiveDays: number;
      costCurrencies: Set<string>;
    }
  >();

  const ensureProvider = (id: string) => {
    const existing = byProvider.get(id);
    if (existing) return existing;
    const created = {
      sessions: 0,
      activityCount: 0,
      turns: 0,
      events: 0,
      totalTokens: 0,
      newInputTokens: 0,
      outputTokens: 0,
      cacheTokens: 0,
      estimatedCostUsd: null as number | null,
      hasKnownCost: false,
      hasMissingCost: false,
      modelCounts: new Map<string, ModelTally>(),
      activeDays: new Set<string>(),
      archivedActiveDays: 0,
      costCurrencies: new Set<string>(),
    };
    byProvider.set(id, created);
    return created;
  };

  for (const id of enabled) {
    if (!providerFilter || id === providerFilter) {
      ensureProvider(id);
    }
  }

  let archivedSessions = 0;
  // Sessions that aged out of the ledger only survive as per-provider totals.
  for (const [providerId, record] of Object.entries(ledger.archived ?? {})) {
    if (providerFilter && providerId !== providerFilter) continue;
    const provider = ensureProvider(providerId);
    provider.sessions += record.sessions;
    archivedSessions += record.sessions;
    provider.totalTokens += record.totalTokens;
    provider.newInputTokens += record.inputTokens;
    provider.outputTokens += record.outputTokens;
    provider.cacheTokens += record.cacheTokens;
    provider.turns += record.turns;
    provider.events += record.messageCount;
    provider.archivedActiveDays += record.activeDays;
    if (record.costUsd != null) {
      provider.estimatedCostUsd =
        (provider.estimatedCostUsd ?? 0) + record.costUsd;
      provider.hasKnownCost = true;
      provider.costCurrencies.add(effectiveCostCurrency(record.costCurrency));
      // The fold kept one currency and dropped the rest, so this figure is real
      // but short. Marking it partial is the whole point of the flag: a "$"
      // total that silently omits the EUR sessions is worse than no total.
      if (record.hasMissingCost) provider.hasMissingCost = true;
    } else if (record.totalTokens > 0) {
      provider.hasMissingCost = true;
    }
  }

  const recordModel = (
    provider: ReturnType<typeof ensureProvider>,
    modelId: string | null,
    modelName: string | null,
  ) => {
    const bucket = usageModelBucket({ modelId, modelName });
    if (!bucket) return;
    const tally = provider.modelCounts.get(bucket.key);
    // A real model name beats a base id standing in for folded rows, which
    // is all a bucket of legacy rows can offer.
    const useBucketLabel = !tally || (!tally.named && bucket.named);
    provider.modelCounts.set(bucket.key, {
      count: (tally?.count ?? 0) + 1,
      label: useBucketLabel ? bucket.label : tally.label,
      named: useBucketLabel ? bucket.named : tally.named,
    });
  };

  for (const session of sessions) {
    if (session.byProvider) {
      for (const [sliceProviderId, slice] of Object.entries(
        session.byProvider,
      )) {
        if (providerFilter && sliceProviderId !== providerFilter) continue;
        const provider = ensureProvider(sliceProviderId);
        provider.sessions += 1;
        provider.totalTokens += slice.totalTokens;
        provider.newInputTokens += slice.inputTokens;
        provider.outputTokens += slice.outputTokens;
        provider.cacheTokens += slice.cacheTokens;
        provider.turns += slice.turns;
        if (sliceProviderId === session.providerId) {
          provider.events += session.messageCount;
        }
        if (slice.costUsd != null) {
          provider.estimatedCostUsd =
            (provider.estimatedCostUsd ?? 0) + slice.costUsd;
          provider.hasKnownCost = true;
          provider.costCurrencies.add(
            effectiveCostCurrency(slice.costCurrency),
          );
        } else if (slice.totalTokens > 0) {
          provider.hasMissingCost = true;
        }
        recordModel(provider, slice.modelId, slice.modelName);
        if (session.lastActivityAt > 0) {
          provider.activeDays.add(
            formatLocalDay(new Date(session.lastActivityAt)),
          );
        }
      }
      continue;
    }

    const provider = ensureProvider(session.providerId);
    provider.sessions += 1;
    provider.totalTokens += session.totalTokens;
    provider.newInputTokens += session.inputTokens;
    provider.outputTokens += session.outputTokens;
    provider.cacheTokens += session.cacheTokens;
    provider.turns += session.turns;
    provider.events += session.messageCount;
    if (session.costUsd != null) {
      provider.estimatedCostUsd =
        (provider.estimatedCostUsd ?? 0) + session.costUsd;
      provider.hasKnownCost = true;
      provider.costCurrencies.add(effectiveCostCurrency(session.costCurrency));
    } else if (session.totalTokens > 0) {
      provider.hasMissingCost = true;
    }
    recordModel(provider, session.modelId, session.modelName);
    if (session.lastActivityAt > 0) {
      provider.activeDays.add(formatLocalDay(new Date(session.lastActivityAt)));
    }
  }

  const providers: UsageProviderOverview[] = [...byProvider.entries()]
    .map(([id, provider]) => {
      const topModel =
        [...provider.modelCounts.values()].sort(
          (left, right) => right.count - left.count,
        )[0]?.label ?? null;
      const activityLabel = provider.turns > 0 ? "turns" : "events";
      const activityCount =
        activityLabel === "turns" ? provider.turns : provider.events;
      const hasData = provider.totalTokens > 0 || provider.sessions > 0;
      // Amounts in different currencies cannot be one figure: report no cost
      // (which already reads as partial) rather than a mixed-unit total.
      const currencies = [...provider.costCurrencies];
      const singleCurrency = currencies.length === 1 ? currencies[0] : null;
      const costIsComparable = currencies.length <= 1;
      if (!costIsComparable) provider.hasMissingCost = true;
      // A provider whose only priced rows are $0 while other token-bearing
      // rows have no price at all has unknown cost, not "$0.00".
      const zeroMaskingUnpriced =
        provider.hasKnownCost &&
        provider.estimatedCostUsd === 0 &&
        provider.hasMissingCost;
      return {
        id,
        label: providerDisplayName(id),
        enabled: enabled.has(id),
        hasData,
        sessions: provider.sessions,
        activityLabel,
        activityCount,
        totalTokens: provider.totalTokens,
        newInputTokens: provider.newInputTokens,
        outputTokens: provider.outputTokens,
        cacheTokens: provider.cacheTokens,
        estimatedCostUsd:
          provider.hasKnownCost && costIsComparable && !zeroMaskingUnpriced
            ? provider.estimatedCostUsd
            : null,
        costCurrency: singleCurrency,
        topModel,
        activeDays: provider.activeDays.size + provider.archivedActiveDays,
      } satisfies UsageProviderOverview;
    })
    .sort((left, right) => {
      if (right.totalTokens !== left.totalTokens) {
        return right.totalTokens - left.totalTokens;
      }
      return left.label.localeCompare(right.label);
    });

  const daily = buildDailyPoints(ledger, sessions, providerFilter);
  const bestDay =
    daily.reduce<UsageOverviewDailyPoint | null>((best, entry) => {
      if (!best) return entry;
      if (entry.totalTokens !== best.totalTokens) {
        return entry.totalTokens > best.totalTokens ? entry : best;
      }
      return entry.activity > best.activity ? entry : best;
    }, null) ?? null;

  const totalTokens = providers.reduce(
    (sum, provider) => sum + provider.totalTokens,
    0,
  );
  const newInputTokens = providers.reduce(
    (sum, provider) => sum + provider.newInputTokens,
    0,
  );
  const outputTokens = providers.reduce(
    (sum, provider) => sum + provider.outputTokens,
    0,
  );
  const cacheTokens = providers.reduce(
    (sum, provider) => sum + provider.cacheTokens,
    0,
  );
  const sessionCount = sessions.length + archivedSessions;
  const activityCount = providers.reduce(
    (sum, provider) => sum + provider.activityCount,
    0,
  );
  const hasKnownCost = providers.some(
    (provider) => provider.estimatedCostUsd !== null,
  );
  // Same rule across providers: only sum costs that share one currency.
  const costCurrencies = new Set(
    providers
      .filter((provider) => provider.estimatedCostUsd !== null)
      .map((provider) => effectiveCostCurrency(provider.costCurrency)),
  );
  const totalCostCurrency =
    costCurrencies.size === 1 ? [...costCurrencies][0] : null;
  const costsAreComparable = costCurrencies.size <= 1;
  // Partial when a provider with data has no cost at all, when some of its
  // sessions carry tokens without a cost (its sum then undercounts), or when
  // providers reported costs in currencies that cannot be added up.
  const hasPartialCost =
    providers.some(
      (provider) => provider.hasData && provider.estimatedCostUsd === null,
    ) ||
    !costsAreComparable ||
    [...byProvider.values()].some(
      (provider) => provider.hasKnownCost && provider.hasMissingCost,
    );
  const estimatedCostUsd =
    hasKnownCost && costsAreComparable
      ? providers.reduce(
          (sum, provider) => sum + (provider.estimatedCostUsd ?? 0),
          0,
        )
      : null;

  const hasDailyTokens = daily.some((entry) => entry.totalTokens > 0);
  const activeDays = new Set(
    daily
      .filter((entry) =>
        hasDailyTokens ? entry.totalTokens > 0 : entry.activity > 0,
      )
      .map((entry) => entry.day),
  ).size;

  return {
    providers,
    enabledProviderCount: providers.filter((provider) => provider.enabled)
      .length,
    dataProviderCount: providers.filter((provider) => provider.hasData).length,
    hasAnyEnabledProvider: providers.some((provider) => provider.enabled),
    hasAnyData: providers.some((provider) => provider.hasData),
    totalTokens,
    newInputTokens,
    outputTokens,
    cacheTokens,
    sessions: sessionCount,
    activityCount,
    activeDays,
    estimatedCostUsd,
    costCurrency: totalCostCurrency,
    hasPartialCost,
    cacheShare:
      newInputTokens + cacheTokens > 0
        ? cacheTokens / (newInputTokens + cacheTokens)
        : null,
    daily,
    bestDay:
      bestDay && (bestDay.totalTokens > 0 || bestDay.activity > 0)
        ? bestDay
        : null,
    lastUpdatedAt: ledger.lastUpdatedAt,
  };
}
