import { beforeEach, describe, expect, it, vi } from "vitest";

import { CONDUCTOR_GRAPH_STORAGE_KEY } from "./conductorGraphStore";
import type { SessionNode, StructuredReport } from "./types";

/**
 * The graph hydrates from localStorage at module evaluation time, so every
 * "load" assertion re-imports the module with the storage already seeded.
 */
async function loadGraph() {
  vi.resetModules();
  const { useConductorGraphStore } = await import("./conductorGraphStore");
  return useConductorGraphStore;
}

function readPersistedNodes(): Array<Partial<SessionNode>> {
  const raw = window.localStorage.getItem(CONDUCTOR_GRAPH_STORAGE_KEY);
  expect(raw).toBeTruthy();
  const parsed = JSON.parse(raw ?? "{}") as {
    version: number;
    nodes: Array<Partial<SessionNode>>;
  };
  expect(parsed.version).toBe(1);
  return parsed.nodes;
}

describe("conductorGraphStore persistence", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("round-trips managedBy, waveId and stepIndex through persist and load", async () => {
    const store = await loadGraph();
    store.getState().registerNode({
      sessionId: "wave-child-1",
      projectId: "project",
      role: "worker",
      managedBy: "wave",
      parentSessionId: "conductor-1",
      rootConductorId: "conductor-1",
      runId: "run-2",
      harnessId: "goose",
      displayName: "Bohr",
      status: "starting",
      anchorMessageId: "plan-message-1",
      waveId: "wave-1",
      stepIndex: 2,
    });

    expect(readPersistedNodes()).toContainEqual(
      expect.objectContaining({
        sessionId: "wave-child-1",
        managedBy: "wave",
        waveId: "wave-1",
        stepIndex: 2,
      }),
    );

    const reloaded = await loadGraph();
    const node = reloaded.getState().getNode("wave-child-1");

    expect(node?.managedBy).toBe("wave");
    expect(node?.waveId).toBe("wave-1");
    expect(node?.stepIndex).toBe(2);
    expect(node?.anchorMessageId).toBe("plan-message-1");
  });

  it("round-trips a node's effort and fast mode, and loads a folded model id as written", async () => {
    window.localStorage.setItem(
      CONDUCTOR_GRAPH_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        nodes: [
          {
            sessionId: "legacy-child",
            projectId: "project",
            role: "worker",
            managedBy: "wave",
            parentSessionId: "conductor-1",
            rootConductorId: "conductor-1",
            runId: "run-1",
            harnessId: "codex-acp",
            modelId: "gpt-5.6-sol[xhigh]",
            displayName: "Noether",
            status: "completed",
            effort: 7,
          },
        ],
        reports: [],
      }),
    );
    const store = await loadGraph();
    const legacy = store.getState().getNode("legacy-child");
    // Never split on load: the graph is persisted on every write, so a split
    // here would rewrite the operator's record the first time anything moved.
    expect(legacy?.modelId).toBe("gpt-5.6-sol[xhigh]");
    expect(legacy?.effort).toBeUndefined();

    store.getState().registerNode({
      sessionId: "new-child",
      projectId: "project",
      role: "worker",
      managedBy: "wave",
      parentSessionId: "conductor-1",
      rootConductorId: "conductor-1",
      runId: "run-2",
      harnessId: "codex-acp",
      modelId: "gpt-5.6-sol",
      effort: "xhigh",
      fast: false,
      displayName: "Hopper",
      status: "starting",
    });
    expect(readPersistedNodes()).toContainEqual(
      expect.objectContaining({
        sessionId: "legacy-child",
        modelId: "gpt-5.6-sol[xhigh]",
      }),
    );

    const reloaded = await loadGraph();
    expect(reloaded.getState().getNode("new-child")).toMatchObject({
      modelId: "gpt-5.6-sol",
      effort: "xhigh",
      fast: false,
    });
  });

  it("round-trips a blocked report with its reason through persist and load", async () => {
    // The load guard whitelists statuses; a reload that dropped "blocked"
    // would resurrect the step as reportless — and the wave with it.
    const store = await loadGraph();
    store.getState().attachReport({
      runId: "run-blocked",
      status: "blocked",
      reason: "the migration the subtask names was never merged",
      summary: "Could not start",
      decisions: [],
      artifacts: [],
      risks: [],
      needsOperator: true,
      nextSuggestedTask: null,
    });

    const reloaded = await loadGraph();
    const report = reloaded.getState().getReport("run-blocked");

    expect(report?.status).toBe("blocked");
    expect(report?.reason).toBe(
      "the migration the subtask names was never merged",
    );
  });

  it("round-trips that a report came from a report block, and adds it to no older one", async () => {
    // A reload that dropped it would keep a reported worker's chat open until
    // its wave closes; one that made it up would archive a worker that has
    // only said it still works.
    const stored: Omit<StructuredReport, "runId"> = {
      status: "completed",
      summary: "Done",
      decisions: [],
      artifacts: [],
      risks: [],
      needsOperator: false,
      nextSuggestedTask: null,
    };
    const store = await loadGraph();
    store
      .getState()
      .attachReport({ ...stored, runId: "run-block", fromReportBlock: true });
    // As an older version stored every report.
    store.getState().attachReport({ ...stored, runId: "run-older" });

    // The second load reads what the first one saved again.
    for (let load = 0; load < 2; load += 1) {
      const { getReport, attachReport } = (await loadGraph()).getState();
      expect(getReport("run-block")?.fromReportBlock).toBe(true);
      expect(getReport("run-older")).toMatchObject(stored);
      expect(getReport("run-older")).not.toHaveProperty("fromReportBlock");
      attachReport({ ...stored, runId: `run-later-${load}` });
    }
  });
});

describe("promoting a draft conductor session", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  function conductorNode(sessionId: string): SessionNode {
    return {
      sessionId,
      projectId: "project",
      role: "conductor",
      managedBy: "ui",
      parentSessionId: null,
      rootConductorId: sessionId,
      runId: null,
      harnessId: "goose",
      displayName: "Producer",
      status: "running",
    };
  }

  it("carries the conductor's live wave across the promotion", async () => {
    const store = await loadGraph();
    const { createWaveState } = await import("./waveEngine");
    const {
      getWaveEngineState,
      pruneOrphanedWaves,
      resetWaveEngineStateCache,
      setWaveEngineState,
      withWave,
      withWaveTombstone,
      emptyWaveEngineState,
    } = await import("./waveStore");

    resetWaveEngineStateCache();
    store.getState().registerNode(conductorNode("draft-1"));
    // The conductor's first settled turn carried a plan, so the wave was
    // created under the draft id the graph node still had.
    setWaveEngineState(
      withWaveTombstone(
        withWave(
          emptyWaveEngineState(),
          createWaveState({
            waveId: "w1",
            conductorSessionId: "draft-1",
            planMessageId: "plan-1",
            steps: [{ role: "scout", subtask: "Look", access: [] }],
            createdAt: 1,
          }),
        ),
        {
          planMessageId: "plan-1",
          conductorSessionId: "draft-1",
          outcome: "spawned",
          at: 1,
        },
      ),
    );

    store.getState().remapSessionId("draft-1", "backend-1");

    const state = getWaveEngineState();
    expect(state.waves[0].conductorSessionId).toBe("backend-1");
    expect(state.tombstones[0].conductorSessionId).toBe("backend-1");

    // The regression: the next tick prunes waves whose conductor the graph no
    // longer knows, and the graph only knows the backend id now. A wave left
    // holding the draft id is deleted here, with its children still running.
    const conductorIds = new Set(
      Object.values(store.getState().nodesById)
        .filter((node) => node.role === "conductor")
        .map((node) => node.sessionId),
    );
    expect(pruneOrphanedWaves(state, conductorIds).waves).toHaveLength(1);

    resetWaveEngineStateCache();
  });
});

describe("finishedAt stamping", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  function worker(sessionId: string): SessionNode {
    return {
      sessionId,
      projectId: "project",
      role: "worker",
      managedBy: "wave",
      parentSessionId: "conductor-1",
      rootConductorId: "conductor-1",
      runId: `run-${sessionId}`,
      harnessId: "goose",
      displayName: sessionId,
      status: "running",
      createdAt: 1,
    };
  }

  it("keeps the children of a wave parked for the operator when the bound bites", async () => {
    // The parked wave backs the operator's retry, and the retry rebuilds its
    // digest from these nodes and reports. The bound used to protect only
    // *live* waves, so pressing the button after the graph had grown past its
    // bound digested "result unknown" for every step.
    const store = await loadGraph();
    const { MAX_GRAPH_NODES } = await import("./graphBounds");
    const { createWaveState, withWavePhase } = await import("./waveEngine");
    const {
      emptyWaveEngineState,
      resetWaveEngineStateCache,
      setWaveEngineState,
      withWave,
    } = await import("./waveStore");

    resetWaveEngineStateCache();
    setWaveEngineState(
      withWave(
        emptyWaveEngineState(),
        withWavePhase(
          createWaveState({
            waveId: "w-parked",
            conductorSessionId: "conductor-1",
            planMessageId: "plan-1",
            steps: [{ role: "scout", subtask: "Look", access: [] }],
            createdAt: 1,
          }),
          "needsOperator",
        ),
      ),
    );

    store.getState().registerNode({
      ...worker("parked-child"),
      status: "completed",
      waveId: "w-parked",
      stepIndex: 0,
      createdAt: 0,
      finishedAt: 1,
    });
    for (let index = 0; index < MAX_GRAPH_NODES + 1; index += 1) {
      store.getState().registerNode({
        ...worker(`old-${index}`),
        status: "completed",
        createdAt: 100 + index,
        finishedAt: 101 + index,
      });
    }

    expect(store.getState().getNode("parked-child")).toBeDefined();
    expect(Object.keys(store.getState().nodesById).length).toBeLessThanOrEqual(
      MAX_GRAPH_NODES,
    );
    resetWaveEngineStateCache();
  });
});
