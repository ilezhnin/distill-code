import { describe, expect, it } from "vitest";
import { buildWaveTelemetrySummary } from "./waveTelemetryModel";
import type { WaveTelemetryState } from "./waveTelemetryStore";

function stateWithRecords(
  records: WaveTelemetryState["records"],
): WaveTelemetryState {
  return {
    records,
    counters: {
      planlessTurns: 0,
      admittedWaves: records.length,
      rejectedPlans: 0,
      concurrentRefusals: 0,
    },
    planlessHighWater: {},
  };
}

describe("buildWaveTelemetrySummary partial cost", () => {
  const now = Date.parse("2026-12-09T12:00:00.000Z");

  it("flags hasPartialCost when some waves or token-bearing steps lack cost", () => {
    const summary = buildWaveTelemetrySummary(
      stateWithRecords([
        {
          waveId: "w1",
          conductorSessionId: "c1",
          rootRequestId: "r1",
          revisionIndex: 0,
          createdAt: now - 10_000,
          closedAt: now - 5_000,
          durationMs: 5_000,
          outcome: "accepted",
          digestAttempt: 1,
          stepCount: 2,
          degradedStepCount: 0,
          totalTokens: 500,
          costUsd: 2.5,
          steps: [
            {
              stepIndex: 0,
              role: "coder",
              access: "all",
              outcome: "completed",
              reportDegraded: false,
              totalTokens: 300,
              costUsd: 2.5,
            },
            {
              stepIndex: 1,
              role: "reviewer",
              access: "none",
              outcome: "completed",
              reportDegraded: false,
              totalTokens: 200,
            },
          ],
        },
      ]),
      { window: 7, now },
    );

    expect(summary.totalCostUsd).toBe(2.5);
    expect(summary.hasPartialCost).toBe(true);
  });

  it("leaves hasPartialCost false when every token-bearing step is priced", () => {
    const summary = buildWaveTelemetrySummary(
      stateWithRecords([
        {
          waveId: "w1",
          conductorSessionId: "c1",
          rootRequestId: "r1",
          revisionIndex: 0,
          createdAt: now - 10_000,
          closedAt: now - 5_000,
          durationMs: 5_000,
          outcome: "accepted",
          digestAttempt: 1,
          stepCount: 1,
          degradedStepCount: 0,
          totalTokens: 300,
          costUsd: 2.5,
          steps: [
            {
              stepIndex: 0,
              role: "coder",
              access: "all",
              outcome: "completed",
              reportDegraded: false,
              totalTokens: 300,
              costUsd: 2.5,
            },
          ],
        },
      ]),
      { window: 7, now },
    );

    expect(summary.totalCostUsd).toBe(2.5);
    expect(summary.hasPartialCost).toBe(false);
  });
});
