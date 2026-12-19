import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChatSessionReasoningEffortConfig } from "../../stores/chatSessionStore";
import { buildEffortStops } from "../../lib/effectiveReasoningEffort";
import { ReasoningEffortPill } from "../ReasoningEffortPill";

afterEach(() => {
  cleanup();
});

const opus46Effort: ChatSessionReasoningEffortConfig = {
  configId: "effort",
  currentValue: "high",
  options: [
    { id: "low", name: "Low" },
    { id: "medium", name: "Medium" },
    { id: "high", name: "High" },
    { id: "max", name: "Max" },
  ],
};

const astraEffort: ChatSessionReasoningEffortConfig = {
  configId: "reasoning_effort",
  currentValue: "high",
  options: [
    { id: "low", name: "Low" },
    { id: "medium", name: "Medium" },
    { id: "high", name: "High" },
    { id: "xhigh", name: "Xhigh" },
    { id: "max", name: "Max" },
    { id: "ultra", name: "Ultra" },
    {
      id: "persistent",
      name: "Persistent",
      description: "Keep working on long-running tasks",
    },
  ],
};

async function openPill(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /Reasoning effort/ }));
  return screen.findByRole("menu");
}

describe("ReasoningEffortPill", () => {
  it("names the active stop with its meter and hands a chosen stop id to onSelect", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<ReasoningEffortPill config={opus46Effort} onSelect={onSelect} />);

    expect(
      screen.getByRole("button", { name: "Reasoning effort: High" }),
    ).toBeInTheDocument();

    await openPill(user);
    expect(screen.getByRole("menuitemradio", { name: /High/ })).toHaveAttribute(
      "aria-checked",
      "true",
    );

    await user.click(screen.getByRole("menuitemradio", { name: /Max/ }));
    expect(onSelect).toHaveBeenCalledWith("max");
  });

  it("places Codex Persistent as the final top-tier stop in the dropdown instead of a separate switch", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { rerender } = render(
      <ReasoningEffortPill config={astraEffort} onSelect={onSelect} />,
    );

    await openPill(user);
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.getAttribute("data-effort-id"))).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
      "ultra",
      "persistent",
    ]);
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(screen.getByText("Extra high")).toBeInTheDocument();
    expect(
      screen.getByText("Keep working on long-running tasks"),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("menuitemradio", { name: /Persistent/ }));
    expect(onSelect).toHaveBeenCalledWith("persistent");

    onSelect.mockClear();
    rerender(
      <ReasoningEffortPill
        config={{ ...astraEffort, currentValue: "persistent" }}
        onSelect={onSelect}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Reasoning effort: Persistent" }),
    ).toBeInTheDocument();

    await openPill(user);
    expect(
      screen.getByRole("menuitemradio", { name: /Persistent/ }),
    ).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("menuitemradio", { name: /Extra high/ }));
    expect(onSelect).toHaveBeenCalledWith("xhigh");
  });

  it("ignores re-selecting the active stop and supports digit shortcuts 1..N", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<ReasoningEffortPill config={opus46Effort} onSelect={onSelect} />);

    await openPill(user);
    await user.click(screen.getByRole("menuitemradio", { name: /High/ }));
    expect(onSelect).not.toHaveBeenCalled();

    await openPill(user);
    await user.keyboard("4");
    expect(onSelect).toHaveBeenCalledWith("max");
  });

  it("stays visible and selectable when a model offers one standard stop plus persistent", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ReasoningEffortPill
        config={{
          configId: "reasoning_effort",
          currentValue: "high",
          options: [
            { id: "high", name: "High" },
            { id: "persistent", name: "Persistent" },
          ],
        }}
        onSelect={onSelect}
      />,
    );

    await openPill(user);
    await user.click(screen.getByRole("menuitemradio", { name: /Persistent/ }));
    expect(onSelect).toHaveBeenCalledWith("persistent");
  });

  it("orders persistent last even when the bridge lists persistent before ultra", () => {
    const stops = buildEffortStops({
      configId: "reasoning_effort",
      currentValue: "high",
      options: [
        { id: "persistent", name: "Persistent" },
        { id: "low", name: "Low" },
        { id: "ultra", name: "Ultra" },
        { id: "high", name: "High" },
      ],
    });
    expect(stops.map((stop) => stop.id)).toEqual([
      "low",
      "high",
      "ultra",
      "persistent",
    ]);
    expect(stops[2].topTier).toBe(true);
    expect(stops[3].isPersistent).toBe(true);
  });
});
