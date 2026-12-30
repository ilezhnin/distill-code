import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(import("@/features/cron/cronApi"), async (original) => ({
  ...(await original()),
  approveCronCommand: vi.fn().mockResolvedValue(undefined),
  cronCommandApproved: vi.fn().mockResolvedValue(true),
  runCronCommand: vi.fn(),
  cancelCronCommand: vi.fn().mockResolvedValue(true),
}));

import { approveCronCommand, commandApproval } from "@/features/cron/cronApi";
import {
  createCronJob,
  stopCronSchedulerForTests,
} from "@/features/cron/cronRuntime";
import {
  getCronJob,
  resetCronStoreForTests,
  useCronStore,
} from "@/features/cron/cronStore";
import { TooltipProvider } from "@/shared/ui/tooltip";
import { BrigadeWaitIndicator } from "../BrigadeWaitIndicator";

function renderWithCron() {
  function Harness() {
    const jobsById = useCronStore((state) => state.jobsById);
    const cronJobs = Object.values(jobsById);
    return (
      <TooltipProvider>
        <BrigadeWaitIndicator
          chatState="idle"
          nodes={[]}
          cronJobs={cronJobs}
          sessionId="owner-1"
        />
      </TooltipProvider>
    );
  }
  return render(<Harness />);
}

describe("CronJobList in BrigadeWaitIndicator", () => {
  beforeEach(() => {
    vi.mocked(approveCronCommand).mockClear();
    stopCronSchedulerForTests();
    resetCronStoreForTests();
  });

  it("renders scheduled cron jobs in the Jobs timeline with working Pause/Resume, Detail, and Stop controls", async () => {
    const user = userEvent.setup();
    const job = await createCronJob({
      name: "Session archiver (30 min)",
      ownerSessionId: "owner-1",
      schedule: "*/30 * * * *",
      mode: "command",
      command: "pwsh -File archive.ps1",
    });

    renderWithCron();

    expect(screen.getByTestId("monitor-job-toggle")).toHaveTextContent(
      /1 scheduled job/i,
    );
    expect(screen.getByTestId("cron-job-row")).toHaveAttribute(
      "data-cron-status",
      "active",
    );

    // Pause -> keeps row visible as paused
    await user.click(screen.getByTestId("cron-job-toggle-pause"));
    expect(getCronJob(job.id)?.status).toBe("paused");
    expect(screen.getByTestId("cron-job-row")).toHaveAttribute(
      "data-cron-status",
      "paused",
    );

    // Resume requires a fresh approval for the same job.
    await user.click(screen.getByTestId("cron-job-toggle-pause"));
    expect(vi.mocked(approveCronCommand).mock.calls).toEqual([
      [commandApproval(job), undefined],
      [commandApproval(job), undefined],
    ]);
    expect(getCronJob(job.id)?.status).toBe("active");

    // Click job title -> opens detail drawer
    await user.click(
      screen.getByRole("button", { name: "Session archiver (30 min)" }),
    );
    expect(screen.getByTestId("cron-job-detail")).toHaveTextContent(
      "pwsh -File archive.ps1",
    );

    // Stop -> cancels and removes from active Jobs timeline
    await user.click(screen.getByTestId("cron-job-stop"));
    expect(getCronJob(job.id)?.status).toBe("stopped");
    expect(screen.queryByTestId("cron-job-row")).toBeNull();
  });

  it("keeps a refused resume paused, shows the reason and allows a retry", async () => {
    const user = userEvent.setup();
    const job = await createCronJob({
      name: "Archive",
      ownerSessionId: "owner-1",
      schedule: "30m",
      mode: "command",
      command: "pwsh -File archive.ps1",
    });
    renderWithCron();
    const toggle = screen.getByTestId("cron-job-toggle-pause");
    await user.click(toggle);
    let refuse!: (reason: string) => void;
    vi.mocked(approveCronCommand).mockReturnValueOnce(
      new Promise((_, reject) => {
        refuse = reject;
      }),
    );
    await user.click(toggle);
    expect(toggle).toBeDisabled();
    await act(async () => refuse("Approval refused"));
    expect(toggle).toBeEnabled();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Approval refused",
    );
    expect(getCronJob(job.id)).toMatchObject({
      status: "paused",
      nextRunAt: null,
    });
    await user.click(toggle);
    expect(getCronJob(job.id)?.status).toBe("active");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("identifies built-in child chat archiving without a script or agent prompt", async () => {
    const user = userEvent.setup();
    await createCronJob({
      name: "Cleanup",
      ownerSessionId: "owner-1",
      schedule: "30m",
      mode: "cleanup",
    });

    renderWithCron();
    await user.click(
      screen.getByRole("button", { name: "Archive finished child chats" }),
    );
    const detail = screen.getByTestId("cron-job-detail");
    expect(detail).toHaveTextContent("Archive finished child chats");
    expect(detail).toHaveTextContent("30m · auto-archive");
    expect(detail).not.toHaveTextContent(/script|agent/);
    expect(detail.querySelector("p")).toBeNull();
  });

  it("displays historical cron activations beyond 5 minutes and lets you inspect any run pill", async () => {
    const user = userEvent.setup();
    const now = Date.now();
    const minute = 60_000;
    const job = await createCronJob({
      name: "Archive finished child sessions",
      ownerSessionId: "owner-1",
      schedule: "*/15 * * * *",
      mode: "command",
      command: "python archive_finished_children.py",
    });

    const runs = Array.from({ length: 12 }, (_, index) => {
      // Latest run was 14m 30s ago; next run is 30s from now (matches screenshot).
      const startedAt = now - (14.5 + (11 - index) * 15) * minute;
      return {
        runId: `run-${index + 1}`,
        startedAt,
        endedAt: startedAt + 550,
        state: index === 3 ? ("failed" as const) : ("completed" as const),
        exitCode: index === 3 ? 1 : 0,
        summary: `Run #${index + 1} summary`,
        logPath: `C:/logs/run-${index + 1}.log`,
      };
    });

    useCronStore.setState((state) => ({
      ...state,
      jobsById: {
        ...state.jobsById,
        [job.id]: {
          ...job,
          runCount: 44,
          nextRunAt: now + 30_000,
          runs,
        },
      },
    }));

    renderWithCron();

    const blocks = screen.getAllByTestId("background-task-block");
    expect(blocks).toHaveLength(12);
    // Past pills describe their own activation state/summary, not the "next in" countdown.
    expect(blocks[0]).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Run #1 summary"),
    );
    expect(blocks[0].getAttribute("aria-label")).not.toMatch(/next in/i);

    // Clicking a specific historical activation pill selects and inspects that run.
    await user.click(blocks[3]);
    const detail = screen.getByTestId("cron-job-detail");
    expect(detail).toHaveTextContent("44 runs");
    expect(detail).toHaveTextContent("Run #4 summary");
    expect(blocks[3]).toHaveAttribute("aria-pressed", "true");
  });
});
