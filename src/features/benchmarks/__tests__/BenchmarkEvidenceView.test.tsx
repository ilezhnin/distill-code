import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { benchmarkApi } from "../api/benchmarks";
import { BenchmarkEvidenceView } from "../ui/BenchmarkEvidenceView";
import type { Attempt, BenchmarkDefinition } from "../types";
import {
  attempt,
  configuration,
  definition,
  diagnostic,
  run,
} from "./fixtures";

vi.mock("../api/benchmarks", () => ({
  benchmarkErrorMessage: (error: unknown) => String(error),
  benchmarkApi: {
    getEvidence: vi.fn(),
    // No run is on record unless a test stores one.
    getRun: vi.fn(() => Promise.reject(new Error("Run not found"))),
    getTranscript: vi.fn(),
    getVersion: vi.fn(),
    submitReview: vi.fn(),
    rescore: vi.fn(),
    listDiagnostics: vi.fn(),
  },
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));
vi.mock("@/features/stats/lib/usageLedger", () => ({
  projectBenchmarkUsageBatch: vi.fn(),
}));

/** Serves each version of these tests the way the service reads one. */
function catalog(definitions: BenchmarkDefinition[]) {
  vi.mocked(benchmarkApi.getVersion).mockImplementation(async (id) => {
    const version = definitions
      .flatMap((entry) => entry.versions)
      .find((entry) => entry.id === id);
    if (!version) throw new Error("Published version not found");
    return version;
  });
}

const visualDefinition: BenchmarkDefinition = {
  ...definition,
  versions: [
    {
      ...definition.versions[0],
      manifest: {
        ...definition.versions[0].manifest,
        evaluator: {
          ...definition.draft.evaluator,
          kind: "browser",
          rubric: "Fallback rubric",
        },
        environment: {
          visualRubric: "Score contrast and legible labels from 0 to 1.",
        },
      },
    },
  ],
};
const visualAttempt: Attempt = {
  ...attempt,
  sessionId: "private-session",
  output: "Captured page output",
  outcome: "fail",
  reason: "Private provider diagnostic",
  evaluations: [
    {
      ...attempt.evaluations[0],
      verdict: "fail",
      score: 0,
      provenance: "protected-browser-v1",
      reason: "Private model diagnostic",
      artifacts: [
        {
          kind: "screenshot",
          path: "/anonymous.png",
          hash: "image-hash",
          label: "model-1 account-1 screenshot",
        },
      ],
    },
  ],
};

function showEvidence() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <BenchmarkEvidenceView
        attemptId={attempt.id}
        onClose={vi.fn()}
        onSelectSession={vi.fn()}
        onSelectAttempt={vi.fn()}
      />
    </QueryClientProvider>,
  );
}

describe("blind benchmark review", () => {
  afterEach(cleanup);
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(visualAttempt);
    catalog([visualDefinition]);
    vi.mocked(benchmarkApi.listDiagnostics).mockResolvedValue({
      items: [diagnostic],
      nextBefore: null,
    });
  });

  it("loads diagnostic history lazily and reveals identity only after an explicit operator action", async () => {
    const user = userEvent.setup();
    showEvidence();
    await screen.findByText("Score contrast and legible labels from 0 to 1.");
    expect(benchmarkApi.listDiagnostics).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Record rubric review" }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Diagnostic history" }),
    );
    await screen.findByText(/judge_session/);
    expect(screen.getByRole("dialog")).not.toHaveTextContent(
      diagnostic.message,
    );
    expect(screen.getByRole("dialog")).not.toHaveTextContent("invented-judge");
    expect(screen.queryByText("Recorded context")).not.toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Show technical details" }),
    );
    expect(await screen.findByText(diagnostic.message)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("invented-judge");
    expect(
      screen.getByText(/Anonymous rubric review is unavailable/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /Anonymous review/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Record rubric review" }),
    ).not.toBeInTheDocument();
    expect(benchmarkApi.submitReview).not.toHaveBeenCalled();
  });

  it("localizes safe discovery diagnostics in visible pending-review evidence", async () => {
    catalog([definition]);
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...attempt,
      outcome: "pending_review",
      evaluations: [],
      reason:
        "No judge panel: 1 eligible judge(s), at least 2 are required. Judge availability: Claude: local text policy verification required.",
    });
    showEvidence();
    expect(
      await screen.findByText(
        "Cannot assemble a judge panel: 1 available, 2 required. Claude: its sandbox check is out of date for this version of Flock. Resume renews it before judging; if that keeps failing, choose Update sandbox check in a Claude model's run dialog.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Judge availability:/)).not.toBeInTheDocument();
  });

  it("keeps discovery provider labels hidden during blind review", async () => {
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...visualAttempt,
      outcome: "pending_review",
      reason:
        "No judge panel: 1 eligible judge(s), at least 2 are required. Judge availability: Claude: local text policy verification required.",
    });
    showEvidence();
    await screen.findByText("Score contrast and legible labels from 0 to 1.");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Claude");
    expect(screen.getByRole("dialog")).not.toHaveTextContent(
      "text policy verification",
    );
  });

  it.each([
    "No judge panel: 1 eligible judge(s), at least 2 are required. A judge rejected this request; recovery needs another calibrated judge from the pool",
    "No judge panel: 1 eligible judge(s), at least 2 are required. Invented historical detail.",
    "Frozen judge settings, billing or runtime changed; no replacement was selected. Invented recorded detail.",
    "Critical checks unresolved: invented check still lacks evidence.",
    "Judge returned no valid score sheet: invented schema rejection.",
  ])("preserves unrelated pending-review evidence details: %s", async (reason) => {
    catalog([definition]);
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...attempt,
      outcome: "pending_review",
      evaluations: [],
      reason,
    });
    showEvidence();
    expect(await screen.findByText(reason)).toBeInTheDocument();
  });

  it("shows recorded critical conditions and quotes as text, including abstentions", async () => {
    catalog([definition]);
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...attempt,
      evaluations: [
        {
          ...attempt.evaluations[0],
          verdict: "abstained",
          score: null,
          provenance: "judge_failure",
          reason: "Critical checks unresolved; judge abstained.",
          details: {
            criticalCheckPolicy: "critical-text-v1",
            criticalCheckStatus: "unknown",
            criticalChecks: {
              retention: {
                verdict: "fail",
                reason: "The old acknowledgement clears a newer payload.",
                evidence: ["<script>clear(current)</script>"],
              },
              barrier: {
                verdict: "unknown",
                reason: "The final release condition is unspecified.",
                evidence: [],
              },
            },
          },
        },
      ],
    });
    showEvidence();
    await screen.findByText("Critical conditions");
    expect(
      screen.getByText("The old acknowledgement clears a newer payload."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("The final release condition is unspecified."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("<script>clear(current)</script>"),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog").querySelector("script")).toBeNull();
  });

  it("shows the frozen rubric and artifacts without identity, metadata or transcript before review", async () => {
    showEvidence();
    await screen.findByText("Score contrast and legible labels from 0 to 1.");
    expect(screen.getByText("Captured page output")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Artifact 1" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Anonymous review/ }),
    ).toBeInTheDocument();
    for (const hidden of [
      "model-1",
      "account-1",
      "claude-acp",
      "private-session",
      "protected-browser-v1",
      "Private model diagnostic",
      "Private provider diagnostic",
    ]) {
      expect(screen.getByRole("dialog")).not.toHaveTextContent(hidden);
    }
    expect(screen.queryByText("Technical details")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open transcript" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Evaluate again" }),
    ).not.toBeInTheDocument();
  });

  it("keeps identity hidden while the frozen definition is still loading", async () => {
    vi.mocked(benchmarkApi.getVersion).mockReturnValue(new Promise(() => {}));
    showEvidence();
    await screen.findByText("Captured page output");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("model-1");
    expect(
      screen.queryByRole("button", { name: "Record rubric review" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Technical details")).not.toBeInTheDocument();
  });

  it("reveals identity only after the saved visual review, while retaining failed objective checks", async () => {
    const recorded = {
      ...visualAttempt,
      evaluations: [
        ...visualAttempt.evaluations,
        {
          ...attempt.evaluations[0],
          id: "visual-review",
          provenance: "human_visual",
          score: 0.4,
          verdict: "fail",
          reason: "Labels are clear but contrast is weak.",
        },
      ],
    };
    vi.mocked(benchmarkApi.submitReview).mockImplementation(async () => {
      vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(recorded);
      return recorded;
    });
    showEvidence();
    await screen.findByText("Score contrast and legible labels from 0 to 1.");
    fireEvent.change(
      screen.getByRole("spinbutton", { name: "Review score (0–1)" }),
      { target: { value: "0.4" } },
    );
    await userEvent.type(
      screen.getByRole("textbox", { name: "Review evidence" }),
      "Labels are clear but contrast is weak.",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Record rubric review" }),
    );
    await waitFor(() =>
      expect(benchmarkApi.submitReview).toHaveBeenCalledWith(
        attempt.id,
        0.4,
        "Labels are clear but contrast is weak.",
        null,
      ),
    );
    await screen.findByRole("button", { name: "Open transcript" });
    expect(screen.getByText("model-1")).toBeInTheDocument();
    expect(screen.getByText("Private model diagnostic")).toBeInTheDocument();
    expect(recorded.outcome).toBe("fail");
    expect(recorded.evaluations[0].score).toBe(0);
    expect(benchmarkApi.rescore).not.toHaveBeenCalled();
  });

  it("does not offer manual scores for an objective evaluator without a published review rubric", async () => {
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(attempt);
    catalog([definition]);
    showEvidence();
    await screen.findByText("model-1");
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Record rubric review" }),
    ).not.toBeInTheDocument();
    expect(benchmarkApi.submitReview).not.toHaveBeenCalled();
  });
});

describe("creative rubric review", () => {
  afterEach(cleanup);
  beforeEach(() => vi.clearAllMocks());
  const creativeDefinition: BenchmarkDefinition = {
    ...definition,
    versions: [
      {
        ...definition.versions[0],
        manifest: {
          ...definition.versions[0].manifest,
          evaluator: {
            ...definition.draft.evaluator,
            kind: "rubric",
            rubric: "Score the drawing against the brief.",
          },
          facets: {
            ...definition.versions[0].manifest.facets,
            outputFormat: "svg",
          },
          environment: {
            rubricCriteria: [
              { id: "adherence", label: "Prompt adherence", weight: 50 },
              { id: "craft", label: "Craft", weight: 50 },
            ],
          },
        },
      },
    ],
  };
  const drawing: Attempt = {
    ...attempt,
    outcome: "pending_review",
    output: [
      "```svg",
      "<svg xmlns='http://www.w3.org/2000/svg'><rect width='4' height='4'/></svg>",
      "```",
    ].join("\n"),
    evaluations: [
      {
        ...attempt.evaluations[0],
        verdict: "pending_review",
        score: null,
        reason: "Human rubric review is required",
      },
    ],
  };

  it("renders the drawing without scripts and records every criterion behind the weighted score", async () => {
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(drawing);
    catalog([creativeDefinition]);
    vi.mocked(benchmarkApi.submitReview).mockResolvedValue(drawing);
    showEvidence();
    await screen.findByText("Score the drawing against the brief.");
    const frame = screen.getByTitle("Rendered output");
    expect(frame).toHaveAttribute("sandbox", "");
    expect(frame.getAttribute("srcdoc")).toContain(
      "<rect width='4' height='4'/>",
    );
    expect(frame.getAttribute("srcdoc")).toContain("default-src 'none'");
    expect(frame.getAttribute("srcdoc")).not.toContain("```");
    fireEvent.change(
      screen.getByRole("slider", { name: "Prompt adherence · weight 50" }),
      { target: { value: "8" } },
    );
    fireEvent.change(
      screen.getByRole("slider", { name: "Craft · weight 50" }),
      { target: { value: "6" } },
    );
    expect(screen.getByText("Weighted score 700 of 1000")).toBeInTheDocument();
    expect(screen.queryByRole("spinbutton")).not.toBeInTheDocument();
    await userEvent.type(
      screen.getByRole("textbox", { name: "Review evidence" }),
      "Lighthouse present, the beam is flat.",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Record rubric review" }),
    );
    await waitFor(() =>
      expect(benchmarkApi.submitReview).toHaveBeenCalledWith(
        attempt.id,
        0.7,
        "Lighthouse present, the beam is flat.",
        { adherence: 0.8, craft: 0.6 },
      ),
    );
  });

  it("asks the panel again for a rendering no judge scored, without revealing identity", async () => {
    const unjudged: Attempt = {
      ...drawing,
      outcome: "pending_review",
      evaluations: [
        {
          ...attempt.evaluations[0],
          id: "render",
          verdict: "rendered",
          score: null,
          provenance: "render",
          reason: "Rendered for the panel",
          details: { expectedJudges: 2 },
        },
        {
          ...attempt.evaluations[0],
          id: "abstain",
          verdict: "abstained",
          score: null,
          provenance: "judge_failure",
          reason: "The judge timed out",
        },
      ],
    };
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(unjudged);
    catalog([creativeDefinition]);
    vi.mocked(benchmarkApi.rescore).mockResolvedValue(unjudged);
    showEvidence();
    const again = await screen.findByRole("button", {
      name: "Evaluate again (up to 3 model calls)",
    });
    expect(
      screen.getByRole("heading", { name: /Anonymous review/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).not.toHaveTextContent("model-1");
    await userEvent.click(again);
    await waitFor(() =>
      expect(benchmarkApi.rescore).toHaveBeenCalledWith(attempt.id),
    );
  });

  const panel = (expectedJudges: number, votes: number[]): Attempt => ({
    ...drawing,
    sessionId: "private-session",
    outcome: votes.length >= expectedJudges ? "judged" : "pending_review",
    evaluations: [
      {
        ...attempt.evaluations[0],
        id: "render",
        verdict: "rendered",
        score: null,
        provenance: "render",
        reason: "Rendered for the panel",
        details: { expectedJudges },
      },
      ...votes.map((score, index) => ({
        ...attempt.evaluations[0],
        id: `vote-${index}`,
        verdict: "judged",
        score,
        provenance: "judge",
        reason: "Scored against the criteria",
        judge: { ...attempt.configuration, modelId: "judge-model" },
      })),
      {
        ...attempt.evaluations[0],
        id: "abstain",
        verdict: "abstained",
        score: null,
        provenance: "judge_failure",
        reason: "The judge abstained",
      },
    ],
  });

  it("keeps a rendering anonymous while its panel holds only part of its votes", async () => {
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(panel(3, [0.7]));
    catalog([creativeDefinition]);
    showEvidence();
    await screen.findByRole("button", {
      name: "Evaluate again (up to 3 model calls)",
    });
    expect(
      screen.getByRole("heading", { name: /Anonymous review/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("dialog")).not.toHaveTextContent("model-1");
    expect(screen.queryByText("Override the panel")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Open transcript" }),
    ).not.toBeInTheDocument();
  });

  it("opens the identity once the panel reaches its size", async () => {
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(panel(2, [0.6, 0.8]));
    catalog([creativeDefinition]);
    showEvidence();
    await screen.findByText("model-1");
    expect(screen.getByText("Override the panel")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Open transcript" }),
    ).toBeInTheDocument();
  });

  it("replays a finished attempt's turn from its sealed evidence, with no chat to open", async () => {
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...panel(2, [0.6, 0.8]),
      sessionId: "removed-session",
    });
    vi.mocked(benchmarkApi.getTranscript).mockResolvedValue([
      {
        sessionId: "removed-session",
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Sealed answer text" },
        },
      },
    ]);
    catalog([creativeDefinition]);
    showEvidence();
    await userEvent.click(
      await screen.findByRole("button", { name: "Open transcript" }),
    );
    expect(
      await screen.findByRole("heading", { name: "Transcript" }),
    ).toBeInTheDocument();
    expect(benchmarkApi.getTranscript).toHaveBeenCalledWith(attempt.id);
    expect(await screen.findByText("Sealed answer text")).toBeInTheDocument();
  });

  it("does not spend panel calls on a rendering a human override decides", async () => {
    const overridden: Attempt = {
      ...drawing,
      outcome: "pass",
      evaluations: [
        ...drawing.evaluations,
        {
          ...attempt.evaluations[0],
          id: "human",
          verdict: "pass",
          score: 0.8,
          provenance: "human",
          reason: "The beam reads well.",
        },
      ],
    };
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(overridden);
    catalog([creativeDefinition]);
    showEvidence();
    await screen.findByText("model-1");
    expect(
      screen.queryByRole("button", { name: /Evaluate again/ }),
    ).not.toBeInTheDocument();
    expect(benchmarkApi.rescore).not.toHaveBeenCalled();
  });

  it("offers no evaluation for outcomes the service keeps", async () => {
    catalog([creativeDefinition]);
    for (const outcome of ["budget_timeout", "cancelled", "excluded"]) {
      vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
        ...drawing,
        outcome,
      });
      showEvidence();
      await screen.findByText("Score the drawing against the brief.");
      expect(
        screen.queryByRole("button", { name: /Evaluate again/ }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Record rubric review" }),
      ).not.toBeInTheDocument();
      cleanup();
    }
    expect(benchmarkApi.rescore).not.toHaveBeenCalled();
  });

  it("shows the identity, spend and reason of an answer the objective check already failed", async () => {
    const prose: Attempt = {
      ...drawing,
      outcome: "fail",
      output: "I cannot draw.",
      durationMs: 65_000,
      usage: { ...drawing.usage, cost: 0.42 },
      evaluations: [
        {
          ...attempt.evaluations[0],
          verdict: "fail",
          score: 0,
          reason: "No renderable SVG or HTML markup in the answer",
        },
      ],
    };
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(prose);
    catalog([creativeDefinition]);
    showEvidence();
    await screen.findByText("model-1");
    expect(
      screen.queryByRole("heading", { name: /Anonymous review/ }),
    ).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Result");
    expect(dialog).toHaveTextContent("1 min 5 s");
    expect(dialog).toHaveTextContent("$0.42");
    expect(
      screen.getByText("No renderable SVG or HTML markup in the answer"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Evaluate again" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "Evaluate again (up to 3 model calls)",
      }),
    ).not.toBeInTheDocument();
  });

  it("shows the identity, elapsed time and cost of a budget failure", async () => {
    catalog([creativeDefinition]);
    for (const outcome of ["budget_timeout", "budget_reached"]) {
      vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
        ...drawing,
        outcome,
        durationMs: 65_000,
        usage: { ...drawing.usage, cost: 0.42 },
        evaluations: [],
      });
      showEvidence();
      await screen.findByText("model-1");
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveTextContent("Result");
      expect(dialog).toHaveTextContent("1 min 5 s");
      expect(dialog).toHaveTextContent("$0.42");
      expect(
        screen.queryByRole("button", { name: /Evaluate again/ }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Record rubric review" }),
      ).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("names an answer cut off at the model's output-token maximum, not an artifact", async () => {
    catalog([creativeDefinition]);
    const cut =
      "API Error: Claude's response exceeded the 128000 output token maximum.";
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...drawing,
      outcome: "budget_reached",
      reason: JSON.stringify({ code: -32603, message: cut }),
      evaluations: [],
    });
    showEvidence();
    await screen.findByText("model-1");
    // The progress badge and the result step both name the limit.
    expect(screen.getAllByText("Output token limit reached")).toHaveLength(2);
    expect(screen.getByText(cut)).toBeInTheDocument();
    expect(
      screen.queryByText("Artifact budget exceeded"),
    ).not.toBeInTheDocument();
  });

  it("names OpenCode's last request as all a GLM repository turn's counters cover, and prices none of it", async () => {
    catalog([creativeDefinition]);
    const reason =
      "OpenCode stopped the model's last request at its 32000-token output maximum, reasoning included (32000 tokens)";
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...drawing,
      configuration: {
        ...drawing.configuration,
        providerId: "zai-acp",
        executionProfile: "protected_repository",
      },
      outcome: "budget_reached",
      reason,
      durationMs: 647_000,
      usage: { ...drawing.usage, input: 273, output: 0, cost: 0.00065 },
      evaluations: [],
    });
    showEvidence();
    await screen.findByText("model-1");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("Tokens, last request");
    expect(dialog).toHaveTextContent(
      "OpenCode reports only the turn’s last model request",
    );
    expect(dialog).toHaveTextContent("273 in / 0 out");
    expect(dialog).not.toHaveTextContent("$0.00065");
    expect(dialog).toHaveTextContent(reason);
    cleanup();
    // The same runtime's text turn is one request: its counters are whole.
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...drawing,
      configuration: { ...drawing.configuration, providerId: "zai-acp" },
      outcome: "budget_reached",
      usage: { ...drawing.usage, cost: 0.42 },
      evaluations: [],
    });
    showEvidence();
    await screen.findByText("model-1");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("last request");
    expect(screen.getByRole("dialog")).toHaveTextContent("$0.42");
  });

  it("evaluates a case the candidate wrote again without a hint during blind review", async () => {
    const [version] = creativeDefinition.versions;
    catalog([
      {
        ...creativeDefinition,
        versions: [
          {
            ...version,
            manifest: {
              ...version.manifest,
              environment: {
                ...(version.manifest.environment as object),
                authoredBy: [{ ...configuration, modelId: "MODEL-1" }],
              },
            },
          },
        ],
      },
    ]);
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(drawing);
    showEvidence();
    await screen.findByText("Score the drawing against the brief.");
    expect(
      screen.getByRole("button", { name: /Evaluate again/ }),
    ).toBeInTheDocument();
    // A blind review reveals nothing about who wrote the case.
    expect(
      screen.queryByText(/This model wrote this test/),
    ).not.toBeInTheDocument();
  });

  it("says when an evaluated case is the candidate's own", async () => {
    const [version] = definition.versions;
    catalog([
      {
        ...definition,
        versions: [
          {
            ...version,
            manifest: {
              ...version.manifest,
              environment: { authoredBy: [configuration] },
            },
          },
        ],
      },
    ]);
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(attempt);
    showEvidence();
    expect(
      await screen.findByText(/This model wrote this test/),
    ).toBeInTheDocument();
  });

  it("shows why the service refused to evaluate again", async () => {
    catalog([creativeDefinition]);
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(drawing);
    vi.mocked(benchmarkApi.rescore).mockRejectedValue(
      "No judge panel: 1 eligible judge(s), at least 2 are required",
    );
    showEvidence();
    await userEvent.click(
      await screen.findByRole("button", { name: /Evaluate again/ }),
    );
    expect(
      await screen.findByText(
        "No judge panel: 1 eligible judge(s), at least 2 are required",
      ),
    ).toBeInTheDocument();
  });
});

describe("an attempt that is still open", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(benchmarkApi.getRun).mockImplementation(() =>
      Promise.reject(new Error("Run not found")),
    );
  });
  beforeEach(() => vi.clearAllMocks());

  it("shows where it is and what is ahead, with no empty sections and only the repetitions that count", async () => {
    const working: Attempt = {
      ...attempt,
      phase: "running",
      outcome: null,
      startedAt: Date.now() - 60_000,
      finishedAt: null,
      durationMs: null,
      output: null,
      evaluations: [],
      phaseTimes: { dispatched: Date.now() - 55_000 },
    };
    const queued: Attempt = {
      ...working,
      id: "attempt-2",
      repetition: 1,
      phase: "pending",
      startedAt: null,
      phaseTimes: null,
    };
    // A try the run measured again is no repetition.
    const tried: Attempt = {
      ...attempt,
      id: "attempt-tried",
      repetition: -7,
      outcome: "superseded",
      sessionId: "earlier-session",
      reason:
        "Measured again on resume: 0 of 2 repetitions were measured when the run stopped (this one: infrastructure_failure)",
    };
    vi.mocked(benchmarkApi.getEvidence).mockImplementation(async (id) => {
      const found = [working, queued, tried].find((entry) => entry.id === id);
      if (!found) throw new Error("Attempt not found");
      return found;
    });
    vi.mocked(benchmarkApi.getRun).mockResolvedValue({
      ...run,
      state: "running",
      attempts: [working, queued, tried],
    });
    catalog([definition]);
    showEvidence();

    // The dialog is named after its task; the model stands under it.
    await screen.findByRole("heading", { name: "Integer transformation" });
    expect(screen.getByText("model-1")).toBeInTheDocument();
    const trail = screen.getByRole("region", { name: "Progress" });
    const steps = within(trail).getAllByRole("listitem");
    expect(steps.map((step) => step.dataset.state)).toEqual([
      "done",
      "done",
      "running",
      "pending",
      "pending",
    ]);
    expect(steps[2]).toHaveAttribute("aria-current", "step");
    expect(steps[2]).toHaveTextContent("Model");
    // Its clock runs against the run's limit of two minutes.
    expect(steps[2]).toHaveTextContent(/5\d s \/ 2:00/);
    expect(within(trail).getByRole("progressbar")).toBeInTheDocument();

    expect(await screen.findAllByRole("tab")).toHaveLength(2);
    expect(screen.queryByText("Captured output")).not.toBeInTheDocument();
    expect(screen.queryByText("Evaluation history")).not.toBeInTheDocument();
    expect(screen.queryByText("Not reported")).not.toBeInTheDocument();

    // The earlier try opens from its own list and says what it had come to.
    await userEvent.click(
      screen.getByRole("button", { name: "1 earlier try" }),
    );
    expect(screen.getByText(/Infrastructure failure/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Inspect" }));
    expect(
      await screen.findByRole("tab", { name: /Earlier try/, selected: true }),
    ).toBeInTheDocument();
    // Its state stands on the trail's card and on the step it ended with.
    expect(
      within(screen.getByRole("region", { name: "Progress" })).getAllByText(
        "Not counted",
      ),
    ).toHaveLength(2);
  });

  it("counts a running turn against the task's own budget when that is the shorter", async () => {
    const working: Attempt = {
      ...attempt,
      phase: "running",
      outcome: null,
      startedAt: Date.now() - 30_000,
      finishedAt: null,
      durationMs: null,
      output: null,
      evaluations: [],
      phaseTimes: { dispatched: Date.now() - 30_000 },
    };
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue(working);
    // The run allows two minutes; the task declares one of its own.
    vi.mocked(benchmarkApi.getRun).mockResolvedValue({
      ...run,
      state: "running",
      attempts: [working],
    });
    const [version] = definition.versions;
    catalog([
      {
        ...definition,
        versions: [
          {
            ...version,
            manifest: {
              ...version.manifest,
              entryState: {
                schemaVersion: 1,
                rootTaskId: "invented-root",
                stepId: "implement",
                parentStepId: null,
                fixtureSnapshotHash: "invented",
                conversationPrefix: "",
                previousReports: [],
                remainingBudgetSeconds: 60,
                contentHash: "invented",
              },
            },
          },
        ],
      },
    ]);
    showEvidence();
    const trail = await screen.findByRole("region", { name: "Progress" });
    await waitFor(() =>
      expect(within(trail).getByText(/ \/ 1:00$/)).toBeInTheDocument(),
    );
    expect(within(trail).queryByText(/ \/ 2:00$/)).not.toBeInTheDocument();
  });

  it("names a memory stop on the step it ended: the model's turn or the check of its answer", async () => {
    catalog([definition]);
    for (const [ended, reason] of [
      [
        "Model",
        "A command the agent ran for the candidate (python3) passed the session's own memory ceiling",
      ],
      [
        "Check",
        "The candidate's code drove its check past the job's memory ceiling",
      ],
    ]) {
      vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
        ...attempt,
        outcome: "budget_reached",
        sessionId: "session",
        evaluations: [],
        reason,
      });
      showEvidence();
      const trail = await screen.findByRole("region", { name: "Progress" });
      // The card's badge and the result step both name the limit.
      expect(within(trail).getAllByText("Memory limit reached")).toHaveLength(
        2,
      );
      expect(
        within(trail).getByRole("button", { name: `${ended}: failed` }),
      ).toBeInTheDocument();
      expect(within(trail).getByText(reason)).toBeInTheDocument();
      cleanup();
    }
  });

  it("opens the step an attempt ended in on its cause, and folds it away", async () => {
    vi.mocked(benchmarkApi.getEvidence).mockResolvedValue({
      ...attempt,
      outcome: "infrastructure_failure",
      sessionId: "session",
      output: null,
      evaluations: [],
      phaseTimes: { dispatched: 1500 },
      reason:
        '{"code":-32603,"data":{"accountId":"private-account"},"message":"The bridge exited before this turn finished"}',
    });
    catalog([definition]);
    showEvidence();
    const trail = await screen.findByRole("region", { name: "Progress" });
    // The words are the host's message alone, without its payload.
    const cause = "The bridge exited before this turn finished";
    expect(within(trail).getByText(cause)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).not.toHaveTextContent("private-account");
    const step = within(trail).getByRole("button", { name: "Model: failed" });
    expect(step).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(step);
    expect(step).toHaveAttribute("aria-expanded", "false");
    expect(within(trail).queryByText(cause)).not.toBeInTheDocument();
    // A step with nothing in it is no button.
    expect(
      within(trail).queryByRole("button", { name: /^Queue/ }),
    ).not.toBeInTheDocument();
  });
});
