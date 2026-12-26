import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { benchmarkApi } from "../api/benchmarks";
import { benchmarkKeys } from "../hooks/useBenchmarks";
import type { Attempt, BenchmarkDefinition, BenchmarkRun } from "../types";
import { BenchmarkRunDrawer } from "../ui/BenchmarkRunDrawer";
import { compactElapsed, type TaskReference } from "../ui/BenchmarkTaskGrid";
import {
  attempt,
  configuration,
  definition,
  run,
  runSummary,
} from "./fixtures";

vi.mock("../api/benchmarks", () => ({
  benchmarkErrorMessage: String,
  benchmarkApi: {
    getRun: vi.fn(),
    listRuns: vi.fn(),
    listAttempts: vi.fn(),
    listDefinitions: vi.fn(),
    pauseRun: vi.fn(),
    resumeRun: vi.fn(),
    cancelRun: vi.fn(),
    getInventory: vi.fn(),
    renewPolicyCheck: vi.fn(),
  },
}));

const named = (id: string, name: string): BenchmarkDefinition => ({
  ...definition,
  id: `definition-${id}`,
  versions: [
    {
      ...definition.versions[0],
      id,
      manifest: { ...definition.versions[0].manifest, name },
    },
  ],
});

const at = (overrides: Partial<Attempt>): Attempt => ({
  ...attempt,
  ...overrides,
});

function attempts(): Attempt[] {
  return [
    at({
      id: "a-1",
      versionId: "version-a",
      startedAt: 10_000,
      finishedAt: 22_000,
      durationMs: 11_000,
    }),
    at({
      id: "a-2",
      versionId: "version-b",
      phase: "running",
      outcome: null,
      startedAt: Date.now() - 65_000,
      finishedAt: null,
      durationMs: null,
    }),
    at({
      id: "a-3",
      versionId: "version-c",
      phase: "pending",
      outcome: null,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
    }),
  ];
}

function show(subject: BenchmarkRun, taskOrder?: TaskReference[]) {
  vi.mocked(benchmarkApi.getRun).mockResolvedValue(subject);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <BenchmarkRunDrawer
        taskOrder={taskOrder}
        runId={subject.id}
        onClose={vi.fn()}
        onEvidence={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return client;
}

/** A test's block: named by its number and name for the reader. */
const block = (name: string) =>
  screen.getAllByRole("button", {
    name: new RegExp(`^Task \\d+: ${name}$`),
  })[0];
const row = (name: string) => within(block(name));
const found = async (name: string) =>
  (
    await screen.findAllByRole("button", {
      name: new RegExp(`^Task \\d+: ${name}$`),
    })
  )[0];

/** Today's inventory lists the model on `revision`. */
const listing = (revision: string) => [
  {
    configuration: { ...configuration, inventoryRevision: revision },
    name: "Test model",
    efforts: ["high"],
    supportsFastMode: false,
    available: true,
    reason: null,
  },
];

beforeEach(() => {
  vi.mocked(benchmarkApi.listRuns).mockResolvedValue([]);
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(benchmarkApi.getInventory).mockResolvedValue(
    listing(configuration.inventoryRevision as string),
  );
  vi.mocked(benchmarkApi.listDefinitions).mockResolvedValue([
    named("version-a", "Alpha"),
    named("version-b", "Bravo"),
    named("version-c", "Charlie"),
  ]);
  vi.mocked(benchmarkApi.listAttempts).mockResolvedValue([
    {
      id: "a-1",
      runId: run.id,
      versionId: "version-a",
      modelId: "model-1",
      repetition: 0,
      phase: "terminal",
      outcome: "pass",
      finishedAt: 22_000,
      durationMs: 11_000,
      outputTokens: null,
      cost: null,
      score: 1,
    },
  ]);
});
afterEach(cleanup);

it("shows and clears the same active attempt issue as the activity strip", async () => {
  const reason = "Invented local memory reservation refused";
  const summary = {
    ...runSummary,
    state: "running",
    attention: { outcome: "resource_busy", reason },
  };
  vi.mocked(benchmarkApi.listRuns).mockResolvedValue([summary]);
  const client = show({ ...run, state: "running", attempts: attempts() });
  const message = `The run continues with other tests. An attempt needs attention: ${reason}`;
  expect(await screen.findByText(message)).toBeVisible();
  expect(screen.getByText("Running")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
  expect(screen.queryByText(/Finish before/)).not.toBeInTheDocument();
  expect(screen.queryByText(/Resume to try it again/)).not.toBeInTheDocument();
  await act(async () => {
    client.setQueryData(
      [...benchmarkKeys, "runs"],
      [{ ...summary, attention: null }],
    );
  });
  // The cache tells its readers a moment after it is written.
  await waitFor(() =>
    expect(screen.queryByText(message)).not.toBeInTheDocument(),
  );
  expect(screen.getByText("Running")).toBeInTheDocument();
});

it("lists one model's run by test, in its order, timing the test running now", async () => {
  show({ ...run, state: "running", attempts: attempts() });
  expect(await found("Alpha")).toBeInTheDocument();
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("heading")).toHaveTextContent("model-1");
  expect(within(dialog).getByRole("heading")).toHaveTextContent("high");
  // Blocks in dispatch order, numbered by it; the name is for the reader.
  expect(
    screen
      .getAllByRole("button", { name: /^Task \d+: / })
      .map((item) => item.getAttribute("aria-label")),
  ).toEqual(["Task 1: Alpha", "Task 2: Bravo", "Task 3: Charlie"]);
  // A run shows only the attempts it actually allocated.
  const dots = (name: string) =>
    [...block(name).querySelectorAll("[data-dot]")].map((dot) =>
      dot.getAttribute("data-dot"),
    );
  expect(dots("Alpha")).toEqual(["passed"]);
  expect(dots("Bravo")).toEqual(["running"]);
  expect(dots("Charlie")).toEqual(["queued"]);
  // This run allocated one attempt of Alpha, and it passed.
  expect(block("Alpha").className).toMatch(/border-success/);
  expect(block("Bravo").className).toMatch(/border-info/);
  expect(block("Charlie").className).toMatch(/border-muted-foreground/);
  expect(row("Alpha").getByText("≥ 12 s")).toBeInTheDocument();
  // A minute and more reads as m:ss, so a block never wraps its clock.
  expect(compactElapsed(86_000)).toBe("1:26");
  expect(compactElapsed(3_725_000)).toBe("1:02:05");
  expect(block("Bravo")).toHaveAttribute("aria-current", "step");
  // A queued test is a block already, its evidence empty until it runs.
  expect(block("Charlie")).toBeEnabled();
  // Every summary count refers to the same three actual attempts.
  expect(screen.getByText("In progress").nextSibling).toHaveTextContent(/^1$/);
  expect(screen.queryByText(/ waiting$/)).not.toBeInTheDocument();
  expect(screen.getByText("Passed").nextSibling).toHaveTextContent(/^1$/);
  expect(screen.getByText("Not started").nextSibling).toHaveTextContent(/^1$/);
  expect(screen.getByText("Failed").nextSibling).toHaveTextContent(/^0$/);
  expect(screen.queryByText("Finished")).not.toBeInTheDocument();
  // One model's run names it once, in the title, not on every block.
  expect(screen.queryByText(/claude-acp/)).not.toBeInTheDocument();
  expect(screen.getByText("1 / 3 tests settled")).toBeInTheDocument();
});

it("counts no repetition a resume set aside", async () => {
  show({
    ...run,
    state: "running",
    attempts: [
      ...attempts(),
      at({ id: "a-old", versionId: "version-c", outcome: "superseded" }),
    ],
  });
  expect(await found("Alpha")).toBeInTheDocument();
  expect(screen.getByText("1 / 3 tests settled")).toBeInTheDocument();
});

it("keeps a paused run's waiting tests queued and names each model of a matrix", async () => {
  const second = { ...configuration, id: "config-2", modelId: "model-2" };
  show({
    ...run,
    id: "run-matrix",
    state: "paused",
    request: {
      ...run.request,
      configurations: [configuration, second],
    },
    attempts: [
      ...attempts().slice(0, 1),
      at({
        id: "a-4",
        versionId: "version-c",
        configuration: second,
        phase: "pending",
        outcome: null,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      }),
    ],
  });
  expect(await found("Charlie")).toBeInTheDocument();
  expect(screen.getByText("Run run-matr")).toBeInTheDocument();
  // A matrix shows one grid per model, each under its name and with its own
  // cases only: the second model's Charlie waits in its queue, and the
  // first model, which never planned Charlie, shows none.
  const grid = (model: string) =>
    within(
      screen
        .getByRole("heading", { level: 3, name: new RegExp(model) })
        .closest("section") as HTMLElement,
    );
  expect(
    grid("model-2").getByRole("button", { name: /Charlie/ }).className,
  ).toMatch(/border-muted-foreground/);
  expect(grid("model-1").queryByRole("button", { name: /Charlie/ })).toBeNull();
});

it("shows a test the provider's usage limit put back as waiting, not queued", async () => {
  const limit = JSON.stringify({
    code: -32000,
    message:
      "Authentication required: 403 You've reached your 5-hour usage limit.",
  });
  show({
    ...run,
    state: "running",
    attempts: [
      ...attempts().slice(0, 1),
      at({
        id: "a-3",
        versionId: "version-c",
        phase: "pending",
        outcome: null,
        reason: limit,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      }),
    ],
  });
  expect(await found("Charlie")).toBeInTheDocument();
  const waiting = row("Charlie").getByText("Usage limit, waiting");
  expect(waiting).toHaveAttribute("title", limit);
  expect(row("Charlie").queryByText("Queued")).not.toBeInTheDocument();
  // The run's place in the queue is the waiting test.
  expect(block("Charlie")).toHaveAttribute("aria-current", "step");
});

it("says when a waiting test is tried again, where the runner knows", async () => {
  const waitingOn = (id: string, versionId: string, more: Partial<Attempt>) =>
    at({
      id,
      versionId,
      phase: "pending",
      outcome: null,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
      ...more,
    });
  const until = Date.now() + 10 * 60_000;
  const time = new Date(until).toLocaleTimeString("en", { timeStyle: "short" });
  const retry = Date.now() + 15_000;
  const retryTime = new Date(retry).toLocaleTimeString("en", {
    timeStyle: "medium",
  });
  const busy =
    "the Flock sign-in this test needs is renewed once the chats and CLIs running on that account stop; this test starts then";
  show({
    ...run,
    state: "running",
    attempts: [
      waitingOn("a-1", "version-a", {
        reason: "You've reached your 5-hour usage limit.",
        waitUntil: until,
      }),
      waitingOn("a-2", "version-b", {
        reason: "The Grok sign-in expires too soon for this test",
        waitUntil: until,
      }),
      waitingOn("a-3", "version-c", { reason: busy, waitUntil: retry }),
    ],
  });
  expect(await found("Charlie")).toBeInTheDocument();
  expect(
    row("Alpha").getByText(`Usage limit, next try at ${time}`),
  ).toBeInTheDocument();
  expect(
    row("Bravo").getByText(`Account sign-in checked again at ${time}`),
  ).toBeInTheDocument();
  expect(
    row("Charlie").getByText(`Chat or CLI active. Retry ${retryTime}`),
  ).toHaveAttribute("title", busy);
});

it("distinguishes running tests from an account update without a future retry", async () => {
  const waiting = { ...attempts()[2], waitUntil: Date.now() - 1 };
  show({
    ...run,
    state: "running",
    attempts: [
      {
        ...waiting,
        reason:
          "the Flock sign-in of this account renews once the tests running on it finish; this test starts then",
      },
      {
        ...waiting,
        id: "a-2",
        versionId: "version-b",
        reason:
          "the account's sign-in is being updated; this test waits for the update to finish",
      },
    ],
  });
  expect(await found("Charlie")).toBeInTheDocument();
  expect(row("Charlie").getByText("Other tests active")).toBeInTheDocument();
  expect(row("Bravo").getByText("Account updating")).toBeInTheDocument();
});

it("shows a run the usage limit stopped as stopped, for the operator", async () => {
  const stopped =
    "A test did not finish: the usage limit ran out and does not reset in time for the run to wait. You've reached your weekly usage limit.";
  show({
    ...run,
    state: "needs_attention",
    attempts: [
      at({
        id: "a-3",
        versionId: "version-c",
        phase: "pending",
        outcome: null,
        reason: stopped,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      }),
    ],
  });
  expect(await found("Charlie")).toBeInTheDocument();
  expect(row("Charlie").getByText("Usage limit, stopped")).toHaveAttribute(
    "title",
    stopped,
  );
  expect(screen.getByText("Needs attention")).toBeInTheDocument();
});

it("keeps the pool task number and uses elapsed time and priced cost in a filtered run", async () => {
  const rows = await benchmarkApi.listAttempts({});
  vi.mocked(benchmarkApi.listAttempts).mockResolvedValue(
    rows.map((row) => ({ ...row, cost: 0.04 })),
  );
  show(
    {
      ...run,
      attempts: [
        at({
          id: "a-1",
          versionId: "version-a",
          startedAt: 10_000,
          finishedAt: 22_000,
          durationMs: 11_000,
          usage: { ...attempt.usage, cost: null },
        }),
      ],
    },
    [{ id: "version-a", name: "Alpha", number: 23 }],
  );
  expect(await found("Alpha")).toHaveAttribute("aria-label", "Task 23: Alpha");
  expect(row("Alpha").getByText("≥ 12 s")).toBeInTheDocument();
  expect(await row("Alpha").findByText("$0.04")).toBeInTheDocument();
});

it("counts a case once, by what its attempts add up to", async () => {
  vi.mocked(benchmarkApi.listAttempts).mockResolvedValue([]);
  show({
    ...run,
    state: "running",
    attempts: [
      at({
        id: "failed",
        versionId: "version-a",
        repetition: 0,
        phase: "terminal",
        outcome: "fail",
      }),
      at({
        id: "working",
        versionId: "version-a",
        repetition: 1,
        phase: "running",
        outcome: null,
        finishedAt: null,
      }),
      at({
        id: "queued",
        versionId: "version-a",
        repetition: 2,
        phase: "pending",
        outcome: null,
        finishedAt: null,
      }),
    ],
  });
  await found("Alpha");
  // One case with a failed, a working and a queued repetition is one case
  // in progress; the summary never counts repetitions.
  for (const [label, value] of [
    ["Not started", "0"],
    ["In progress", "1"],
    ["Passed", "0"],
    ["Failed", "0"],
  ]) {
    expect(screen.getByText(label).nextSibling?.textContent).toBe(value);
  }
  expect(screen.getByText("0 / 1 tests settled")).toBeInTheDocument();
  expect(screen.queryByText("Finished")).not.toBeInTheDocument();
});

it("keeps a partially scored case unsettled while another repetition awaits review", async () => {
  show({
    ...run,
    state: "needs_attention",
    attempts: [
      at({ id: "a-1", versionId: "version-a", repetition: 0, outcome: "pass" }),
      at({
        id: "review",
        versionId: "version-a",
        repetition: 1,
        phase: "terminal",
        outcome: "pending_review",
      }),
    ],
  });
  await found("Alpha");
  expect(screen.getByText("0 / 1 tests settled")).toBeInTheDocument();
  expect(screen.getByText("In progress").nextSibling?.textContent).toBe("0");
  expect(screen.getByText("Not counted").nextSibling?.textContent).toBe("1");
});

it("counts as running the tests at a model, and lists those and no other", async () => {
  vi.mocked(benchmarkApi.listRuns).mockResolvedValue([
    { ...runSummary, state: "running" },
  ]);
  const [alpha, bravo, charlie] = attempts();
  show({
    ...run,
    state: "running",
    attempts: [
      alpha,
      bravo,
      // Prepared, and waiting for a seat on its account: at no model yet.
      { ...charlie, phase: "preparing" },
    ],
  });
  const heading = await screen.findByText("In progress · 1 test");
  const list = within(heading.nextElementSibling as HTMLElement);
  expect(list.getByText("Bravo")).toBeInTheDocument();
  expect(list.queryByText("Charlie")).not.toBeInTheDocument();
  // The title names the run's model once; a line of the list does not.
  expect(list.queryByText("model-1")).not.toBeInTheDocument();
  expect(list.queryByText("high")).not.toBeInTheDocument();
  // The tile counts what the list shows, the waiting test noted beside it.
  for (const [label, value] of [
    ["Not started", "0"],
    ["In progress", "1"],
    ["Passed", "1"],
  ]) {
    expect(screen.getByText(label).nextSibling?.textContent).toBe(value);
  }
  expect(screen.getByText("+1 waiting")).toBeInTheDocument();
});

it("says when the run started, keeps its id for a hover and leaves closing to the cross", async () => {
  show({ ...run, state: "running", attempts: attempts() });
  await found("Alpha");
  const started = screen.getByText(/^Started /);
  expect(started).toHaveAttribute("title", `Run ${run.id}`);
  expect(started).not.toHaveTextContent(run.id);
  expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
  expect(screen.getByRole("button", { name: "Pause" })).toBeEnabled();
});

it("gives a finished run no footer, and one count of what did not finish", async () => {
  show({ ...run, state: "completed", attempts: attempts() });
  await found("Alpha");
  expect(screen.getAllByRole("button", { name: "Close" })).toHaveLength(1);
  for (const name of ["Pause", "Resume", "Cancel run"])
    expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
  expect(screen.queryByText(/^In progress · /)).not.toBeInTheDocument();
  expect(screen.queryByText(/ waiting$/)).not.toBeInTheDocument();
});

it("offers to resume a paused run on the current runtime while keeping its results", async () => {
  vi.mocked(benchmarkApi.getInventory).mockResolvedValue(
    listing("sandbox-now"),
  );
  show({ ...run, id: "run-old", state: "paused", attempts: attempts() });
  expect(
    await screen.findByText(/The sandbox or CLI changed/),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Pause" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Cancel run" })).toBeEnabled();
  expect(benchmarkApi.getInventory).toHaveBeenCalledWith(
    configuration.providerId,
    configuration.accountId,
  );
});

it("keeps Resume for a paused run on today's runtime", async () => {
  show({ ...run, id: "run-today", state: "paused", attempts: attempts() });
  expect(await screen.findByRole("button", { name: "Resume" })).toBeEnabled();
  expect(screen.queryByText(/made for an older sandbox/)).toBeNull();
});

it("offers the sandbox check again when resume could not renew it, then lets the run resume", async () => {
  const user = userEvent.setup();
  vi.mocked(benchmarkApi.resumeRun).mockRejectedValue(
    "capability_missing: Linux text policy proof is absent, stale or its pinned runtime changed; run the isolated loopback policy probe",
  );
  let finishCheck: (() => void) | undefined;
  vi.mocked(benchmarkApi.renewPolicyCheck).mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finishCheck = resolve;
      }),
  );
  show({ ...run, id: "run-proof", state: "paused", attempts: attempts() });
  await user.click(await screen.findByRole("button", { name: "Resume" }));
  expect(
    await screen.findByText(
      "Resume could not renew the sandbox check for this version of Flock. Try the check again here; the technical details say why it failed.",
    ),
  ).toBeInTheDocument();
  await user.click(
    screen.getByRole("button", { name: "Update sandbox check" }),
  );
  expect(benchmarkApi.renewPolicyCheck).toHaveBeenCalledTimes(1);
  expect(benchmarkApi.renewPolicyCheck).toHaveBeenCalledWith(
    configuration.providerId,
  );
  expect(
    screen.getByRole("button", { name: "Updating sandbox check…" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Resume" })).toBeDisabled();
  await act(async () => finishCheck?.());
  expect(screen.queryByText("Cannot start or continue")).toBeNull();
  expect(screen.getByRole("button", { name: "Resume" })).toBeEnabled();
});

it("renews sandbox checks for protected_repository runs across every provider including Antigravity", async () => {
  const user = userEvent.setup();
  const claudeRepository = {
    ...configuration,
    id: "claude-repository",
    executionProfile: "protected_repository",
  };
  const antigravityRepository = {
    ...configuration,
    id: "antigravity-repository",
    providerId: "antigravity-acp",
    accountId: "cli-login-antigravity-acp",
    modelId: "gemini-4-neon",
    executionProfile: "protected_repository",
  };
  vi.mocked(benchmarkApi.resumeRun).mockRejectedValue(
    "capability_missing: Linux text policy proof is absent, stale or its pinned runtime changed; run the isolated loopback policy probe",
  );
  vi.mocked(benchmarkApi.renewPolicyCheck).mockResolvedValue(undefined);
  show({
    ...run,
    id: "run-mixed-proof",
    state: "paused",
    request: {
      ...run.request,
      configurations: [claudeRepository, antigravityRepository],
    },
    attempts: attempts(),
  });
  await user.click(await screen.findByRole("button", { name: "Resume" }));
  await user.click(
    await screen.findByRole("button", { name: "Update sandbox check" }),
  );
  await waitFor(() =>
    expect(benchmarkApi.renewPolicyCheck).toHaveBeenCalledTimes(2),
  );
  expect(benchmarkApi.renewPolicyCheck).toHaveBeenNthCalledWith(
    1,
    configuration.providerId,
  );
  expect(benchmarkApi.renewPolicyCheck).toHaveBeenNthCalledWith(
    2,
    "antigravity-acp",
  );
});

it("offers Update sandbox check for an antigravity-only run", async () => {
  const user = userEvent.setup();
  const antigravityOnly = {
    ...configuration,
    id: "antigravity-repository",
    providerId: "antigravity-acp",
    accountId: "cli-login-antigravity-acp",
    modelId: "gemini-4-neon",
    executionProfile: "protected_repository",
  };
  vi.mocked(benchmarkApi.resumeRun).mockRejectedValue(
    "capability_missing: Linux text policy proof is absent, stale or its pinned runtime changed; run the isolated loopback policy probe",
  );
  vi.mocked(benchmarkApi.renewPolicyCheck).mockResolvedValue(undefined);
  show({
    ...run,
    id: "run-antigravity-only",
    state: "paused",
    request: {
      ...run.request,
      configurations: [antigravityOnly],
    },
    attempts: attempts(),
  });
  await user.click(await screen.findByRole("button", { name: "Resume" }));
  await user.click(
    await screen.findByRole("button", { name: "Update sandbox check" }),
  );
  await waitFor(() =>
    expect(benchmarkApi.renewPolicyCheck).toHaveBeenCalledWith(
      "antigravity-acp",
    ),
  );
});

it("says that Resume checks the sandbox first while a slow resume runs", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let finishResume: (() => void) | undefined;
    vi.mocked(benchmarkApi.resumeRun).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishResume = () => resolve(undefined as never);
        }),
    );
    show({ ...run, id: "run-slow", state: "paused", attempts: attempts() });
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    expect(screen.getByRole("button", { name: "Resuming…" })).toBeDisabled();
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Checking the sandbox for this version of Flock first. This can take a few minutes.",
    );
    await act(async () => finishResume?.());
    expect(screen.queryByRole("status")).toBeNull();
    expect(
      await screen.findByRole("button", { name: "Resume" }),
    ).toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it("shares one account inventory across profiles while detecting a stale second profile", async () => {
  const repository = {
    ...configuration,
    id: "repository-config",
    executionProfile: "protected_repository",
    inventoryRevision: "repository-old",
  };
  vi.mocked(benchmarkApi.getInventory).mockResolvedValue([
    ...listing(configuration.inventoryRevision as string),
    {
      ...listing("unused")[0],
      configuration: { ...repository, inventoryRevision: "repository-now" },
    },
  ]);
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    show({
      ...run,
      state: "paused",
      request: { ...run.request, configurations: [configuration, repository] },
      attempts: attempts(),
    });
    expect(
      await screen.findByText(/The sandbox or CLI changed/),
    ).toBeInTheDocument();
    expect(benchmarkApi.getInventory).toHaveBeenCalledTimes(1);
    expect(
      warning.mock.calls.some((args) =>
        String(args[0]).includes("Duplicate Queries"),
      ),
    ).toBe(false);
  } finally {
    warning.mockRestore();
  }
});

it("uses the persisted pause timestamp for an unfinished task's clock", async () => {
  const startedAt = Date.now() - 2 * 3_600_000;
  show({
    ...run,
    state: "paused",
    pausedSince: startedAt + 3_600_000,
    attempts: [
      at({
        id: "a-1",
        versionId: "version-a",
        phase: "awaiting_judges",
        outcome: null,
        startedAt,
        finishedAt: startedAt + 32_000,
        durationMs: 32_000,
        activity: {
          recordedFrom: startedAt,
          spans: [{ kind: "execution", startedAt, finishedAt: null }],
        },
      }),
    ],
  });
  await found("Alpha");
  expect(row("Alpha").getByText("1:00:00")).toBeInTheDocument();
  expect(row("Alpha").getByText("Paused")).toBeInTheDocument();
  expect(row("Alpha").queryByText("32 s")).not.toBeInTheDocument();
});

it("shows a model's run on both execution profiles as one model with one grid", async () => {
  const repository = {
    ...configuration,
    id: "config-1-repository",
    executionProfile: "protected_repository",
  };
  show({
    ...run,
    id: "run-mixed",
    state: "paused",
    request: {
      ...run.request,
      configurations: [configuration, repository],
    },
    attempts: [
      ...attempts().slice(0, 2),
      at({
        id: "a-5",
        versionId: "version-c",
        configuration: repository,
        phase: "pending",
        outcome: null,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      }),
    ],
  });
  expect(await found("Charlie")).toBeInTheDocument();
  // Titled by the model, not the run id, with no per-configuration headings.
  expect(screen.queryByText("Run run-mixe")).toBeNull();
  expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
  for (const name of ["Alpha", "Bravo", "Charlie"])
    expect(
      screen.getAllByRole("button", {
        name: new RegExp(`^Task \\d+: ${name}$`),
      }),
    ).toHaveLength(1);
});

it("keeps one model and grid when a second profile joined from another account", async () => {
  const plannedText = { ...configuration, accountId: "account-a" };
  const joinedRepository = {
    ...configuration,
    id: "config-1-repository-account-b",
    accountId: "account-b",
    executionProfile: "protected_repository",
  };
  show({
    ...run,
    id: "run-failover",
    state: "paused",
    request: {
      ...run.request,
      configurations: [plannedText, joinedRepository],
    },
    attempts: [
      ...attempts()
        .slice(0, 2)
        .map((entry) => ({
          ...entry,
          configuration: { ...plannedText, accountId: "account-b" },
        })),
      at({
        id: "a-5",
        versionId: "version-c",
        configuration: joinedRepository,
        phase: "pending",
        outcome: null,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      }),
    ],
  });
  expect(await found("Charlie")).toBeInTheDocument();
  expect(screen.queryByText("Run run-fail")).toBeNull();
  expect(screen.queryAllByRole("heading", { level: 3 })).toHaveLength(0);
  for (const name of ["Alpha", "Bravo", "Charlie"])
    expect(
      screen.getAllByRole("button", {
        name: new RegExp(`^Task \\d+: ${name}$`),
      }),
    ).toHaveLength(1);
});
