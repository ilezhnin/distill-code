import type {
  BoardRow,
  Configuration,
  LeaderboardReport,
  LeaderboardRow,
  RunSummary,
} from "../types";
import {
  activeRuns,
  stalledRuns,
  workingConfigurations,
  pausedRuns,
} from "./benchmarkActivity";
import { onMovingAlias, rowKey } from "./benchmarkBoards";

/**
 * A model row: provider, model, effort and fast mode, matching the service's
 * model key. Account, billing, execution profile and runtime never split it.
 */
export function modelKey(configuration: Configuration): string {
  return JSON.stringify([
    configuration.providerId,
    configuration.modelId,
    configuration.effort || "default",
    configuration.fastMode ?? false,
    ...(onMovingAlias(configuration) ? [configuration.modelName ?? null] : []),
  ]);
}

export interface LeaderboardModel<Row extends BoardRow = LeaderboardRow> {
  key: string;
  /** Scores calculated from the model's test cells by the native service. */
  row: Row;
  configurations: Row[];
}

/** Prefer coverage, then recency, never the highest score or cheapest run. */
function coverageOrder(a: BoardRow, b: BoardRow): number {
  return (
    (b.complete ?? b.scored) - (a.complete ?? a.scored) ||
    b.scored - a.scored ||
    (b.measuredAt ?? 0) - (a.measuredAt ?? 0) ||
    rowKey(a).localeCompare(rowKey(b))
  );
}

/** Keep execution evidence separate while displaying each model once. */
export function leaderboardModels<Row extends BoardRow>(
  rows: Row[],
): LeaderboardModel<Row>[] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const key = modelKey(row.configuration);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups].map(([key, entries]) => {
    const configurations = [...entries].sort(coverageOrder);
    return { key, row: configurations[0], configurations };
  });
}

/** The service owns aggregation; the UI never averages configuration scores. */
export function reportModels<Row extends BoardRow>(
  report: LeaderboardReport<Row> | undefined,
): LeaderboardModel<Row>[] {
  if (!report) return [];
  if (!report.models?.length) return leaderboardModels(report.rows);
  const byKey = new Map(report.rows.map((row) => [rowKey(row), row]));
  return report.models.flatMap((model) => {
    const row = model.row;
    if (!row) return [];
    const configurations = model.configurationKeys.flatMap((key) => {
      const entry = byKey.get(key);
      return entry ? [entry] : [];
    });
    return [{ key: model.key, row, configurations }];
  });
}

/**
 * The models `run` works on, each once. A run from a model's page carries
 * one configuration per execution profile (its text cases on one, its
 * repository cases on another); they name the same model, so a row that
 * lists the run's models shows that model once, by the first of them.
 */
export function workingModels(run: RunSummary): Configuration[] {
  const seen = new Set<string>();
  return workingConfigurations(run).filter((entry) => {
    const key = modelKey(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Activity from any configuration belongs to the model's single row. */
export function modelActivity(
  model: LeaderboardModel<BoardRow>,
  runs: RunSummary[],
  poolVersionIds?: readonly string[],
) {
  let open = 0;
  let running = 0;
  let paused = 0;
  let newest: RunSummary | null = null;
  const ownCells = (run: RunSummary) => {
    const ids = new Set(
      run.request.configurations
        .filter((entry) => modelKey(entry) === model.key)
        .map((entry) => entry.id),
    );
    return (run.openCells ?? []).filter((cell) =>
      ids.has(cell.configurationId),
    );
  };
  for (const run of activeRuns(runs)) {
    for (const cell of ownCells(run)) {
      open += 1;
      if (cell.running) running += 1;
      if (!newest || run.createdAt > newest.createdAt) newest = run;
    }
  }
  // Cells of the model's paused runs: measured again once the run resumes.
  for (const run of pausedRuns(runs)) paused += ownCells(run).length;
  return {
    open,
    running,
    paused,
    runId: newest?.id ?? null,
    attention: stalledRuns(runs)
      .filter((run) => {
        const ids = new Set(
          run.request.configurations
            .filter((entry) => modelKey(entry) === model.key)
            .map((entry) => entry.id),
        );
        if (ids.size === 0) return false;
        // A stopped run keeps its historical failure, but a retired case
        // cannot hold the model's current pool warning open forever.
        const current = (versionId: string) =>
          (poolVersionIds == null || poolVersionIds.includes(versionId)) &&
          !model.row.completeVersionIds?.includes(versionId);
        // Pending-review attempts are terminal, so a stopped panel can have
        // no open cells. Its requested cases still warn until measured.
        return !run.openCells?.length
          ? run.request.versionIds.some(current)
          : run.openCells.some(
              (cell) =>
                ids.has(cell.configurationId) && current(cell.versionId),
            );
      })
      .sort((a, b) => b.createdAt - a.createdAt),
  };
}
