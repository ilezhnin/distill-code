import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Activity } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import {
  formatUsageCost,
  formatUsagePercent,
  formatUsageTokens,
} from "@/features/stats/lib/usageFormatters";
import { buildUsageOverview } from "@/features/stats/lib/usageOverviewModel";
import type { UsageLedger } from "@/features/stats/lib/usageTypes";
import { UsageHistory } from "./UsageHistory";
import { ProviderUsageRow, TokenMixBar } from "./usage-overview-sections";

export function UsageOverviewPane({
  ledger,
  enabledProviderIds,
  providerFilter,
}: {
  ledger: UsageLedger;
  enabledProviderIds: readonly string[];
  providerFilter: string | null;
}) {
  const { t } = useTranslation("settings");
  const unavailable = t("stats.costUnavailable");
  const overview = useMemo(
    () =>
      buildUsageOverview({
        ledger,
        enabledProviderIds,
        providerFilter,
      }),
    [enabledProviderIds, ledger, providerFilter],
  );
  const updatedLabel = overview.lastUpdatedAt
    ? t("stats.updatedAt", {
        date: new Date(overview.lastUpdatedAt).toLocaleString(),
      })
    : t("stats.notUpdated");

  return (
    <div className="space-y-4" data-testid="usage-overview-pane">
      {overview.hasAnyData && (
        <UsageHistory
          daily={overview.daily}
          records={ledger.daily}
          providerFilter={providerFilter}
        />
      )}
      {overview.dataProviderCount > 0 && (
        <section className="@container rounded-lg border border-border/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <h4 className="text-sm font-semibold">
              {t("stats.usageOverview")}
            </h4>
            <p className="text-xs text-muted-foreground">
              {updatedLabel}
              {overview.hasPartialCost ? t("stats.partialCost") : ""}
            </p>
          </div>
          <dl className="my-4 grid grid-cols-2 gap-3 @xl:grid-cols-4">
            {[
              [t("stats.totalTokens"), formatUsageTokens(overview.totalTokens)],
              [
                t("stats.estCost"),
                formatUsageCost(
                  overview.estimatedCostUsd,
                  unavailable,
                  overview.costCurrency,
                ),
              ],
              [t("stats.activeDays"), overview.activeDays.toLocaleString()],
              [
                t("stats.cacheShare"),
                formatUsagePercent(overview.cacheShare, unavailable),
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="mt-1 break-words text-lg font-semibold tabular-nums">
                  {value}
                </dd>
              </div>
            ))}
          </dl>
          <TokenMixBar overview={overview} />
        </section>
      )}
      {(!overview.hasAnyData || overview.dataProviderCount > 0) && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-foreground">
                {t("stats.providers")}
              </h4>
              <p className="text-xs text-muted-foreground">
                {t("stats.providersSummary", {
                  enabled: overview.enabledProviderCount,
                  withData: overview.dataProviderCount,
                })}
              </p>
            </div>
            <Badge variant="outline" className="gap-1">
              <Activity className="size-3" />
              {t("stats.sessionsBadge", {
                count: overview.sessions.toLocaleString(),
              })}
            </Badge>
          </div>
          {!overview.hasAnyData || overview.providers.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/60 bg-card/30 px-4 py-5 text-sm text-muted-foreground">
              {t("stats.noUsageYet")}
            </div>
          ) : (
            <div className="grid gap-3">
              {overview.providers.map((provider) => (
                <ProviderUsageRow
                  key={provider.id}
                  provider={provider}
                  totalTokens={overview.totalTokens}
                  defaultExpanded={providerFilter !== null}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
