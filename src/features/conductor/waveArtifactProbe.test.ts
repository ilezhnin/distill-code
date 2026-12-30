import { afterEach, describe, expect, it, vi } from "vitest";

import type { StructuredReport } from "./types";
import {
  MAX_CHECKED_ARTIFACT_PATHS,
  WAVE_ARTIFACT_PROBE_TIMEOUT_MS,
  WAVE_NATIVE_ARTIFACT_PROBE_TIMEOUT_MS,
  waveArtifactFactsOf,
  resetWaveArtifactProbeForTests,
  resolveArtifactPath,
  startWaveArtifactProbe,
  setWaveArtifactProbeIoForTests,
} from "./waveArtifactProbe";
import { createWaveState } from "./waveEngine";
import {
  getWaveEngineState,
  parseWaveEngineState,
  resetWaveEngineStateCache,
  setWaveEngineState,
  withWave,
} from "./waveStore";

function report(over: Partial<StructuredReport> = {}): StructuredReport {
  return {
    runId: "run-1",
    status: "completed",
    summary: "Wrote the module",
    decisions: [],
    artifacts: [],
    risks: [],
    needsOperator: false,
    nextSuggestedTask: null,
    ...over,
  };
}

afterEach(() => {
  vi.useRealTimers();
  resetWaveArtifactProbeForTests();
  resetWaveEngineStateCache();
});

describe("resolveArtifactPath", () => {
  it("leaves UNC and root-relative Windows paths alone", () => {
    expect(resolveArtifactPath("\\\\host\\share\\a.ts", "C:\\repo")).toBe(
      "\\\\host\\share\\a.ts",
    );
    expect(resolveArtifactPath("\\src\\a.ts", "C:\\repo")).toBe("\\src\\a.ts");
  });
});

describe("startWaveArtifactProbe", () => {
  function seedWave() {
    const wave = createWaveState({
      waveId: "w1",
      conductorSessionId: "c1",
      planMessageId: "plan-1",
      steps: [{ role: "writer", subtask: "Write it", access: [] }],
      createdAt: 1,
    });
    setWaveEngineState(withWave(getWaveEngineState(), wave));
    return wave;
  }

  function waveNow() {
    const wave = getWaveEngineState().waves.find((w) => w.waveId === "w1");
    if (!wave) throw new Error("wave vanished");
    return wave;
  }

  async function settled(started: boolean) {
    expect(started).toBe(true);
    // The probe resolves on the microtask queue behind its awaits.
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  it("records the paths the filesystem says are not there", async () => {
    seedWave();
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "/repo",
      exists: async (path) => path !== "/repo/src/ghost.ts",
    });
    await settled(
      startWaveArtifactProbe({
        waveId: "w1",
        conductorSessionId: "c1",
        reports: [
          report({
            artifacts: [
              { label: "real", path: "src/real.ts" },
              { label: "ghost", path: "src/ghost.ts" },
            ],
          }),
        ],
      }),
    );
    expect(waveNow().checkedArtifacts).toBe(2);
    expect(waveNow().missingArtifacts).toEqual(["src/ghost.ts"]);
    expect(waveNow().artifactsProbed).toBe(true);
  });

  it("does not ask the filesystem about a URL or a home path", async () => {
    seedWave();
    const asked: string[] = [];
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "C:\\repo",
      exists: async (path) => {
        asked.push(path);
        return path === "C:/repo/src/a.ts";
      },
    });
    await settled(
      startWaveArtifactProbe({
        waveId: "w1",
        conductorSessionId: "c1",
        reports: [
          report({
            artifacts: [
              { label: "ci", path: "https://ci.example/run/1" },
              { label: "notes", path: "~/notes.md" },
              { label: "code", path: "src/a.ts:12" },
            ],
          }),
        ],
      }),
    );
    expect(asked).toEqual(["C:/repo/src/a.ts"]);
    expect(waveNow().checkedArtifacts).toBe(1);
    expect(waveNow().missingArtifacts).toBeUndefined();
  });

  it("asks only about paths inside the conductor's folders, never a server", async () => {
    seedWave();
    const asked: string[] = [];
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "C:\\repo",
      attachedFoldersOf: () => ["D:\\assets"],
      exists: async (path) => {
        asked.push(path);
        return false;
      },
    });
    await settled(
      startWaveArtifactProbe({
        waveId: "w1",
        conductorSessionId: "c1",
        reports: [
          report({
            artifacts: [
              { label: "unc", path: "\\\\198.51.100.7\\s\\data.txt" },
              { label: "fwd", path: "//198.51.100.7/s/data.txt" },
              { label: "dev", path: "\\\\?\\UNC\\198.51.100.7\\s\\x" },
              { label: "up", path: "..\\..\\Users\\me\\x.txt" },
              { label: "other", path: "C:\\Users\\me\\x.txt" },
              { label: "root", path: "\\src\\a.ts" },
              { label: "in", path: "src\\a.ts" },
              { label: "attached", path: "D:\\assets\\logo.png" },
            ],
          }),
        ],
      }),
    );
    expect(asked).toEqual(["C:/repo/src/a.ts", "D:/assets/logo.png"]);
    expect(waveNow().checkedArtifacts).toBe(2);
    expect(waveNow().missingArtifacts).toEqual([
      "src\\a.ts",
      "D:\\assets\\logo.png",
    ]);
    expect(waveNow().excludedArtifacts).toHaveLength(6);
  });

  it("audit_fe_02_control records exclusions without querying the filesystem", async () => {
    seedWave();
    const asked: string[] = [];
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "C:\\repo",
      attachedFoldersOf: () => [],
      exists: async (path) => {
        asked.push(path);
        return true;
      },
    });
    await settled(
      startWaveArtifactProbe({
        waveId: "w1",
        conductorSessionId: "c1",
        reports: [
          report({
            artifacts: [{ label: "unc", path: "\\\\host\\share\\a.ts" }],
          }),
        ],
      }),
    );
    expect(asked).toEqual([]);
    expect(waveNow().excludedArtifacts).toHaveLength(1);
  });

  it("audit_fe_02_control clears unknown paths after a complete retry across all batches", async () => {
    // An IPC failure read as "the worker lied" would refuse every accept on
    // every degraded build.
    seedWave();
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "/repo",
      exists: async () => {
        throw new Error("no bridge");
      },
    });
    await settled(probe(paths));
    expect(waveNow().missingArtifacts).toBeUndefined();
    expect(waveNow().checkedArtifacts).toBe(0);
    expect(waveNow().unknownArtifacts).toEqual(paths);
    const recovered = vi.fn(async () => true);
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "/repo",
      exists: recovered,
    });
    await settled(probe(paths));
    expect(recovered).toHaveBeenCalledTimes(81);
    expect(waveArtifactFactsOf(waveNow())).toMatchObject({
      checked: 81,
      unknown: [],
      missing: [],
    });
  });

  it("audit_fe_01_regression checks every distinct resolved path including a missing verifier after 40", async () => {
    seedWave();
    let asked = 0;
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "/repo",
      exists: async () => {
        asked += 1;
        return asked !== 41;
      },
    });
    const artifacts = Array.from({ length: 81 }, (_, i) => ({
      label: `a${i}`,
      path: `src/a${i}.ts`,
    }));
    await settled(
      startWaveArtifactProbe({
        waveId: "w1",
        conductorSessionId: "c1",
        reports: [
          report({ artifacts: artifacts.slice(0, MAX_CHECKED_ARTIFACT_PATHS) }),
          report({
            artifacts: [
              ...artifacts.slice(40),
              { label: "alias", path: "/repo/src/a1.ts:2" },
            ],
          }),
        ],
      }),
    );
    expect(asked).toBe(81);
    expect(waveNow().checkedArtifacts).toBe(81);
    expect(waveNow().missingArtifacts).toEqual(["src/a40.ts"]);
  });

  const ownedSteps = [
    { stepIndex: 0, sessionId: "owned-implement" },
    { stepIndex: 1, sessionId: "owned-review" },
    { stepIndex: 2, sessionId: "owned-qa" },
  ];
  const bindings: Record<string, string> = {
    "owned-implement": "binding-implement",
    "owned-review": "binding-review",
    "owned-qa": "binding-qa",
  };

  const paths = Array.from({ length: 81 }, (_, index) => `src/${index}.ts`);
  function probe(names: string[], owned = false) {
    return startWaveArtifactProbe({
      waveId: "w1",
      conductorSessionId: "c1",
      steps: owned ? ownedSteps : [],
      reports: [
        report({ artifacts: names.map((path) => ({ label: path, path })) }),
      ],
    });
  }
  const nativeIo = {
    canProbe: () => true,
    bindingOf: () => "task",
    completed: () => true,
  };
  function nativeReply(batch: readonly string[]) {
    return {
      checked: batch.length,
      missing: [] as string[],
      excluded: [] as string[],
      bindingId: "task",
      lineage: "lineage",
      afterTree: "tree",
      changedFiles: 3,
    };
  }

  it.each([
    ["audit_fe_01_regression", true],
    ["audit_fe_01_control", false],
  ] as const)("%s checks 81 owned paths in one tree and counts changes once, missing tail %s", async (_, missing) => {
    seedWave();
    const batches: string[][] = [];
    setWaveArtifactProbeIoForTests({
      ...nativeIo,
      nativeFacts: async (_, batch) => {
        batches.push([...batch]);
        return {
          ...nativeReply(batch),
          missing: missing && batch.includes(paths[40]) ? [paths[40]] : [],
        };
      },
    });
    await settled(
      probe(
        [...paths, "./src/0.ts:1", "/workspace/src/1.ts", "../outside"],
        true,
      ),
    );
    expect(batches.map((list) => list.length)).toEqual([40, 40, 1]);
    expect(batches.flat()).toEqual(paths);
    expect(waveNow().nativeChangedFiles).toBe(3);
    expect(waveNow().checkedArtifacts).toBe(81);
    expect(waveNow().missingArtifacts).toEqual(
      missing ? [paths[40]] : undefined,
    );
    const restored = parseWaveEngineState(
      JSON.parse(JSON.stringify(getWaveEngineState())),
    ).waves[0];
    expect(waveArtifactFactsOf(restored)).toEqual(
      waveArtifactFactsOf(waveNow()),
    );
  });

  it.each([
    { bindingId: "other" },
    { lineage: "other" },
    { afterTree: "other" },
    { changedFiles: 4 },
    { checked: 0 },
    { missing: ["foreign"] },
  ])("keeps an inconsistent native batch unknown (%o)", async (change) => {
    seedWave();
    setWaveArtifactProbeIoForTests({
      ...nativeIo,
      nativeFacts: async (_, batch) => ({
        ...nativeReply(batch),
        ...(batch.length === 1 ? change : {}),
      }),
    });
    await settled(probe(paths, true));
    expect(waveNow().unknownArtifacts).toEqual([paths[80]]);
    expect(waveNow().checkedArtifacts).toBe(80);
  });

  it("does not send overlong native paths or lose other checks after an IPC rejection", async () => {
    seedWave();
    const long = "😀".repeat(1030);
    const calls: string[][] = [];
    setWaveArtifactProbeIoForTests({
      ...nativeIo,
      nativeFacts: async (_, batch) => {
        calls.push([...batch]);
        if (calls.length === 1) throw new Error("unavailable");
        return {
          ...nativeReply(batch),
          checked: batch.length - 1,
          excluded: [batch[0]],
        };
      },
    });
    await settled(probe([long, ...paths], true));
    expect(calls.flat()).toEqual(paths);
    expect(waveNow().unknownArtifacts).toEqual([long, ...paths.slice(0, 40)]);
    expect(waveNow().excludedArtifacts).toEqual([paths[40], paths[80]]);
    expect(waveNow().checkedArtifacts).toBe(39);
  });

  it("preserves native partial results at the deadline", async () => {
    vi.useFakeTimers();
    seedWave();
    setWaveArtifactProbeIoForTests({
      ...nativeIo,
      nativeFacts: async (_, batch) =>
        batch[0] === paths[0] ? nativeReply(batch) : new Promise(() => {}),
    });
    probe(paths, true);
    await vi.advanceTimersByTimeAsync(WAVE_NATIVE_ARTIFACT_PROBE_TIMEOUT_MS);
    expect(waveNow().checkedArtifacts).toBe(40);
    expect(waveNow().unknownArtifacts).toEqual(paths.slice(40));
    expect(waveNow().artifactsProbed).toBe(true);
  });

  it("keeps relative paths unknown when the working folder is unavailable", async () => {
    seedWave();
    const exists = vi.fn();
    setWaveArtifactProbeIoForTests({
      workingDirOf: () => undefined,
      canProbe: () => true,
      exists,
    });
    await settled(probe(["file.ts", "~/excluded"]));
    expect(exists).not.toHaveBeenCalled();
    expect(waveNow().unknownArtifacts).toEqual(["file.ts"]);
    expect(waveNow().excludedArtifacts).toEqual(["~/excluded"]);
  });

  it("publishes unknowns without a host", async () => {
    seedWave();
    setWaveArtifactProbeIoForTests({
      workingDirOf: () => "/repo",
      canProbe: () => false,
    });
    await settled(probe(paths));
    expect(waveArtifactFactsOf(waveNow())).toMatchObject({
      checked: 0,
      unknown: paths,
      missing: [],
    });
  });

  it("audit_fe_02_regression settles partial disk checks, retries and ignores late replies", async () => {
    vi.useFakeTimers();
    seedWave();
    let finish!: (exists: boolean) => void;
    const names = ["present", "missing", "error", "timeout", "../outside"];
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "/repo",
      exists: async (path) => {
        if (path.endsWith("error")) throw new Error("offline");
        if (path.endsWith("timeout"))
          return new Promise<boolean>((resolve) => {
            finish = resolve;
          });
        return path.endsWith("present");
      },
    });
    probe(names);
    await vi.advanceTimersByTimeAsync(WAVE_ARTIFACT_PROBE_TIMEOUT_MS);
    expect(waveArtifactFactsOf(waveNow())).toMatchObject({
      checked: 2,
      missing: ["missing"],
      unknown: ["error", "timeout"],
      excluded: ["../outside"],
    });
    const restored = parseWaveEngineState(
      JSON.parse(JSON.stringify(getWaveEngineState())),
    ).waves[0];
    expect(waveArtifactFactsOf(restored)).toEqual(
      waveArtifactFactsOf(waveNow()),
    );
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "/repo",
      exists: async () => true,
    });
    probe(names.slice(0, 4));
    await vi.advanceTimersByTimeAsync(1);
    finish(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(waveArtifactFactsOf(waveNow())).toMatchObject({
      checked: 4,
      missing: [],
      unknown: [],
      excluded: [],
    });
  });

  it("checks an owned wave against its final sealed artifact, never the conductor folder", async () => {
    seedWave();
    const disk: string[] = [];
    const native: Array<{ bindingId: string; paths: readonly string[] }> = [];
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      workingDirOf: () => "/conductor",
      exists: async (path) => {
        disk.push(path);
        return true;
      },
      bindingOf: (sessionId) => bindings[sessionId] ?? null,
      completed: () => true,
      nativeFacts: async (bindingId, paths) => {
        native.push({ bindingId, paths });
        return {
          checked: 2,
          missing: ["src/ghost.ts"],
          excluded: [],
          bindingId,
          lineage: "same",
          changedFiles: 3,
          afterTree: "f".repeat(40),
        };
      },
    });
    await settled(
      startWaveArtifactProbe({
        waveId: "w1",
        conductorSessionId: "c1",
        steps: ownedSteps,
        reports: [
          report({
            artifacts: [
              { label: "real", path: "src/real.ts" },
              { label: "ghost", path: "src/ghost.ts" },
              { label: "ci", path: "https://ci.example/run/1" },
            ],
          }),
        ],
      }),
    );
    expect(disk).toEqual([]);
    expect(native).toEqual([
      {
        bindingId: "binding-qa",
        paths: ["src/real.ts", "src/ghost.ts"],
      },
    ]);
    expect(waveNow().artifactSource).toBe("native");
    expect(waveNow().checkedArtifacts).toBe(2);
    expect(waveNow().missingArtifacts).toEqual(["src/ghost.ts"]);
    expect(waveNow().nativeChangedFiles).toBe(3);
    // The facts survive a restart before the digest is built.
    const restored = parseWaveEngineState(
      JSON.parse(JSON.stringify(getWaveEngineState())),
    ).waves.find((wave) => wave.waveId === "w1");
    expect(restored?.artifactSource).toBe("native");
    expect(restored?.nativeChangedFiles).toBe(3);
  });

  it("uses the latest completed owned step and settles with nothing checked when none completed or the host fails", async () => {
    seedWave();
    const asked: string[] = [];
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      bindingOf: (sessionId) => bindings[sessionId] ?? null,
      completed: (sessionId) => sessionId !== "owned-qa",
      nativeFacts: async (bindingId) => {
        asked.push(bindingId);
        throw new Error("sandbox unavailable");
      },
    });
    await settled(
      startWaveArtifactProbe({
        waveId: "w1",
        conductorSessionId: "c1",
        steps: ownedSteps,
        reports: [report({ artifacts: [{ label: "a", path: "src/a.ts" }] })],
      }),
    );
    expect(asked).toEqual(["binding-review"]);
    expect(waveNow().artifactsProbed).toBe(true);
    expect(waveNow().checkedArtifacts).toBe(0);
    expect(waveNow().missingArtifacts).toBeUndefined();
    expect(waveNow().nativeChangedFiles).toBeUndefined();

    resetWaveEngineStateCache();
    seedWave();
    setWaveArtifactProbeIoForTests({
      canProbe: () => true,
      exists: async () => false,
      bindingOf: (sessionId) => bindings[sessionId] ?? null,
      completed: () => false,
    });
    await settled(
      startWaveArtifactProbe({
        waveId: "w1",
        conductorSessionId: "c1",
        steps: ownedSteps,
        reports: [report({ artifacts: [{ label: "a", path: "src/a.ts" }] })],
      }),
    );
    expect(waveNow().unknownArtifacts).toEqual(["src/a.ts"]);
    expect(waveNow().artifactsProbed).toBe(true);
    expect(waveNow().artifactSource).toBe("native");
    expect(waveNow().missingArtifacts).toBeUndefined();
  });
});
