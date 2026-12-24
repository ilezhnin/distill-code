import { Fragment, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/shared/lib/cn";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/shared/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { TOOLTIP_DELAY } from "@/shared/ui/tooltip-delay";
import { benchmarkApi, benchmarkErrorMessage } from "../api/benchmarks";
import {
  benchmarkKeys,
  useCountedReport,
  useLeaderboard,
} from "../hooks/useBenchmarks";
import { rowKey } from "../lib/benchmarkBoards";
import { workClassLabel } from "../lib/benchmarkLabels";
import { reportModels } from "../lib/benchmarkModels";
import { personaPrior, rewardPoints } from "../lib/benchmarkSelector";
import type { SelectorHarnessReport } from "../types";
import {
  BenchmarkAlert,
  BenchmarkEmpty,
  SectionHeading,
  UpdatingNotice,
} from "./BenchmarkPrimitives";

const POLICIES = ["selector", "best_fixed", "persona", "oracle"] as const;

/**
 * The held-out harness of every class with a measured case: the selector's
 * mean reward against the best single model, the persona's ranking and the
 * per-case oracle, and the selector gain that decides whether the selector
 * may choose models anywhere.
 */
export function SelectorHarness() {
  const { t } = useTranslation(["benchmarks", "settings"]);
  const leaderboard = useLeaderboard([], true);
  // A case counts once every model compared has completed it, so a model
  // measured on a few tests would leave no case to compare on. Each model
  // brings a configuration per execution profile, and its results count
  // whatever account and runtime they were measured on. The comparison is
  // kept by what it asks, so the same models have to ask the same whatever
  // their ranks, accounts and runtimes.
  const configurations = useMemo(
    () =>
      reportModels(leaderboard.data)
        .filter((model) => model.row.fullyTestedAt != null)
        .flatMap((model) => model.configurations)
        .sort((a, b) => (rowKey(a) < rowKey(b) ? -1 : 1))
        .map(({ configuration }) => ({
          ...configuration,
          id: "",
          accountId: null,
          fastMode: configuration.fastMode ?? false,
          inventoryRevision: null,
        })),
    [leaderboard.data],
  );
  const classes = leaderboard.data?.cohort?.workClasses ?? [];
  const comparing = classes.length > 0 && configurations.length > 0;
  const queries = () =>
    classes.map((workClassId) => ({
      workClassId,
      candidates: configurations.map((configuration) => ({
        configuration,
        available: true,
        reason: null,
      })),
      prior: personaPrior(workClassId, configurations),
    }));
  const reports = useCountedReport(
    {
      queryKey: [...benchmarkKeys, "selector-harness", classes, configurations],
      queryFn: () => benchmarkApi.selectorHarness(queries()),
    },
    () => benchmarkApi.getStoredSelectorHarness(queries()),
    comparing,
  );
  const measured = (reports.data ?? []).filter((report) => report.cases > 0);
  const head = (label: string, hint: string) => (
    <TableHead className="text-right">
      <Tooltip delayDuration={TOOLTIP_DELAY.held}>
        <TooltipTrigger asChild>
          <span>{label}</span>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-72">
          {hint}
        </TooltipContent>
      </Tooltip>
    </TableHead>
  );
  const points = (report: SelectorHarnessReport, policy: string) => {
    const result = report.policies.find((entry) => entry.policy === policy);
    return result ? String(rewardPoints(result.meanReward)) : "-";
  };
  const error = reports.error ?? leaderboard.error;
  const loading = leaderboard.loading || (comparing && reports.loading);
  return (
    <section className="space-y-3">
      <div className="relative">
        <SectionHeading title={t("benchmarks:selector.title")} />
        {!loading && (leaderboard.updating || reports.updating) ? (
          <UpdatingNotice className="bottom-0" />
        ) : null}
      </div>
      {error ? (
        <BenchmarkAlert>{benchmarkErrorMessage(error)}</BenchmarkAlert>
      ) : null}
      {loading ? (
        <BenchmarkEmpty title={t("benchmarks:loading")} compact />
      ) : measured.length === 0 ? (
        error ? null : (
          <BenchmarkEmpty
            title={t("benchmarks:selector.empty")}
            description={t("benchmarks:selector.emptyHint")}
            compact
          />
        )
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("benchmarks:fields.workClass")}</TableHead>
              {head(
                t("benchmarks:selector.cases"),
                t("benchmarks:selector.casesHint"),
              )}
              {POLICIES.map((policy) => (
                <Fragment key={policy}>
                  {head(
                    t(`benchmarks:selector.policies.${policy}`),
                    t(`benchmarks:selector.hints.${policy}`),
                  )}
                </Fragment>
              ))}
              {head(
                t("benchmarks:selector.gain"),
                t("benchmarks:selector.gainHint"),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {measured.map((report) => {
              const gain =
                report.selectorGain == null
                  ? null
                  : rewardPoints(report.selectorGain);
              return (
                <TableRow key={report.workClassId}>
                  <TableCell>{workClassLabel(t, report.workClassId)}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {report.cases}
                  </TableCell>
                  {POLICIES.map((policy) => (
                    <TableCell key={policy} className="text-right tabular-nums">
                      {points(report, policy)}
                    </TableCell>
                  ))}
                  <TableCell
                    className={cn(
                      "text-right tabular-nums",
                      gain != null && gain > 0 && "text-success",
                      gain != null && gain < 0 && "text-destructive",
                    )}
                  >
                    {gain == null ? "-" : gain > 0 ? `+${gain}` : String(gain)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
