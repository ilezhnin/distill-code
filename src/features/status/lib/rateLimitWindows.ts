import type { AgentProviderReadiness } from "@/features/providers/hooks/useAgentProviderStatus";
import type {
  ProviderRateLimits,
  RateLimitWindow,
  UsageSection,
} from "./rateLimitTypes";

export function clampUsedPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function hasUsageData(provider: ProviderRateLimits): boolean {
  return Boolean(
    provider.session ||
      provider.weekly ||
      provider.fableWeekly ||
      provider.monthly ||
      provider.modelWindows?.length,
  );
}

export function isProviderVisible(provider: ProviderRateLimits): boolean {
  if (provider.status === "unavailable" && !provider.configured) {
    return false;
  }
  if (
    provider.status === "fetching" &&
    !hasUsageData(provider) &&
    !provider.configured
  ) {
    return false;
  }
  return (
    provider.configured || hasUsageData(provider) || provider.status === "error"
  );
}

/**
 * Status-bar listing. Usage-only visibility hides a connected harness whose
 * quota fetch has not landed yet (idle) or whose auth files usage cannot
 * read (unavailable), so readiness keeps that row instead of the empty
 * "Connect your accounts" CTA. A past sign-in never overrides a sign-out.
 */
export function isListedUsageProvider(
  provider: ProviderRateLimits,
  readiness: AgentProviderReadiness | undefined,
  signedInBefore: boolean,
  reportsUsage = true,
): boolean {
  // A usage bar lists usage: a provider whose adapter reports none (its
  // CLI keeps the sign-in and the limits) has no row here, whatever the
  // host's status read for it returned.
  if (!reportsUsage || readiness === "not_ready") return false;
  // A CLI account is listed even when it has never signed in. In the
  // absence of a readiness or usage result it cannot establish a connection.
  if (
    !readiness &&
    provider.status === "unavailable" &&
    !hasUsageData(provider)
  )
    return false;
  // A ready harness with nothing signed in has no usage to show: the bar
  // lists a provider only once an account exists or was connected before.
  if (readiness === "ready") {
    return (
      provider.accountId != null || hasUsageData(provider) || signedInBefore
    );
  }
  return isProviderVisible(provider);
}

export function getUsageSections(provider: ProviderRateLimits): UsageSection[] {
  const sections: UsageSection[] = [];
  if (provider.session) {
    sections.push({
      key: "session",
      label: provider.session.windowMinutes === 300 ? "fiveHour" : "session",
      shortLabel: formatWindowLength(provider.session.windowMinutes),
      window: provider.session,
    });
  }
  if (provider.weekly) {
    sections.push({
      key: "weekly",
      label: "weekly",
      shortLabel: "wk",
      window: provider.weekly,
    });
  }
  if (provider.fableWeekly) {
    sections.push({
      key: "fableWeekly",
      label: "fable",
      shortLabel: "Fable",
      window: provider.fableWeekly,
    });
  }
  if (provider.monthly) {
    sections.push({
      key: "monthly",
      label: "monthly",
      shortLabel: formatWindowLength(provider.monthly.windowMinutes),
      window: provider.monthly,
    });
  }
  for (const { modelId, period, window } of provider.modelWindows ?? []) {
    sections.push({
      key: `model:${modelId}:${period}`,
      modelId,
      label:
        period === "session" && window.windowMinutes === 300
          ? "fiveHour"
          : period,
      shortLabel: `${modelId} ${formatWindowLength(window.windowMinutes)}`,
      window,
    });
  }
  return sections;
}

function isModelScopedSection(section: UsageSection): boolean {
  return (
    Boolean(section.modelId) || MODEL_SCOPED_WINDOW_KEYS.includes(section.key)
  );
}

/**
 * Sections shown in the bottom status bar and collapsed into a single headline
 * percentage. Account-wide quotas take precedence over model-scoped caps (such
 * as Anthropic's Fable weekly allowance) so an exhausted single-model cap does
 * not report the whole provider at 100%; providers that only report
 * model-scoped quotas keep the non-Fable windows of the family they report
 * first (Antigravity's Gemini, whose Claude models have a cap of their own).
 */
export function getStatusBarUsageSections(
  provider: ProviderRateLimits,
): UsageSection[] {
  const sections = getUsageSections(provider);
  const shared = sections.filter((section) => !isModelScopedSection(section));
  if (shared.length > 0) return shared;
  const scoped = sections.filter((section) => section.key !== "fableWeekly");
  return scoped.filter((section) => section.modelId === scoped[0]?.modelId);
}

export function getTightestUsageSection(
  provider: ProviderRateLimits,
): UsageSection | null {
  const sections = getStatusBarUsageSections(provider);
  if (sections.length === 0) return null;
  return sections.reduce((current, candidate) =>
    clampUsedPercent(candidate.window.usedPercent) >
    clampUsedPercent(current.window.usedPercent)
      ? candidate
      : current,
  );
}

export function providerMaxUsed(provider: ProviderRateLimits): number {
  const tightest = getTightestUsageSection(provider);
  return tightest ? clampUsedPercent(tightest.window.usedPercent) : 0;
}

export function formatWindowLength(windowMinutes: number): string {
  if (windowMinutes >= 40_000) return "mo";
  if (windowMinutes >= 1_000) return "wk";
  if (windowMinutes >= 60) return `${Math.round(windowMinutes / 60)}h`;
  return `${Math.max(1, Math.round(windowMinutes))}m`;
}

export function remainingDurationLabel(
  window: RateLimitWindow,
  now = Date.now(),
): string {
  if (typeof window.resetsAt === "number" && Number.isFinite(window.resetsAt)) {
    return formatDuration(window.resetsAt - now);
  }
  return formatWindowLength(window.windowMinutes);
}

export function formatDuration(deltaMs: number): string {
  if (!Number.isFinite(deltaMs) || deltaMs <= 30_000) return "now";
  const totalMinutes = Math.round(deltaMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes - days * 60 * 24) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

export function barColorClass(usedPercent: number): string {
  const used = clampUsedPercent(usedPercent);
  if (used < 60) return "bg-muted-foreground/40";
  if (used < 80) return "bg-warning";
  return "bg-destructive";
}

export function usageTextClass(usedPercent: number): string {
  const used = clampUsedPercent(usedPercent);
  if (used < 80) return "text-foreground";
  return "text-destructive";
}

/**
 * True when any of the platform's rate-limit windows is exhausted — the signal
 * the ranked-model resolver uses to fall through to the next preference. A
 * platform with no usage data is NOT at limit: unknown must never demote a
 * model silently.
 */
/**
 * Usage windows that meter ONE model rather than the whole account.
 *
 * Anthropic bills Fable against its own weekly allowance on top of the
 * account's shared windows. Collapsing every window into one "is this platform
 * at its limit" answer therefore locks Opus out the moment Fable's own window
 * runs dry — which is exactly the case the operator called out: "if Fable is
 * in cooldown and the next choice is Opus and the Anthropic account still
 * allows it, take Opus".
 */
export const MODEL_SCOPED_WINDOW_KEYS: readonly UsageSection["key"][] = [
  "fableWeekly",
];

/**
 * How full a window has to be before new work should go elsewhere.
 *
 * Below 100 on purpose: a run started at 97% of a weekly allowance is a run
 * that will be cut off mid-flight, and a wave step killed by a quota is worse
 * than the same step running on the next model down the ranking.
 */
export const NEAR_LIMIT_PERCENT = 90;

export type PlatformLimitState = "clear" | "near-limit" | "at-limit";

/**
 * How much room one candidate has on its platform.
 *
 * `scopedWindow` names the model-scoped window that meters this candidate (see
 * MODEL_SCOPED_WINDOW_KEYS); windows scoped to OTHER models are ignored, so a
 * model is never blocked by an allowance it does not spend.
 */
export function platformLimitState(
  providers: readonly ProviderRateLimits[],
  platform: string,
  options: {
    modelId?: string;
    scopedWindow?: UsageSection["key"];
    nearLimitPercent?: number;
  } = {},
): PlatformLimitState {
  const entry = providers.find((provider) => provider.provider === platform);
  if (!entry) return "clear";
  if (entry.accountLimited || entry.refused) return "at-limit";
  const nearLimit = options.nearLimitPercent ?? NEAR_LIMIT_PERCENT;
  const tightest = platformUsedPercent(providers, platform, options) ?? 0;
  // Spent plan usage the account's credits cover leaves it usable; ranking
  // still prefers a platform with plan usage left.
  if (tightest >= 100) return entry.onCredits ? "near-limit" : "at-limit";
  return tightest >= nearLimit ? "near-limit" : "clear";
}

/**
 * How full the fullest window that meters this candidate is, in percent, or
 * `undefined` when the platform reports no usage at all.
 *
 * The same windows {@link platformLimitState} judges — the account-wide ones
 * plus the one model-scoped window the candidate spends — so a skip the
 * ranking announces can say "at 98%" and mean the number that skipped it.
 */
export function platformUsedPercent(
  providers: readonly ProviderRateLimits[],
  platform: string,
  options: { modelId?: string; scopedWindow?: UsageSection["key"] } = {},
): number | undefined {
  const entry = providers.find((provider) => provider.provider === platform);
  if (!entry) return undefined;
  const modelId = options.modelId?.toLowerCase();
  const applicable = getUsageSections(entry).filter(
    (section) =>
      !isModelScopedSection(section) ||
      section.key === options.scopedWindow ||
      (section.modelId && modelId?.includes(section.modelId.toLowerCase())),
  );
  if (applicable.length === 0) return undefined;
  return applicable.reduce(
    (highest, section) =>
      Math.max(highest, clampUsedPercent(section.window.usedPercent)),
    0,
  );
}
