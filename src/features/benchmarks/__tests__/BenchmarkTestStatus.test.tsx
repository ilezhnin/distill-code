import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  type StatusAttempt,
  TestStatusMark,
  testStatus,
} from "../ui/BenchmarkTestStatus";

afterEach(cleanup);

const HOUR = 3_600_000;
const judging: StatusAttempt = {
  id: "a",
  phase: "awaiting_judges",
  outcome: null,
  finishedAt: null,
  durationMs: null,
  startedAt: 0,
  evaluations: [
    {
      id: "judge",
      evaluatorRevision: "1",
      verdict: "pending_review",
      score: null,
      reason: "",
      createdAt: 5_000,
      provenance: "judge",
      artifacts: [],
      details: { inFlight: true },
    },
  ],
};
const collecting: StatusAttempt = { ...judging, phase: "collecting" };

describe("the current judge stage", () => {
  const queued: StatusAttempt = {
    ...judging,
    evaluations: [],
    phaseTimes: { judgeStarted: HOUR, judgeFinished: HOUR + 10_000 },
    activity: {
      recordedFrom: 0,
      spans: [
        { kind: "waiting", startedAt: 0, finishedAt: HOUR },
        { kind: "waiting", startedAt: 4 * HOUR - 12_000, finishedAt: null },
      ],
    },
  };
  it.each([
    null,
    "Waiting for local resources to render for the judge panel; evaluate again later",
  ])("times only the current judge wait after a restart (%s)", (reason) => {
    const { container } = render(
      <TestStatusMark
        status={testStatus([{ ...queued, reason }], new Map(), "running")}
        now={4 * HOUR}
        activity={{
          execution: [],
          waiting: queued.activity?.spans ?? [],
          partial: false,
        }}
      />,
    );
    expect(container).toHaveTextContent(
      reason ? "Waiting for resources" : "Waiting for judges",
    );
    expect(container).toHaveTextContent("12 s");
    expect(container).not.toHaveTextContent("1:00:12");
  });
  it("stops a recovered panel clock when its last work interval is closed", () => {
    const interrupted = {
      ...queued,
      phaseTimes: { judgeStarted: HOUR },
      activity: {
        recordedFrom: 0,
        spans: [
          {
            kind: "execution" as const,
            startedAt: HOUR,
            finishedAt: HOUR + 30_000,
          },
        ],
      },
    };
    expect(testStatus([interrupted], new Map(), "needs_attention")?.kind).toBe(
      "paused",
    );
    expect(
      testStatus(
        [{ ...interrupted, evaluations: judging.evaluations }],
        new Map(),
        "needs_attention",
      )?.kind,
    ).toBe("paused");
  });
  it("times a current judge vote from dispatch instead of adding previous work", () => {
    const { container } = render(
      <TestStatusMark
        status={testStatus([judging], new Map(), "running")}
        now={12_000}
        activity={{
          execution: [{ startedAt: 0, finishedAt: null }],
          waiting: [],
          partial: false,
        }}
      />,
    );
    expect(container).toHaveTextContent("Judges");
    expect(container).toHaveTextContent("7 s");
  });
  it("shows preparation before a judge accepts, even with an earlier queued repetition", () => {
    const preparing = {
      ...judging,
      id: "later",
      phaseTimes: { judgeStarted: 4 * HOUR - 9_000, judgeFinished: HOUR },
      evaluations: [],
    };
    const { container } = render(
      <TestStatusMark
        status={testStatus([queued, preparing], new Map(), "running")}
        now={4 * HOUR}
      />,
    );
    expect(container).toHaveTextContent("Preparing review");
    expect(container).not.toHaveTextContent("Waiting for judges");
    expect(testStatus([preparing, judging], new Map(), "running")).toEqual({
      kind: "judging",
      startedAt: 5_000,
    });
  });
  it("names a renderer failure even if a sibling already scored", () => {
    const failed = {
      ...queued,
      phase: "terminal",
      outcome: "pending_review",
      reason: "Rendering failed: private diagnostic",
    };
    const scored = { ...failed, id: "done", outcome: "judged", reason: null };
    const scores = new Map([["done", 1]]);
    const { container } = render(
      <TestStatusMark
        status={testStatus([scored, failed], scores, "needs_attention")}
        now={4 * HOUR}
      />,
    );
    expect(container).toHaveTextContent("Rendering failed");
    expect(container).not.toHaveTextContent("private diagnostic");
    scores.set(failed.id, 0.5);
    expect(testStatus([scored, failed], scores, "completed")?.kind).toBe(
      "scored",
    );
  });
});

it("shows recorded execution instead of hours since the old attempt started", () => {
  const { container, rerender } = render(
    <TestStatusMark
      status={{ kind: "running", startedAt: 0 }}
      now={4 * HOUR}
      activity={{
        execution: [{ startedAt: 3 * HOUR, finishedAt: 3 * HOUR + 25_000 }],
        waiting: [],
        partial: true,
      }}
    />,
  );
  expect(container).toHaveTextContent("≥ 25 s");
  expect(container).not.toHaveTextContent("4 h");
  rerender(
    <TestStatusMark
      status={{
        kind: "waiting",
        reason: "Waiting for local resources",
        stopped: false,
        until: null,
      }}
      now={4 * HOUR}
      activity={{
        execution: [{ startedAt: 3 * HOUR, finishedAt: 3 * HOUR + 25_000 }],
        waiting: [{ startedAt: 4 * HOUR - 120_000, finishedAt: null }],
        partial: false,
      }}
    />,
  );
  expect(container).toHaveTextContent("Waiting for resources");
  expect(container).toHaveTextContent("2:00");
  expect(container).not.toHaveTextContent("25 s");
});

describe("test status in a stopped run", () => {
  it("shows an accepted judge call even when an earlier repetition waits for resources", () => {
    const waiting = {
      ...judging,
      id: "waiting",
      evaluations: [],
      reason: "Waiting for local resources",
    };
    expect(testStatus([waiting, judging], new Map(), "running")).toEqual({
      kind: "judging",
      startedAt: 5_000,
    });
    expect(
      testStatus(
        [
          { ...judging, phase: "terminal" },
          { ...judging, evaluations: [] },
        ],
        new Map(),
        "needs_attention",
      )?.kind,
    ).toBe("paused");
  });
  it("shows queued judges without claiming a judge is working", () => {
    const status = testStatus(
      [{ ...judging, evaluations: [] }],
      new Map(),
      "running",
    );
    expect(status?.kind).toBe("waiting");
    render(<TestStatusMark status={status} now={60_000} />);
    expect(screen.getByText("Waiting for judges")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("stops queued judges when the run needs attention", () => {
    const status = testStatus(
      [{ ...judging, evaluations: [] }],
      new Map(),
      "needs_attention",
    );
    expect(status).toEqual({ kind: "paused", runState: "needs_attention" });
    const { container } = render(
      <TestStatusMark status={status} now={60_000} />,
    );
    expect(container).toHaveTextContent("Needs attention");
    expect(container.querySelector("svg")).toBeNull();
  });
  it.each([
    "Waiting for local resources to list judge models: measured CPU load is above the light-job admission line",
    "Waiting for local resources to judge: the local queue is full",
  ])("names the local resource wait while judging is deferred: %s", (reason) => {
    const status = testStatus(
      [{ ...judging, reason, waitUntil: 60_000 }],
      new Map(),
      "running",
    );
    expect(status).toEqual({
      kind: "waiting",
      reason,
      stopped: false,
      until: 60_000,
      judgeWaitSince: null,
    });
    render(<TestStatusMark status={status} now={1_000} />);
    expect(screen.getByText("Waiting for resources")).toHaveAttribute(
      "title",
      reason,
    );
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("does not show a running judge clock for a terminal failed panel", () => {
    const status = testStatus(
      [
        {
          ...judging,
          phase: "terminal",
          outcome: "pending_review",
          finishedAt: 20_000,
        },
      ],
      new Map(),
      "needs_attention",
    );
    expect(status?.kind).toBe("unscored");
    const { container } = render(
      <TestStatusMark status={status} now={4 * HOUR} />,
    );
    expect(container).toHaveTextContent("Awaiting review");
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("shows a resource wait while a sealed answer awaits its evaluator", () => {
    const reason =
      "Waiting for local resources to evaluate: local queue is full";
    expect(
      testStatus(
        [{ ...collecting, reason, waitUntil: 120_000 }],
        new Map(),
        "running",
      ),
    ).toEqual({
      kind: "waiting",
      reason,
      stopped: false,
      until: 120_000,
    });
  });
  it("reads paused, with no clock and no spinner, while the run is paused", () => {
    for (const attempt of [judging, collecting]) {
      const status = testStatus([attempt], new Map(), "paused");
      expect(status).toEqual({ kind: "paused", runState: "paused" });
      const { container, unmount } = render(
        <TestStatusMark status={status} now={4 * HOUR} />,
      );
      expect(container).toHaveTextContent("Paused");
      expect(container).not.toHaveTextContent(/\d/);
      expect(screen.queryByRole("status")).toBeNull();
      expect(container.querySelector("svg")).toBeNull();
      unmount();
    }
  });

  it("keeps the live clock while a flight may still land", () => {
    for (const state of [
      "running",
      "pausing",
      "cancelling",
      "needs_attention",
    ]) {
      expect(testStatus([judging], new Map(), state)?.kind).toBe("judging");
      expect(testStatus([collecting], new Map(), state)?.kind).toBe("running");
    }
  });
});
