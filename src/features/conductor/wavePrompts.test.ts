import { describe, expect, it } from "vitest";
import type { WaveStep } from "./flockWave";
import type { StructuredReport } from "./types";
import {
  CONDUCTOR_PROTOCOL_PROMPT,
  MAX_PREVIOUS_REPORTS_CHARS,
  type CompletedWaveStepReport,
  buildWaveStepPrompt,
  buildWaveArtifactLine,
} from "./wavePrompts";

function report(overrides: Partial<StructuredReport> = {}): StructuredReport {
  return {
    runId: "run-1",
    status: "completed",
    summary: "Found three candidate libraries",
    decisions: ["Dropped the unmaintained one"],
    artifacts: [{ label: "notes.md", path: "docs/notes.md" }],
    risks: [],
    needsOperator: false,
    nextSuggestedTask: null,
    ...overrides,
  };
}

function completedStep(
  overrides: Partial<CompletedWaveStepReport> = {},
): CompletedWaveStepReport {
  return {
    stepIndex: 0,
    role: "researcher",
    subtask: "Collect sources",
    report: report(),
    ...overrides,
  };
}

it("teaches a family name and live lookup instead of a retired Sol pin", () => {
  expect(CONDUCTOR_PROTOCOL_PROMPT).toContain('"model":"Sol","effort":"xhigh"');
  expect(CONDUCTOR_PROTOCOL_PROMPT).toContain("flockctl info models");
  expect(CONDUCTOR_PROTOCOL_PROMPT).not.toMatch(/gpt-[\d.]+-sol/i);
});

it("keeps cleanup on the parent chat's automatic cron when delegating", () => {
  expect(CONDUCTOR_PROTOCOL_PROMPT).toContain("single built-in Flock cron job");
  expect(CONDUCTOR_PROTOCOL_PROMPT).toContain("every 30 minutes");
  expect(CONDUCTOR_PROTOCOL_PROMPT).toContain(
    "flockctl cron list --session-id <your-session-id> --include-stopped",
  );
  expect(CONDUCTOR_PROTOCOL_PROMPT).not.toContain("flockctl cron create");
});

describe("buildWaveStepPrompt", () => {
  const noAccessStep: WaveStep = {
    role: "researcher",
    subtask: "Collect sources on WAL replication",
    access: [],
  };
  const allAccessStep: WaveStep = {
    role: "writer",
    subtask: "Draft the summary from the findings",
    access: "all",
  };

  it("never embeds reports for an access [] step", () => {
    const prompt = buildWaveStepPrompt(noAccessStep, [completedStep()]);
    expect(prompt).not.toContain("Found three candidate libraries");
    expect(prompt).not.toContain("```json");
  });

  it("bounds the whole handoff, keeping the most recent reports", () => {
    // Each report is capped on its own, but five capped reports are still
    // five: every access:"all" step re-embeds all of them, so the sum has to
    // be bounded too. The newest are what the step is continuing from.
    const fat = (stepIndex: number, marker: string): CompletedWaveStepReport =>
      completedStep({
        stepIndex,
        subtask: `Step ${stepIndex}`,
        report: report({ summary: `${marker} ${"x".repeat(9_000)}` }),
      });
    const prompt = buildWaveStepPrompt(allAccessStep, [
      fat(0, "OLDEST"),
      fat(1, "MIDDLE"),
      fat(2, "NEWEST"),
    ]);

    expect(prompt.length).toBeLessThan(MAX_PREVIOUS_REPORTS_CHARS + 4_000);
    expect(prompt).toContain("NEWEST");
    expect(prompt).not.toContain("OLDEST");
    // The step is told what it is missing rather than left to assume it has
    // everything.
    expect(prompt).toContain("omitted here");
  });

  it("abridges a fan-out's handoff before dropping any shard's report", () => {
    // Forty shards of one task: every report matters to the step that
    // sums them up, and the subtask they share is most of their bulk.
    const shards = Array.from({ length: 40 }, (_, stepIndex) =>
      completedStep({
        stepIndex,
        subtask: `Name the functions of your slice. ${"y".repeat(900)}`,
        report: report({ summary: `SLICE-${stepIndex} named` }),
      }),
    );
    const prompt = buildWaveStepPrompt(allAccessStep, shards);

    expect(prompt).toContain("abridged to fit");
    expect(prompt).not.toContain("omitted here");
    expect(prompt).toContain("SLICE-0 named");
    expect(prompt).toContain("SLICE-39 named");
    expect(prompt).not.toContain("yyyy");
  });
});

it("only claims existence with positive complete coverage", () => {
  expect(
    buildWaveArtifactLine({ checked: 0, missing: [], unknown: ["a"] }),
  ).toBe(
    'APP MEASUREMENT — this line is written by the app, not by any worker: Checked 0 paths on disk. Present 0, missing 0, unknown 1, excluded 0. Unverified: "a". Defer acceptance. Retry the digest when the host is available or correct overlong paths.',
  );
  expect(buildWaveArtifactLine({ checked: 2, missing: [] })).toContain(
    "All 2 reported paths exist on disk",
  );
  expect(
    buildWaveArtifactLine({ checked: 1, missing: [], excluded: ["~/file"] }),
  ).not.toContain("exist");
});
