import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FlockctlBridge } from "@/features/flockctl/bridge/FlockctlBridge";
import type { BridgeRequest } from "@/features/flockctl/bridge/flockctlPlugin";
import {
  __resetFlockctlLifecycleForTests,
  handleFlockctlRequest,
} from "@/features/flockctl/bridge/lifecycle";
import { CommandError } from "@/features/flockctl/commands/types";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  dispatchCommand: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mocks.invoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mocks.listen(...args),
}));

// Keep TOOL_GROUPS real (the set_timeouts push derives from it); only the
// dispatch entry point is replaced.
vi.mock("@/features/flockctl/commands/registry", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/features/flockctl/commands/registry")
    >();
  return {
    ...actual,
    dispatchBrokerCommand: (...args: unknown[]) =>
      mocks.dispatchCommand(...args),
  };
});

type RequestHandler = (event: { payload: BridgeRequest }) => void;

let listenHandlers: RequestHandler[] = [];

function emitRequest(request: BridgeRequest): void {
  for (const handler of [...listenHandlers]) {
    handler({ payload: request });
  }
}

function invokeCalls(command: string): unknown[][] {
  return mocks.invoke.mock.calls.filter(([invoked]) => invoked === command);
}

async function flushAsync(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

let queryClient: QueryClient;

/** The bridge reads the app's query client (doctor-report cache sharing). */
function renderBridge(ui: ReactNode = <FlockctlBridge />): void {
  render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  // restoreMocks only restores vi.spyOn spies; vi.fn() mocks keep their call
  // history across tests unless cleared explicitly.
  vi.clearAllMocks();
  window.__TAURI_INTERNALS__ = {};
  localStorage.clear();
  listenHandlers = [];
  queryClient = new QueryClient();
  __resetFlockctlLifecycleForTests();

  mocks.listen.mockImplementation((_event: string, handler: RequestHandler) => {
    listenHandlers.push(handler);
    return Promise.resolve(() => {
      listenHandlers = listenHandlers.filter(
        (registered) => registered !== handler,
      );
    });
  });
  mocks.invoke.mockImplementation(async (command: string) => {
    switch (command) {
      case "plugin:flockctl|start":
        return { port: 43210 };
      default:
        return undefined;
    }
  });
  mocks.dispatchCommand.mockResolvedValue(undefined);
});

afterEach(async () => {
  // Unmount now (instead of relying on RTL auto-cleanup ordering) and let the
  // lifecycle reconciler converge on the unmount's desired=false before
  // resetting, so no in-flight stop/start leaks into the next test.
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  __resetFlockctlLifecycleForTests();
  window.__TAURI_INTERNALS__ = undefined;
});

describe("FlockctlBridge lifecycle", () => {
  it("starts exactly once under a StrictMode double-mount", async () => {
    renderBridge(
      <StrictMode>
        <FlockctlBridge />
      </StrictMode>,
    );
    await flushAsync();

    expect(invokeCalls("plugin:flockctl|start")).toHaveLength(1);
    expect(invokeCalls("plugin:flockctl|stop")).toHaveLength(0);
  });

  it("stops a partially started broker when timeout registration fails", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.invoke.mockImplementation(async (command: string) => {
      if (command === "plugin:flockctl|start") {
        return { port: 43210 };
      }
      if (command === "plugin:flockctl|set_timeouts") {
        throw new Error("failed to register timeouts");
      }
      return undefined;
    });

    renderBridge();
    await flushAsync();
    await flushAsync();

    expect(invokeCalls("plugin:flockctl|start")).toHaveLength(1);
    expect(invokeCalls("plugin:flockctl|set_timeouts")).toHaveLength(1);
    expect(invokeCalls("plugin:flockctl|stop")).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledWith(
      "[flockctl] failed to start broker",
      expect.any(Error),
    );
  });
});

describe("FlockctlBridge request handling", () => {
  it("dispatches a bridge request and submits an ok result", async () => {
    renderBridge();
    await flushAsync();
    mocks.dispatchCommand.mockResolvedValue({ projects: [] });

    emitRequest({
      id: "req-1",
      command: "projects",
      args: { action: "list" },
      principal: { kind: "operator" },
      timeoutMs: 30_000,
    });
    await flushAsync();

    // Every call that came in over the broker says so: a command tells a
    // caller of the CLI from the app dispatching the same command itself.
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(
      "projects",
      { action: "list" },
      expect.objectContaining({
        deadlineMs: expect.any(Number),
        viaBroker: true,
      }),
    );
    expect(mocks.invoke).toHaveBeenCalledWith("plugin:flockctl|submit_result", {
      result: { id: "req-1", ok: true, data: { projects: [] } },
    });
  });

  it("derives the dispatch deadline from the request's broker-resolved timeoutMs", async () => {
    // A request `timeout_ms` override changes the broker's timeout; the
    // renderer deadline must follow it, not the static per-command value.
    const now = 1_750_000_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.dispatchCommand.mockResolvedValue({ ok: true });

    await handleFlockctlRequest({
      id: "req-deadline",
      command: "sessions",
      args: { action: "create", prompt: "hi" },
      principal: { kind: "operator" },
      timeoutMs: 5_000,
    });

    expect(mocks.dispatchCommand).toHaveBeenCalledWith(
      "sessions",
      { action: "create", prompt: "hi" },
      expect.objectContaining({ deadlineMs: now + 5_000, viaBroker: true }),
    );
    nowSpy.mockRestore();
  });

  it("forwards the required principal and correlation id", async () => {
    mocks.dispatchCommand.mockResolvedValue({ ok: true });

    await handleFlockctlRequest({
      id: "req-actor",
      command: "sessions",
      args: { action: "create", prompt: "hi" },
      principal: { kind: "agent", sessionId: "20260830_7" },
      timeoutMs: 5_000,
    });
    expect(mocks.dispatchCommand).toHaveBeenCalledWith(
      "sessions",
      { action: "create", prompt: "hi" },
      expect.objectContaining({
        principal: { kind: "agent", sessionId: "20260830_7" },
      }),
    );

    mocks.dispatchCommand.mockClear();
    await handleFlockctlRequest({
      id: "req-anon",
      command: "sessions",
      args: { action: "create", prompt: "hi" },
      principal: { kind: "operator" },
      timeoutMs: 5_000,
    });
    const ctx = mocks.dispatchCommand.mock.calls[0]?.[2] as
      | Record<string, unknown>
      | undefined;
    expect(ctx && "actor" in ctx).toBe(false);
  });

  it("maps a CommandError to ok:false with its stable code", async () => {
    renderBridge();
    await flushAsync();
    mocks.dispatchCommand.mockRejectedValue(
      new CommandError("target_session_running", "Cannot archive this session"),
    );

    emitRequest({
      id: "req-2",
      command: "sessions",
      args: { action: "archive", session_id: "other" },
      principal: { kind: "operator" },
      timeoutMs: 60_000,
    });
    await flushAsync();

    expect(mocks.invoke).toHaveBeenCalledWith("plugin:flockctl|submit_result", {
      result: {
        id: "req-2",
        ok: false,
        error: {
          code: "target_session_running",
          message: "Cannot archive this session",
        },
      },
    });
  });
});
