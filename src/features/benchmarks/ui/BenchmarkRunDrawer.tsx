import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import type { TaskGridFocusReturn } from "../hooks/useTaskGridWindow";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocaleFormatting } from "@/shared/i18n";
import { Alert, AlertDescription, AlertTitle } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { getProviderIcon } from "@/shared/ui/icons/ProviderIcons";
import { Progress } from "@/shared/ui/progress";
import { benchmarkApi, benchmarkErrorMessage } from "../api/benchmarks";
import {
  benchmarkKeys,
  useBenchmarkDefinitions,
  useBenchmarkRuns,
} from "../hooks/useBenchmarks";
import { attemptsAtWork } from "../lib/benchmarkActivity";
import { stalePin } from "../lib/benchmarkCatchUp";
import { configurationLabel } from "../lib/benchmarkDraft";
import { explicitEffort } from "../lib/benchmarkEffort";
import {
  attentionLabel,
  modelDisplayName,
  shortId,
} from "../lib/benchmarkLabels";
import { runWindowCloses } from "../lib/benchmarkPlan";
import { firstById } from "../lib/benchmarkLookup";
import type { Configuration } from "../types";
import {
  BenchmarkAlert,
  BenchmarkEmpty,
  StateBadge,
} from "./BenchmarkPrimitives";
import {
  TaskGrid,
  TaskSummary,
  taskCells,
  type TaskReference,
} from "./BenchmarkTaskGrid";
import { ACTIVE_RUN, FINISHED_RUN, listByIds } from "./BenchmarkTestStatus";
import {
  BenchmarkWorkflowActivity,
  BenchmarkWorkflowProgress,
} from "./BenchmarkWorkflowProgress";

/** The model a configuration runs, whatever its execution profile. */
function modelIdentity(configuration: Configuration): string {
  return JSON.stringify([
    configuration.providerId,
    configuration.accountId ?? null,
    configuration.modelId,
    explicitEffort(configuration.effort),
    configuration.fastMode ?? false,
  ]);
}

/**
 * One frozen run: its progress, every test in the order the run takes them
 * with its state and clock, and pause, resume and cancel.
 */
export function BenchmarkRunDrawer({
  taskOrder = [],
  runId,
  onClose,
  onEvidence,
  focusReturn,
}: {
  taskOrder?: TaskReference[];
  runId: string;
  onClose: () => void;
  onEvidence: (id: string) => void;
  focusReturn?: MutableRefObject<TaskGridFocusReturn | null>;
}) {
  const { t } = useTranslation("benchmarks");
  const { formatDate } = useLocaleFormatting();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...benchmarkKeys, "run", runId],
    queryFn: () => benchmarkApi.getRun(runId),
  });
  // Keep the same unresolved cause visible here as in the activity strip,
  // including a failed attempt while other tests are still running.
  const summary = useBenchmarkRuns().data?.find((entry) => entry.id === runId);
  const definitions = useBenchmarkDefinitions();
  const names = useMemo(
    () =>
      new Map(
        (definitions.data ?? []).flatMap((definition) =>
          definition.versions.map((version) => [
            version.id,
            version.manifest.name,
          ]),
        ),
      ),
    [definitions.data],
  );
  // The tests known to be a single turn: only their own attempt says what
  // is at a model (see `attemptsAtWork`).
  const plainTests = useMemo(
    () =>
      new Set(
        (definitions.data ?? []).flatMap((definition) =>
          definition.versions
            .filter((version) => !version.manifest.workflow)
            .map((version) => version.id),
        ),
      ),
    [definitions.data],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Resume renews a sandbox check an update of Flock left stale before it
  // goes on, which takes minutes: after a moment the drawer says so.
  const [resuming, setResuming] = useState(false);
  const [resumeChecking, setResumeChecking] = useState(false);
  const control = async (operation: (id: string) => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await operation(runId);
      // The views refresh in the background: refetching every benchmark
      // query (the board included) can take seconds, and the controls must
      // stay usable meanwhile, Stop during a pause drain above all.
      void client.invalidateQueries({ queryKey: benchmarkKeys });
    } catch (failure) {
      setError(benchmarkErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  };
  const resume = () => {
    setResuming(true);
    const slow = setTimeout(() => setResumeChecking(true), 3000);
    void control(benchmarkApi.resumeRun).finally(() => {
      clearTimeout(slow);
      setResumeChecking(false);
      setResuming(false);
    });
  };
  const run = query.data;
  // A resume the sandbox refuses until its policy check is renewed for this
  // version of Flock: the run offers the same free check as starting one,
  // for each text-gated provider it runs (including protected_repository runs
  // of those providers, but never repository-only Antigravity), and keeps its
  // results.
  const [renewingPolicy, setRenewingPolicy] = useState(false);
  const renewableProviders = useMemo(
    () => [
      ...new Set(
        (run?.request.configurations ?? [])
          .map((entry) => entry.providerId)
          .filter((providerId) => providerId !== "antigravity-acp"),
      ),
    ],
    [run?.request.configurations],
  );
  const policyCheckMissing =
    renewableProviders.length > 0 &&
    (error?.includes("Linux text policy proof") ?? false);
  const renewPolicy = async () => {
    if (renewableProviders.length === 0) return;
    setBusy(true);
    setRenewingPolicy(true);
    try {
      for (const providerId of renewableProviders) {
        await benchmarkApi.renewPolicyCheck(providerId);
      }
      setError(null);
    } catch (failure) {
      setError(benchmarkErrorMessage(failure));
    } finally {
      setRenewingPolicy(false);
      setBusy(false);
    }
  };
  const terminal = run ? FINISHED_RUN.has(run.state) : false;
  // Explicit resume validates the same selection against today's runtime.
  // Research workflow conditions remain frozen.
  const inventoryGroups = useMemo(() => {
    const groups = new Map<string, Configuration[]>();
    for (const entry of terminal ? [] : (run?.request.configurations ?? [])) {
      const key = JSON.stringify([entry.providerId, entry.accountId ?? null]);
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
    return [...groups.values()];
  }, [run?.request.configurations, terminal]);
  const inventories = useQueries({
    queries: inventoryGroups.map(([entry]) => ({
      queryKey: [
        "benchmark-catch-up-inventory",
        entry.providerId,
        entry.accountId ?? null,
      ],
      queryFn: () =>
        benchmarkApi.getInventory(entry.providerId, entry.accountId ?? null),
      staleTime: Number.POSITIVE_INFINITY,
    })),
  });
  const outdated =
    !terminal &&
    inventoryGroups.some((entries, index) => {
      const inventory = inventories[index]?.data;
      return (
        inventory != null && entries.some((entry) => stalePin(entry, inventory))
      );
    });
  const attempts = run?.attempts ?? [];
  // Summaries carry each attempt's score.
  const attemptIds = useMemo(
    () => attempts.map((attempt) => attempt.id),
    [attempts],
  );
  const summaries = useQuery({
    queryKey: [...benchmarkKeys, "run-attempts", runId, attemptIds],
    queryFn: () => listByIds(attemptIds),
    enabled: attemptIds.length > 0,
  });
  const scores = useMemo(
    () =>
      new Map(
        (summaries.data ?? []).map((summary) => [
          summary.id,
          summary.score ?? null,
        ]),
      ),
    [summaries.data],
  );
  const summaryById = useMemo(
    () => firstById(summaries.data ?? []),
    [summaries.data],
  );
  const taskById = useMemo(() => firstById(taskOrder), [taskOrder]);
  // The attempts at a model now, read the way the list under the progress
  // bar reads them, so the count of running tests is the count of its lines.
  const atWork = useMemo(
    () =>
      new Set(
        attemptsAtWork(
          {
            state: run?.state ?? "",
            workflowActivity: summary?.workflowActivity,
          },
          attempts,
          (versionId) => plainTests.has(versionId),
        ).map((root) => root.rootAttemptId),
      ),
    [attempts, plainTests, run?.state, summary?.workflowActivity],
  );
  // A model's configurations, one per execution profile, are one model:
  // its run is titled by the model and shows one grid; a matrix of models
  // is titled by its id, one grid per model.
  const configurations = run?.request.configurations ?? [];
  const models = useMemo(() => {
    const grouped = new Map<string, Configuration[]>();
    for (const configuration of configurations) {
      const key = modelIdentity(configuration);
      grouped.set(key, [...(grouped.get(key) ?? []), configuration]);
    }
    return [...grouped.entries()];
  }, [configurations]);
  const single = models.length === 1 ? models[0][1][0] : null;
  const effort = single ? explicitEffort(single.effort) : null;
  // One grid per model, its cases in the run's dispatch order.
  const grids = useMemo(() => {
    return models.map(([key, entries]) => {
      const ids = new Set(entries.map((entry) => entry.id));
      const own = attempts.filter((attempt) =>
        ids.has(attempt.configuration.id),
      );
      // Only the cases the model's configurations planned.
      const order: { id: string; name: string; number?: number }[] = [];
      const seen = new Set<string>();
      for (const attempt of own) {
        if (seen.has(attempt.versionId)) continue;
        seen.add(attempt.versionId);
        order.push({
          id: attempt.versionId,
          name: names.get(attempt.versionId) ?? shortId(attempt.versionId),
          number: taskById.get(attempt.versionId)?.number,
        });
      }
      return {
        key,
        label: configurationLabel(entries[0]),
        atWork: new Set(
          own
            .filter((attempt) => atWork.has(attempt.id))
            .map((attempt) => attempt.versionId),
        ),
        cells: taskCells(
          order,
          own.map((attempt) => ({
            ...attempt,
            cost: summaryById.get(attempt.id)?.cost ?? attempt.usage.cost,
            score: scores.get(attempt.id) ?? null,
          })),
          run?.state ?? null,
          0, // A run counts only its actual attempts, never placeholder repetitions.
        ),
      };
    });
  }, [
    attempts,
    atWork,
    models,
    names,
    scores,
    run?.state,
    taskById,
    summaryById,
  ]);
  // Keep the configuration that works now in view as a matrix run moves on.
  const rows = useRef(new Map<string, HTMLDivElement>());
  // Progress in tests: a cell, one configuration measuring one case, is
  // settled once every repetition of it has its result.
  const cells = grids.flatMap((grid) => grid.cells);
  const total = cells.filter((cell) => cell.status != null).length;
  const settled = cells.filter(
    (cell) =>
      (cell.status?.kind === "scored" || cell.status?.kind === "unscored") &&
      !cell.dots.some(
        (dot) => dot === "running" || dot === "queued" || dot === "stopped",
      ),
  ).length;
  const runningKey = grids.find((grid) =>
    grid.cells.some(
      (cell) =>
        cell.status?.kind === "running" || cell.status?.kind === "waiting",
    ),
  )?.key;
  // One model's run has one grid, and opens at its top: its state, what it
  // runs now and its counts stay in view.
  const several = grids.length > 1;
  useEffect(() => {
    if (runningKey && several)
      rows.current.get(runningKey)?.scrollIntoView?.({ block: "nearest" });
  }, [runningKey, several]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="lg" closeLabel={t("actions.close")}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {single ? (
              <>
                <span className="shrink-0">
                  {getProviderIcon(single.providerId, "size-5")}
                </span>
                <span>{modelDisplayName(single)}</span>
                {effort ? <Badge variant="outline">{effort}</Badge> : null}
              </>
            ) : (
              t("runs.runTitle", { id: shortId(runId) })
            )}
          </DialogTitle>
          {/* When the run began. The title names the run by its model, so
              its id stays one hover away rather than on show. */}
          <DialogDescription
            title={
              run && single ? t("runs.runTitle", { id: runId }) : undefined
            }
          >
            {run
              ? t("runs.started", {
                  date: formatDate(run.createdAt, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })
              : t("loading")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {resumeChecking ? (
            <p className="text-sm text-muted-foreground" role="status">
              {t("run.resumeChecking")}
            </p>
          ) : null}
          {policyCheckMissing ? (
            <Alert variant="destructive">
              <TriangleAlert aria-hidden />
              <AlertTitle>{t("modelRun.readinessBlocked")}</AlertTitle>
              <AlertDescription>
                <p>{t("run.policyCheckFailed")}</p>
                <details className="w-full">
                  <summary className="cursor-pointer">
                    {t("detail.technical")}
                  </summary>
                  <p className="mt-1 whitespace-pre-wrap text-xs">{error}</p>
                </details>
                <Button
                  type="button"
                  variant="alert"
                  size="xs"
                  disabled={busy}
                  onClick={() => void renewPolicy()}
                >
                  {t(
                    renewingPolicy
                      ? "modelRun.policyCheckRenewing"
                      : "modelRun.policyCheckRenew",
                  )}
                </Button>
                <p>{t("run.policyCheckHelp")}</p>
              </AlertDescription>
            </Alert>
          ) : query.error || error ? (
            <BenchmarkAlert>
              {error ?? benchmarkErrorMessage(query.error)}
            </BenchmarkAlert>
          ) : null}
          {outdated ? (
            <BenchmarkAlert tone="warning">
              {t(
                run?.request.workflowPolicy
                  ? "run.frozenRuntimeHint"
                  : "run.outdatedHint",
              )}
            </BenchmarkAlert>
          ) : null}
          {query.isPending ? (
            <BenchmarkEmpty title={t("loading")} compact />
          ) : null}
          {run ? (
            <>
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2">
                    <StateBadge state={run.state} />
                    {run.request.preview ? (
                      <span className="text-xs text-muted-foreground">
                        {t("runs.preview")}
                      </span>
                    ) : null}
                  </div>
                  {!run.request.workflowPolicy ? (
                    <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground">
                      {t("runs.progress", { completed: settled, total })}
                    </span>
                  ) : null}
                </div>
                {run.state === "needs_attention" ||
                (ACTIVE_RUN.has(run.state) && summary?.attention) ? (
                  <p className="text-xs text-destructive">
                    {attentionLabel(
                      t,
                      { state: run.state, attention: summary?.attention },
                      run.state === "needs_attention"
                        ? formatDate(runWindowCloses(run), {
                            dateStyle: "short",
                            timeStyle: "short",
                          })
                        : undefined,
                    )}
                  </p>
                ) : null}
                {!run.request.workflowPolicy ? (
                  <Progress
                    value={total === 0 ? 0 : (settled / total) * 100}
                    aria-label={t("runs.progressLabel")}
                  />
                ) : null}
              </div>
              {run.request.workflowPolicy ? (
                <BenchmarkWorkflowProgress runId={run.id} />
              ) : summary &&
                [
                  "running",
                  "pausing",
                  "cancelling",
                  "needs_attention",
                ].includes(run.state) ? (
                <BenchmarkWorkflowActivity
                  run={summary}
                  attempts={attempts}
                  // A step's model is named only where it is not the run's.
                  showModel={(configuration) =>
                    !single ||
                    modelIdentity(configuration) !== modelIdentity(single)
                  }
                />
              ) : null}
              <div className="max-h-[60vh] space-y-6 overflow-y-auto">
                {grids.map((grid) => (
                  <section key={grid.key} className="space-y-3">
                    {single ? null : (
                      <h3 className="text-sm font-medium">{grid.label}</h3>
                    )}
                    <TaskSummary
                      cells={grid.cells}
                      atWork={terminal ? undefined : grid.atWork}
                    />
                    <div
                      ref={(element) => {
                        if (element) rows.current.set(grid.key, element);
                        else rows.current.delete(grid.key);
                      }}
                    >
                      <TaskGrid
                        cells={grid.cells}
                        focusReturn={focusReturn}
                        focusScope={`${runId}:${grid.key}`}
                        timing="elapsed"
                        clockAt={
                          run.state === "paused"
                            ? (run.pausedSince ?? run.updatedAt)
                            : undefined
                        }
                        onOpen={(cell) => onEvidence(cell.attemptIds[0])}
                      />
                    </div>
                  </section>
                ))}
              </div>
            </>
          ) : null}
        </DialogBody>
        {/* The dialog's own cross closes it; the footer holds only what
            steers a run that can still be steered. */}
        {run && !terminal ? (
          <DialogFooter>
            {outdated && run.request.workflowPolicy ? null : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || run.state !== "running"}
                  onClick={() => void control(benchmarkApi.pauseRun)}
                >
                  {t("actions.pause")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    busy ||
                    !["paused", "needs_attention", "planned"].includes(
                      run.state,
                    )
                  }
                  onClick={resume}
                >
                  {t(resuming ? "actions.resuming" : "actions.resume")}
                </Button>
              </>
            )}
            <Button
              type="button"
              variant="outline"
              destructive
              disabled={busy || run.state === "cancelling"}
              onClick={() => void control(benchmarkApi.cancelRun)}
            >
              {t("actions.cancelRun")}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
