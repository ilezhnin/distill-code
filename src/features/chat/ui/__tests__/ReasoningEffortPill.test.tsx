import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ChatSessionReasoningEffortConfig } from "../../stores/chatSessionStore";
import { ReasoningEffortPill } from "../ReasoningEffortPill";

afterEach(() => {
  cleanup();
});

/** Opus 4.6's menu: no xhigh. */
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

async function openPill(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /Reasoning effort/ }));
  return screen.findByRole("radiogroup", { name: "Reasoning effort" });
}

describe("ReasoningEffortPill", () => {
  it("names the stop the model runs at and hands a chosen stop's own id to onSelect", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<ReasoningEffortPill config={opus46Effort} onSelect={onSelect} />);

    expect(
      screen.getByRole("button", { name: "Reasoning effort: High" }),
    ).toBeInTheDocument();
    await openPill(user);
    expect(screen.getByRole("radio", { name: "High" })).toBeChecked();

    await user.click(screen.getByRole("radio", { name: "Max" }));

    expect(onSelect).toHaveBeenCalledWith("max");
  });

  it("keeps Codex Persistent out of the Faster-to-Smarter stop track and exposes it as a separate switch", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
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
    const { rerender } = render(
      <ReasoningEffortPill config={astraEffort} onSelect={onSelect} />,
    );

    await openPill(user);
    expect(
      screen
        .getAllByRole("radio")
        .map((radio) => radio.getAttribute("aria-label")),
    ).toEqual(["Low", "Medium", "High", "Xhigh", "Max", "Ultra"]);
    expect(
      screen.getByText("Keep working on long-running tasks"),
    ).toBeInTheDocument();

    const persistentSwitch = screen.getByRole("switch", { name: "Persistent" });
    expect(persistentSwitch).not.toBeChecked();
    await user.click(persistentSwitch);
    expect(onSelect).toHaveBeenCalledWith("persistent");

    onSelect.mockClear();
    rerender(
      <ReasoningEffortPill
        config={{ ...astraEffort, currentValue: "persistent" }}
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole("switch", { name: "Persistent" })).toBeChecked();
    for (const radio of screen.getAllByRole("radio")) {
      expect(radio).not.toBeChecked();
    }

    await user.click(screen.getByRole("radio", { name: "Xhigh" }));
    expect(onSelect).toHaveBeenCalledWith("xhigh");
  });
});
