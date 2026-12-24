import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { benchmarkApi } from "../api/benchmarks";
import { rowKey } from "../lib/benchmarkBoards";
import { modelKey } from "../lib/benchmarkModels";
import { personaPrior, rewardPoints } from "../lib/benchmarkSelector";
import type {
  Configuration,
  LeaderboardReport,
  SelectorHarnessReport,
} from "../types";
import { SelectorHarness } from "../ui/SelectorHarness";
import { cohort, configuration, leaderboardRow } from "./fixtures";

vi.mock("../api/benchmarks", () => ({
  benchmarkErrorMessage: (error: unknown) => String(error),
  benchmarkApi: {
    getLeaderboard: vi.fn(),
    getStoredLeaderboard: vi.fn(),
    selectorHarness: vi.fn(),
    getStoredSelectorHarness: vi.fn(),
  },
}));

const model = (
  providerId: string,
  modelId: string,
  effort: string | null,
): Configuration => ({
  ...configuration,
  id: `${providerId}-${modelId}-${effort}`,
  providerId,
  modelId,
  effort,
});

describe("persona prior", () => {
  it("answers each ranked candidate with its measured model at its effort", () => {
    const opus = model("claude-acp", "opus", "xhigh");
    const opusLow = model("claude-acp", "opus", "low");
    const fable = model("claude-acp", "claude-fable-5-1", "xhigh");
    const haiku = model("claude-acp", "haiku", null);
    // Debugging ranks Fable, then Opus at xhigh; Haiku is in no ranking.
    const prior = personaPrior("debug", [haiku, opusLow, opus, fable]);
    expect(prior[0]).toBe(fable);
    expect(prior).toContain(opus);
    expect(prior).not.toContain(opusLow);
    expect(prior).not.toContain(haiku);
    expect(personaPrior("unknown-class", [opus])).toEqual([]);
  });

  it("reads rewards as points out of 1000", () => {
    expect(rewardPoints(0.8125)).toBe(813);
  });
});

/** A model as the leaderboard lists it: one row over its configurations. */
function listed(modelId: string, fullyTestedAt: number | null) {
  const rows = ["native_text", "protected_repository"].map((executionProfile) =>
    leaderboardRow({
      configuration: {
        ...model("claude-acp", modelId, "high"),
        id: `${modelId}-${executionProfile}`,
        executionProfile,
      },
      status: "preliminary",
    }),
  );
  return {
    rows,
    model: {
      key: modelKey(rows[0].configuration),
      providerId: "claude-acp",
      modelId,
      configurationKeys: rows.map(rowKey),
      row: leaderboardRow({ ...rows[0], fullyTestedAt }),
    },
  };
}

function board(...models: ReturnType<typeof listed>[]): LeaderboardReport {
  return {
    cohort: { ...cohort, workClasses: ["debug", "writing"] },
    rows: models.flatMap((entry) => entry.rows),
    models: models.map((entry) => entry.model),
  };
}

function open() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SelectorHarness />
    </QueryClientProvider>,
  );
}

function compared(workClassId: string, cases: number): SelectorHarnessReport {
  return {
    workClassId,
    cases,
    policies: [
      { policy: "selector", modelKey: null, meanReward: 0.5 },
      { policy: "best_fixed", modelKey: "a", meanReward: 0.75 },
      { policy: "oracle", modelKey: null, meanReward: 1 },
    ],
    selectorGain: -0.25,
    reason: "",
  };
}

const EMPTY = "No held-out case has a complete cell for every model yet.";

describe("selector harness", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(benchmarkApi.getStoredLeaderboard).mockResolvedValue(null);
    vi.mocked(benchmarkApi.getLeaderboard).mockResolvedValue(
      board(listed("whole", 1)),
    );
    vi.mocked(benchmarkApi.getStoredSelectorHarness).mockResolvedValue(null);
    vi.mocked(benchmarkApi.selectorHarness).mockImplementation(
      async (queries) =>
        queries.map(({ workClassId }) =>
          compared(workClassId, workClassId === "debug" ? 6 : 0),
        ),
    );
  });
  afterEach(cleanup);

  it("lists every class with held-out cases and its selector gain", async () => {
    open();
    const row = (await screen.findByText("Debugging and bug fixing")).closest(
      "tr",
    ) as HTMLElement;
    const cells = within(row)
      .getAllByRole("cell")
      .map((cell) => cell.textContent);
    // Class, cases, selector, best fixed, persona (none), oracle, gain.
    expect(cells).toEqual([
      "Debugging and bug fixing",
      "6",
      "500",
      "750",
      "-",
      "1000",
      "-250",
    ]);
    // A class without a held-out case is left out.
    expect(screen.queryByText("Writing")).not.toBeInTheDocument();
  });

  it("compares the models that covered the whole suite, on both their profiles", async () => {
    vi.mocked(benchmarkApi.getLeaderboard).mockResolvedValue(
      board(listed("part", null), listed("whole", 1)),
    );
    open();
    await screen.findByText("Debugging and bug fixing");
    // One request for every class: each reads the whole ledger.
    expect(benchmarkApi.selectorHarness).toHaveBeenCalledOnce();
    const [queries] = vi.mocked(benchmarkApi.selectorHarness).mock.calls[0];
    expect(queries.map((query) => query.workClassId)).toEqual([
      "debug",
      "writing",
    ]);
    for (const query of queries)
      expect(
        query.candidates.map(({ configuration }) => [
          configuration.modelId,
          configuration.executionProfile,
          // Its results count whatever runtime they were measured on.
          configuration.inventoryRevision,
        ]),
      ).toEqual([
        ["whole", "native_text", null],
        ["whole", "protected_repository", null],
      ]);
  });

  it("shows the last comparison at once while the current one is counted", async () => {
    vi.mocked(benchmarkApi.getStoredSelectorHarness).mockResolvedValue([
      compared("debug", 4),
    ]);
    let count = (_: SelectorHarnessReport[]) => {};
    vi.mocked(benchmarkApi.selectorHarness).mockReturnValue(
      new Promise((resolve) => {
        count = resolve;
      }),
    );
    open();
    expect(await screen.findByRole("cell", { name: "4" })).toBeInTheDocument();
    expect(
      screen.getByText("Checking for newer results, a few seconds"),
    ).toBeInTheDocument();
    count([compared("debug", 6)]);
    expect(await screen.findByRole("cell", { name: "6" })).toBeInTheDocument();
    expect(
      screen.queryByText("Checking for newer results, a few seconds"),
    ).not.toBeInTheDocument();
  });

  it("says so while the models it compares are counted again", async () => {
    vi.mocked(benchmarkApi.getStoredLeaderboard).mockResolvedValue(
      board(listed("whole", 1)),
    );
    let count = (_: LeaderboardReport) => {};
    vi.mocked(benchmarkApi.getLeaderboard).mockReturnValue(
      new Promise((resolve) => {
        count = resolve;
      }),
    );
    open();
    expect(await screen.findByRole("cell", { name: "6" })).toBeInTheDocument();
    expect(
      screen.getByText("Checking for newer results, a few seconds"),
    ).toBeInTheDocument();
    count(board(listed("whole", 1)));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking for newer results, a few seconds"),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("cell", { name: "6" })).toBeInTheDocument();
  });

  it("asks for the same comparison whatever the ranks, accounts and runtimes", async () => {
    const [first, second] = [listed("first", 1), listed("second", 1)];
    const moved = structuredClone(first);
    for (const { configuration } of moved.rows) {
      configuration.id = "invented-id";
      configuration.accountId = "invented-account";
      // A session that acknowledges no fast mode runs without it.
      configuration.fastMode = null;
      configuration.inventoryRevision = "invented-runtime";
    }
    for (const models of [
      [first, second],
      [second, moved],
    ]) {
      vi.mocked(benchmarkApi.getLeaderboard).mockResolvedValue(
        board(...models),
      );
      open();
      await screen.findByText("Debugging and bug fixing");
      cleanup();
    }
    const [[before], [after]] = vi.mocked(benchmarkApi.getStoredSelectorHarness)
      .mock.calls;
    expect(before[0].candidates).toHaveLength(4);
    expect(after).toEqual(before);
  });

  it("says nothing is measured only when nothing is", async () => {
    vi.mocked(benchmarkApi.getLeaderboard).mockResolvedValue(
      board(listed("part", null)),
    );
    open();
    expect(await screen.findByText(EMPTY)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Only models that have covered the whole suite are compared.",
      ),
    ).toBeInTheDocument();
    expect(benchmarkApi.selectorHarness).not.toHaveBeenCalled();
  });

  it("waits for the leaderboard instead of calling it empty", async () => {
    vi.mocked(benchmarkApi.getLeaderboard).mockReturnValue(
      new Promise(() => {}),
    );
    open();
    expect(
      await screen.findByText("Loading saved results…"),
    ).toBeInTheDocument();
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });

  it.each([
    "selectorHarness",
    "getLeaderboard",
  ] as const)("says why there is no comparison when %s fails", async (command) => {
    vi.mocked(benchmarkApi[command]).mockRejectedValue(
      "The results cannot be read",
    );
    open();
    expect(
      await screen.findByText("The results cannot be read"),
    ).toBeInTheDocument();
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument();
  });
});
