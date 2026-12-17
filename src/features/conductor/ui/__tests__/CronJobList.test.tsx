import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/cron/cronApi", () => ({
  runCronCommand: vi.fn(),
  cancelCronCommand: vi.fn().mockResolvedValue(true),
}));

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
    stopCronSchedulerForTests();
    resetCronStoreForTests();
  });

  it("renders scheduled cron jobs in the Jobs timeline with working Pause/Resume, Detail, and Stop controls", async () => {
    const user = userEvent.setup();
    const job = createCronJob({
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

    // Resume -> active again
    await user.click(screen.getByTestId("cron-job-toggle-pause"));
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
});
