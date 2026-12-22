import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronUp } from "lucide-react";
import { getProviderIcon } from "@/shared/ui/icons/ProviderIcons";
import { Badge } from "@/shared/ui/badge";
import { DisclosureButton } from "@/shared/ui/disclosure-button";
import {
  formatUsageCost,
  formatUsageTokens,
} from "@/features/stats/lib/usageFormatters";
import type {
  UsageOverviewModel,
  UsageProviderOverview,
} from "@/features/stats/lib/usageTypes";

export function TokenMixBar({ overview }: { overview: UsageOverviewModel }) {
  const { t } = useTranslation("settings");
  const segments = [
    {
      key: "new-input",
      label: t("stats.newInput"),
      value: overview.newInputTokens,
      className: "bg-chart-2",
    },
    {
      key: "output",
      label: t("stats.output"),
      value: overview.outputTokens,
      className: "bg-chart-1",
    },
    {
      key: "cache",
      label: t("stats.cache"),
      value: overview.cacheTokens,
      className: "bg-chart-4",
    },
  ];
  const mixTotal = segments.reduce((sum, segment) => sum + segment.value, 0);

  return (
    <div>
      {mixTotal > 0 ? (
        <div
          role="img"
          className="flex h-2 overflow-hidden rounded-full bg-muted"
          aria-label={t("stats.tokenMixAria")}
        >
          {segments.map((segment) =>
            segment.value > 0 ? (
              <div
                key={segment.key}
                aria-hidden
                className={segment.className}
                style={{ width: `${(segment.value / mixTotal) * 100}%` }}
              />
            ) : null,
          )}
        </div>
      ) : (
        <div className="h-3 rounded-full border border-dashed border-border/60 bg-muted/40" />
      )}

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground">
        {segments.map((segment) => (
          <div key={segment.key} className="flex min-w-0 items-center gap-2">
            <span
              className={`size-2 shrink-0 rounded-full ${segment.className}`}
            />
            <span title={segment.value.toLocaleString()}>
              {segment.label}{" "}
              <span className="font-medium text-foreground">
                {formatUsageTokens(segment.value)}
              </span>{" "}
              ·{" "}
              {mixTotal
                ? Number(((100 * segment.value) / mixTotal).toFixed(1))
                : 0}
              %
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const COLLAPSED_MODEL_LIMIT = 5;

export function ProviderUsageRow({
  provider,
  totalTokens,
  defaultExpanded = false,
}: {
  provider: UsageProviderOverview;
  totalTokens: number;
  defaultExpanded?: boolean;
}) {
  const { t } = useTranslation("settings");
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const expanded = defaultExpanded || isExpanded;
  const share = totalTokens > 0 ? provider.totalTokens / totalTokens : 0;
  const status = provider.enabled
    ? t("stats.statusEnabled")
    : t("stats.statusOff");
  const sessionsLabel =
    provider.sessions === 1
      ? t("stats.sessionSingular")
      : t("stats.sessionsPlural");
  const activityLabel =
    provider.activityLabel === "turns"
      ? provider.activityCount === 1
        ? t("stats.turnSingular")
        : t("stats.turns")
      : provider.activityCount === 1
        ? t("stats.eventSingular")
        : t("stats.events");

  const visibleModels = expanded
    ? provider.models
    : provider.models.slice(0, COLLAPSED_MODEL_LIMIT);
  const hasMoreModels = provider.models.length > COLLAPSED_MODEL_LIMIT;
  const showModelBreakdown =
    provider.models.length > 0 &&
    (provider.totalTokens > 0 || provider.models.length > 1);

  return (
    <div className="@container rounded-lg border border-border/60 p-4 text-xs tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {getProviderIcon(provider.id, "size-4 shrink-0")}
            <h5 className="truncate text-sm font-semibold">{provider.label}</h5>
            <Badge variant={provider.enabled ? "secondary" : "outline"}>
              {status}
            </Badge>
          </div>
          <div className="mt-1 text-muted-foreground">
            {showModelBreakdown
              ? t("stats.modelCount", { count: provider.models.length })
              : (provider.topModel ?? t("stats.noModelYet"))}
            {" · "}
            {t("stats.sessionsActivity", {
              sessions: provider.sessions.toLocaleString(),
              sessionsLabel,
              activity: provider.activityCount.toLocaleString(),
              activityLabel,
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span title={provider.totalTokens.toLocaleString()}>
            {formatUsageTokens(provider.totalTokens)} {t("stats.tokens")}
          </span>
          {totalTokens > 0 && (
            <span className="text-info">{(share * 100).toFixed(1)}%</span>
          )}
          <span className="text-sm font-semibold">
            {formatUsageCost(
              provider.estimatedCostUsd,
              t("stats.costUnavailable"),
              provider.costCurrency,
            )}
          </span>
        </div>
      </div>
      {totalTokens > 0 && (
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-chart-2"
            style={{ width: `${share * 100}%` }}
          />
        </div>
      )}
      {showModelBreakdown ? (
        <div className="mt-3">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-2 text-right text-muted-foreground @2xl:grid-cols-[minmax(0,1fr)_repeat(6,auto)] @3xl:gap-x-5">
            <span className="text-left">{t("stats.history.model")}</span>
            <span className="hidden @2xl:block">{t("stats.turns")}</span>
            <span className="hidden @2xl:block">{t("stats.newInput")}</span>
            <span className="hidden @2xl:block">{t("stats.output")}</span>
            <span className="hidden @2xl:block">{t("stats.cache")}</span>
            <span>{t("stats.tokens")}</span>
            <span>{t("stats.estCost")}</span>
            {visibleModels.map((model) => (
              <div key={model.key} className="contents">
                <div className="min-w-0 text-left">
                  <div className="truncate text-foreground" title={model.label}>
                    {model.label}
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-chart-2/70"
                      style={{
                        width: `${provider.totalTokens ? (100 * model.totalTokens) / provider.totalTokens : 0}%`,
                      }}
                    />
                  </div>
                  <span
                    className={model.turns > 0 ? "block @2xl:hidden" : "block"}
                  >
                    {model.turns > 0
                      ? `${model.turns.toLocaleString()} ${t(model.turns === 1 ? "stats.turnSingular" : "stats.turns")}`
                      : `${model.sessions.toLocaleString()} ${t(model.sessions === 1 ? "stats.sessionSingular" : "stats.sessionsPlural")}`}
                  </span>
                </div>
                <span className="hidden @2xl:block">
                  {model.turns > 0 ? model.turns.toLocaleString() : "—"}
                </span>
                {(
                  ["newInputTokens", "outputTokens", "cacheTokens"] as const
                ).map((field) => (
                  <span
                    key={field}
                    title={model[field].toLocaleString()}
                    className="hidden @2xl:block"
                  >
                    {formatUsageTokens(model[field])}
                  </span>
                ))}
                <span
                  className="text-foreground"
                  title={model.totalTokens.toLocaleString()}
                >
                  {formatUsageTokens(model.totalTokens)}
                </span>
                <span className="text-foreground">
                  {formatUsageCost(
                    model.estimatedCostUsd,
                    t("stats.costUnavailable"),
                    model.costCurrency,
                  )}
                </span>
              </div>
            ))}
          </div>
          {!defaultExpanded && hasMoreModels ? (
            <div className="mt-2">
              <DisclosureButton
                type="button"
                surface="default"
                onClick={() => setIsExpanded((prev) => !prev)}
                rightIcon={isExpanded ? <ChevronUp /> : <ChevronDown />}
              >
                {isExpanded
                  ? t("stats.showFewerModels")
                  : t("stats.showAllModels", {
                      count: provider.models.length,
                    })}
              </DisclosureButton>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
