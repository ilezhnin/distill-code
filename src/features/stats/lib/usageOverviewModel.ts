import { formatLocalDay } from "./usageFormatters";
import { effectiveCostCurrency } from "./usageLedger";
import {
  estimateUsageTokenCostUsd,
  resolveUsageModel,
} from "./usagePricing";
import { providerDisplayName } from "./usageProvider";
import type {
  UsageIntensity,
  UsageLedger,
  UsageModelOverview,
  UsageModelSlice,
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

interface MutableModelTally {
  key: string;
  label: string;
  named: boolean;
  sessions: number;
  turns: number;
  totalTokens: number;
  newInputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  estimatedCostUsd: number | null;
  hasKnownCost: boolean;
  hasMissingCost: boolean;
  costCurrencies: Set<string>;
}

interface SliceLike {
  modelId: string | null;
  modelName: string | null;
  inputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  cacheWriteTokens?: number;
  totalTokens: number;
  costUsd: number | null;
  costCurrency: string | null;
  turns: number;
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

function finalizeCost(tally: {
  estimatedCostUsd: number | null;
  hasKnownCost: boolean;
  hasMissingCost: boolean;
  costCurrencies: Set<string>;
}): {
  estimatedCostUsd: number | null;
  costCurrency: string | null;
  hasMissingCost: boolean;
} {
  const currencies = [...tally.costCurrencies];
  const singleCurrency = currencies.length === 1 ? currencies[0] : null;
  const costIsComparable = currencies.length <= 1;
  const hasMissingCost = tally.hasMissingCost || !costIsComparable;
  const zeroMaskingUnpriced =
    tally.hasKnownCost && tally.estimatedCostUsd === 0 && hasMissingCost;
  return {
    estimatedCostUsd:
      tally.hasKnownCost && costIsComparable && !zeroMaskingUnpriced
        ? tally.estimatedCostUsd
        : null,
    costCurrency: singleCurrency,
    hasMissingCost,
  };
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
      models: Map<string, MutableModelTally>;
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
      models: new Map<string, MutableModelTally>(),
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
      if (record.hasMissingCost) provider.hasMissingCost = true;
    } else if (record.totalTokens > 0) {
      provider.hasMissingCost = true;
    }
  }

  const accumulateSlice = (
    providerId: string,
    provider: ReturnType<typeof ensureProvider>,
    slice: SliceLike,
    at: number,
    seenModelKeysInSession: Set<string>,
  ) => {
    const resolved = resolveUsageModel({
      providerId,
      modelId: slice.modelId,
      modelName: slice.modelName,
      at,
    });

    const currency = effectiveCostCurrency(slice.costCurrency);
    const hasExplicitCost =
      slice.costUsd != null &&
      (slice.costUsd > 0 || currency !== "USD" || slice.totalTokens === 0);
    let sliceCostUsd: number | null = null;
    let sliceCostCurrency: string = currency;
    if (hasExplicitCost) {
      sliceCostUsd = slice.costUsd;
    } else if (slice.totalTokens > 0) {
      const estimated = estimateUsageTokenCostUsd(resolved?.rates ?? null, {
        inputTokens: slice.inputTokens,
        outputTokens: slice.outputTokens,
        cacheTokens: slice.cacheTokens,
        cacheWriteTokens: slice.cacheWriteTokens,
      });
      if (estimated != null) {
        sliceCostUsd = estimated;
        sliceCostCurrency = "USD";
      } else if (slice.costUsd != null) {
        sliceCostUsd = slice.costUsd;
      }
    }

    provider.totalTokens += slice.totalTokens;
    provider.newInputTokens += slice.inputTokens;
    provider.outputTokens += slice.outputTokens;
    provider.cacheTokens += slice.cacheTokens;
    provider.turns += slice.turns;

    if (sliceCostUsd != null) {
      provider.estimatedCostUsd =
        (provider.estimatedCostUsd ?? 0) + sliceCostUsd;
      provider.hasKnownCost = true;
      provider.costCurrencies.add(sliceCostCurrency);
    } else if (slice.totalTokens > 0) {
      provider.hasMissingCost = true;
    }

    if (!resolved) return;
    let modelEntry = provider.models.get(resolved.key);
    if (!modelEntry) {
      modelEntry = {
        key: resolved.key,
        label: resolved.label,
        named: resolved.named,
        sessions: 0,
        turns: 0,
        totalTokens: 0,
        newInputTokens: 0,
        outputTokens: 0,
        cacheTokens: 0,
        estimatedCostUsd: null,
        hasKnownCost: false,
        hasMissingCost: false,
        costCurrencies: new Set<string>(),
      };
      provider.models.set(resolved.key, modelEntry);
    } else if (!modelEntry.named && resolved.named) {
      modelEntry.label = resolved.label;
      modelEntry.named = true;
    }

    if (!seenModelKeysInSession.has(resolved.key)) {
      seenModelKeysInSession.add(resolved.key);
      modelEntry.sessions += 1;
    }
    modelEntry.turns += slice.turns;
    modelEntry.totalTokens += slice.totalTokens;
    modelEntry.newInputTokens += slice.inputTokens;
    modelEntry.outputTokens += slice.outputTokens;
    modelEntry.cacheTokens += slice.cacheTokens;
    if (sliceCostUsd != null) {
      modelEntry.estimatedCostUsd =
        (modelEntry.estimatedCostUsd ?? 0) + sliceCostUsd;
      modelEntry.hasKnownCost = true;
      modelEntry.costCurrencies.add(sliceCostCurrency);
    } else if (slice.totalTokens > 0) {
      modelEntry.hasMissingCost = true;
    }
  };

  const accumulateModelMapOrSingle = (
    providerId: string,
    provider: ReturnType<typeof ensureProvider>,
    byModel: Record<string, UsageModelSlice> | undefined,
    fallbackSlice: SliceLike,
    at: number,
  ) => {
    const seenModelKeys = new Set<string>();
    const modelSlices = byModel ? Object.values(byModel) : [];
    if (modelSlices.length > 0) {
      for (const modelSlice of modelSlices) {
        accumulateSlice(providerId, provider, modelSlice, at, seenModelKeys);
      }
      return;
    }
    accumulateSlice(providerId, provider, fallbackSlice, at, seenModelKeys);
  };

  for (const session of sessions) {
    const at = session.lastActivityAt || session.createdAt;
    if (session.byProvider) {
      for (const [sliceProviderId, slice] of Object.entries(
        session.byProvider,
      )) {
        if (providerFilter && sliceProviderId !== providerFilter) continue;
        const provider = ensureProvider(sliceProviderId);
        provider.sessions += 1;
        if (sliceProviderId === session.providerId) {
          provider.events += session.messageCount;
        }
        accumulateModelMapOrSingle(
          sliceProviderId,
          provider,
          slice.byModel,
          slice,
          at,
        );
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
    provider.events += session.messageCount;
    accumulateModelMapOrSingle(
      session.providerId,
      provider,
      session.byModel,
      session,
      at,
    );
    if (session.lastActivityAt > 0) {
      provider.activeDays.add(formatLocalDay(new Date(session.lastActivityAt)));
    }
  }

  const providers: UsageProviderOverview[] = [...byProvider.entries()]
    .map(([id, provider]) => {
      const models: UsageModelOverview[] = [...provider.models.values()]
        .filter((model) => provider.totalTokens === 0 || model.totalTokens > 0)
        .map((model) => {
          const modelCost = finalizeCost(model);
          return {
            key: model.key,
            label: model.label,
            sessions: model.sessions,
            turns: model.turns,
            totalTokens: model.totalTokens,
            newInputTokens: model.newInputTokens,
            outputTokens: model.outputTokens,
            cacheTokens: model.cacheTokens,
            estimatedCostUsd: modelCost.estimatedCostUsd,
            costCurrency: modelCost.costCurrency,
          };
        })
        .sort((left, right) => {
          if (right.totalTokens !== left.totalTokens) {
            return right.totalTokens - left.totalTokens;
          }
          if (right.turns !== left.turns) {
            return right.turns - left.turns;
          }
          if (right.sessions !== left.sessions) {
            return right.sessions - left.sessions;
          }
          return left.label.localeCompare(right.label);
        });

      const topModel = models[0]?.label ?? null;
      const activityLabel = provider.turns > 0 ? "turns" : "events";
      const activityCount =
        activityLabel === "turns" ? provider.turns : provider.events;
      const hasData = provider.totalTokens > 0 || provider.sessions > 0;
      const providerCost = finalizeCost(provider);
      provider.hasMissingCost = providerCost.hasMissingCost;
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
        estimatedCostUsd: providerCost.estimatedCostUsd,
        costCurrency: providerCost.costCurrency,
        topModel,
        models,
        activeDays: provider.activeDays.size + provider.archivedActiveDays,
      } satisfies UsageProviderOverview;
    })
    .sort((left, right) => {
      if (right.totalTokens !== left.totalTokens) {
        return right.totalTokens - left.totalTokens;
      }
      if (right.sessions !== left.sessions) {
        return right.sessions - left.sessions;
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
  const costCurrencies = new Set(
    providers
      .filter((provider) => provider.estimatedCostUsd !== null)
      .map((provider) => effectiveCostCurrency(provider.costCurrency)),
  );
  const totalCostCurrency =
    costCurrencies.size === 1 ? [...costCurrencies][0] : null;
  const costsAreComparable = costCurrencies.size <= 1;
  const hasPartialCost =
    providers.some(
      (provider) =>
        provider.totalTokens > 0 && provider.estimatedCostUsd === null,
    ) ||
    !costsAreComparable ||
    [...byProvider.values()].some((provider) => provider.hasMissingCost);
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
