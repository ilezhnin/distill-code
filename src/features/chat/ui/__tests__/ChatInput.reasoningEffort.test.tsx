import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { ChatInput } from "../ChatInput";

vi.mock("@/features/providers/hooks/useAgentProviderStatus", () => ({
  useAgentProviderStatus: () => ({
    readyAgentIds: new Set(["claude-acp", "zai-acp", "kimi-acp"]),
    agentReadiness: new Map(),
    refresh: vi.fn(),
  }),
}));
vi.mock("@/features/providers/hooks/useAccountModels", () => ({
  useAccountModels: () => ({ models: null, loading: false, error: null }),
}));

afterEach(cleanup);

it.each([
  "zai-acp",
  "kimi-acp",
  "codex-acp",
])("does not expose Claude's synthetic effort for %s, even when already armed", async (harnessId) => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const setArmed = vi.fn();
  render(
    <ChatInput
      composerActions={{ onSend: vi.fn() }}
      agentModelPicker={{ selectedProvider: harnessId }}
      reasoningEffort={{
        config: {
          configId: "effort",
          currentValue: "max",
          options: [
            { id: "low", name: "Low" },
            { id: "high", name: "High" },
            { id: "max", name: "Max" },
          ],
        },
        onChange,
        ultracode: { armed: true, setArmed },
      }}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Reasoning effort: Max" }),
  );
  expect(screen.queryByText("Ultracode")).not.toBeInTheDocument();
  expect(
    screen
      .getAllByRole("menuitemradio")
      .map((item) => item.getAttribute("data-effort-id")),
  ).toEqual(["low", "high", "max"]);
  await user.click(screen.getByRole("menuitemradio", { name: /High/ }));
  expect(onChange).toHaveBeenCalledWith("high");
  expect(setArmed).not.toHaveBeenCalled();
});

it("keeps Ultracode on Claude and removes it immediately when switching to GLM", async () => {
  const user = userEvent.setup();
  const reasoningEffort = {
    config: {
      configId: "effort",
      currentValue: "high",
      options: [
        { id: "high", name: "High" },
        { id: "max", name: "Max" },
      ],
    },
    onChange: vi.fn(),
    ultracode: { armed: false, setArmed: vi.fn() },
  };
  const props = { composerActions: { onSend: vi.fn() }, reasoningEffort };
  const { rerender } = render(
    <ChatInput
      {...props}
      agentModelPicker={{ selectedProvider: "claude-acp" }}
    />,
  );
  await user.click(
    screen.getByRole("button", { name: "Reasoning effort: High" }),
  );
  await user.click(screen.getByRole("menuitemradio", { name: /Ultracode/ }));
  expect(reasoningEffort.onChange).toHaveBeenCalledWith("max");
  expect(reasoningEffort.ultracode.setArmed).toHaveBeenCalledWith(true);
  rerender(
    <ChatInput {...props} agentModelPicker={{ selectedProvider: "zai-acp" }} />,
  );
  expect(screen.queryByText("Ultracode")).not.toBeInTheDocument();
});

it("places Codex Persistent as the final reasoning stop with no separate Persistent toolbar button", async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const astraOptions = [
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
  ];

  const { rerender } = render(
    <ChatInput
      composerActions={{ onSend: vi.fn() }}
      agentModelPicker={{ selectedProvider: "codex-acp" }}
      reasoningEffort={{
        config: {
          configId: "reasoning_effort",
          currentValue: "xhigh",
          options: astraOptions,
        },
        onChange,
      }}
    />,
  );

  expect(
    screen.getByRole("button", { name: "Reasoning effort: Extra high" }),
  ).toHaveTextContent("Extra high");
  expect(
    screen.queryByRole("button", { name: "Persistent" }),
  ).not.toBeInTheDocument();

  await user.click(
    screen.getByRole("button", { name: "Reasoning effort: Extra high" }),
  );
  const items = screen.getAllByRole("menuitemradio");
  expect(items.at(-1)?.getAttribute("data-effort-id")).toBe("persistent");
  await user.click(screen.getByRole("menuitemradio", { name: /Persistent/ }));
  expect(onChange).toHaveBeenCalledWith("persistent");

  onChange.mockClear();
  rerender(
    <ChatInput
      composerActions={{ onSend: vi.fn() }}
      agentModelPicker={{ selectedProvider: "codex-acp" }}
      reasoningEffort={{
        config: {
          configId: "reasoning_effort",
          currentValue: "persistent",
          options: astraOptions,
        },
        onChange,
      }}
    />,
  );

  expect(
    screen.getByRole("button", { name: "Reasoning effort: Persistent" }),
  ).toHaveTextContent("Persistent");

  await user.click(
    screen.getByRole("button", { name: "Reasoning effort: Persistent" }),
  );
  await user.click(screen.getByRole("menuitemradio", { name: /Extra high/ }));
  expect(onChange).toHaveBeenCalledWith("xhigh");
});
