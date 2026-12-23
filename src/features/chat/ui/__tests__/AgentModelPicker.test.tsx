import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { getCuratedAgentProviders } from "@/features/providers/curatedProviders";
import { providerModelOptionsFromInventory } from "@/features/providers/stores/providerModelCacheStore";
import type {
  AgentPickerOption,
  ChatInputFastMode,
  ModelOption,
} from "../../types";
import { AgentModelPicker } from "../AgentModelPicker";
import {
  CLAUDE_PROVIDER_ID,
  CODEX_PROVIDER_ID,
  claudeModels,
  modelRow,
  modelRowLabels,
  moreModelsRow,
} from "./modelPickerFixtures";

afterEach(() => {
  cleanup();
});

/** Folded effort suffixes the model id must never carry again. */
const FOLDED_EFFORT_SUFFIX =
  /\[(minimal|low|medium|high|xhigh|max|ultra|persistent)\]$/;

interface HarnessProps {
  models: ModelOption[];
  providerId?: string;
  initialModelId: string | null;
  onModelChange?: (modelId: string) => void;
  fastMode?: ChatInputFastMode;
  runActive?: boolean;
  agents?: AgentPickerOption[];
  providerColumnMode?: "visible" | "gated";
}

/** Stands in for a composer: a pick becomes the current model. */
function PickerHarness({
  models,
  providerId = CLAUDE_PROVIDER_ID,
  initialModelId,
  onModelChange,
  fastMode,
  runActive,
  agents,
  providerColumnMode = "gated",
}: HarnessProps) {
  const [modelId, setModelId] = useState(initialModelId);
  return (
    <AgentModelPicker
      agents={agents ?? [{ id: providerId, label: "Agent" }]}
      selectedAgentId={providerId}
      onAgentChange={() => {}}
      currentModelId={modelId}
      currentModelProviderId={providerId}
      availableModels={models}
      onModelChange={(nextModelId) => {
        onModelChange?.(nextModelId);
        setModelId(nextModelId);
      }}
      fastMode={fastMode}
      runActive={runActive}
      providerColumnMode={providerColumnMode}
    />
  );
}

function trigger() {
  return screen.getByRole("button", { name: "Choose agent and model" });
}

async function openPicker(user: ReturnType<typeof userEvent.setup>) {
  await user.click(trigger());
  await waitFor(() => {
    expect(document.querySelector('[data-col="model"]')).not.toBeNull();
  });
}

function moreColumnHidden() {
  return (
    document.querySelector('[data-col="more"]')?.getAttribute("data-hidden") ??
    "absent"
  );
}

describe("AgentModelPicker", () => {
  it("selects the model id advertised by the Antigravity CLI account", async () => {
    const user = userEvent.setup();
    const providerId = "antigravity-acp";
    const accountId = "cli-login-antigravity-acp";
    const [model] = providerModelOptionsFromInventory(providerId, [
      {
        id: "example-from-cli",
        name: "Example from CLI",
        accountId,
        efforts: [{ value: "high", name: "High" }],
        capabilitySource: "probed",
      },
    ]);
    const change = vi.fn();
    render(
      <AgentModelPicker
        agents={getCuratedAgentProviders()}
        selectedAgentId={providerId}
        currentModelProviderId={providerId}
        currentModelId={null}
        availableModels={[model]}
        onAgentChange={vi.fn()}
        onModelChange={change}
      />,
    );
    await openPicker(user);
    await user.click(modelRow("model", "Example from CLI"));
    expect(change).toHaveBeenCalledWith(
      "example-from-cli",
      expect.objectContaining({
        providerId,
        providerName: "Google Antigravity",
        accountId,
        efforts: [{ id: "high", name: "High" }],
      }),
    );
  });

  it("shows a read-only preference hint through the existing picker", async () => {
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    const onAgentChange = vi.fn();
    const read = vi.fn(
      async () =>
        ({
          chosen: {
            modelName: "Example Beta",
            modelId: "beta",
            providerId: "codex-acp",
            effort: "high",
            fastMode: false,
          },
          source: "prior",
          reason: "persona_prior",
          request: { prediction: { task: { workClassId: "general" } } },
        }) as import("@/features/benchmarks/lib/executorSelection").ExecutorDecision,
    );
    render(
      <AgentModelPicker
        agents={[{ id: CLAUDE_PROVIDER_ID, label: "Agent" }]}
        selectedAgentId={CLAUDE_PROVIDER_ID}
        currentModelId="default"
        currentModelProviderId={CLAUDE_PROVIDER_ID}
        availableModels={claudeModels}
        onModelChange={onModelChange}
        onAgentChange={onAgentChange}
        readExecutorSuggestion={read}
      />,
    );
    expect(read).not.toHaveBeenCalled();
    await openPicker(user);
    expect(
      await screen.findByText(/Suggested from preferences: Example Beta/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Based on draft and role/)).toBeInTheDocument();
    expect(onModelChange).not.toHaveBeenCalled();
    expect(onAgentChange).not.toHaveBeenCalled();
  });

  it("keeps model controls usable when the local suggestion fails", async () => {
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    render(
      <AgentModelPicker
        agents={[{ id: CLAUDE_PROVIDER_ID, label: "Agent" }]}
        selectedAgentId={CLAUDE_PROVIDER_ID}
        currentModelId="default"
        currentModelProviderId={CLAUDE_PROVIDER_ID}
        availableModels={claudeModels}
        onModelChange={onModelChange}
        onAgentChange={vi.fn()}
        readExecutorSuggestion={async () => {
          throw new Error("unavailable");
        }}
      />,
    );
    await openPicker(user);
    expect(
      await screen.findByText(
        "Model suggestion is unavailable. Your selection is unchanged.",
      ),
    ).toBeInTheDocument();
    expect(onModelChange).not.toHaveBeenCalled();
    await user.click(modelRow("model", "Sonnet 5"));
    expect(onModelChange).toHaveBeenCalledWith(
      "sonnet",
      expect.objectContaining({ id: "sonnet" }),
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it.each([
    "claude-opus-5-6",
    "opus",
    "opus[1m]",
    "default",
  ])("shows Opus 5.6 once, selected, for a chat running it as %s", async (chosenId) => {
    // 12-23: Claude Code lists one model under four ids, and a chat on
    // "opus" showed two "Opus 5.6" rows until the other one was picked.
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    const [template] = claudeModels;
    const opusRow = (id: string, order: number, aliasOf?: string) => ({
      ...template,
      id,
      name: "Opus 5.6",
      order,
      sortOrder: order,
      ...(aliasOf ? { aliasOf } : {}),
    });
    render(
      <PickerHarness
        models={[
          opusRow("claude-opus-5-6", 20),
          opusRow("opus[1m]", 21, "claude-opus-5-6"),
          opusRow("default", 22),
          opusRow("opus", 23, "claude-opus-5-6"),
          claudeModels[3],
        ]}
        initialModelId={chosenId}
        onModelChange={onModelChange}
      />,
    );
    expect(trigger()).toHaveTextContent("Opus 5.6");
    await openPicker(user);

    expect(modelRowLabels("model")).toEqual(["Opus 5.6", "Sonnet 5"]);
    expect(modelRow("model", "Opus 5.6")).toHaveAttribute("data-selected");

    // Choosing the row pins the release, and the list stays as it was.
    await user.click(modelRow("model", "Opus 5.6"));
    expect(onModelChange).toHaveBeenCalledWith("claude-opus-5-6");
    expect(modelRowLabels("model")).toEqual(["Opus 5.6", "Sonnet 5"]);
    expect(modelRow("model", "Opus 5.6")).toHaveAttribute("data-selected");
  });

  it("names a selected Default by the model it runs when that model has no row", async () => {
    // 11-01: Claude Code's Default runs Fable 5.1 and is labelled by it.
    const user = userEvent.setup();
    const models = claudeModels
      .filter((model) => model.id !== "claude-fable-5-1[1m]")
      .map((model) =>
        model.id === "default"
          ? { ...model, name: "Fable 5.1", aliasOf: null }
          : model,
      );
    render(<PickerHarness models={models} initialModelId="default" />);
    await openPicker(user);

    expect(modelRow("model", "Default (Fable 5.1)")).toHaveAttribute(
      "data-selected",
    );
  });

  it("hands onModelChange the row's base id from the main page, More models and search", async () => {
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    render(
      <PickerHarness
        models={claudeModels}
        initialModelId="opus[1m]"
        onModelChange={onModelChange}
      />,
    );
    await openPicker(user);

    await user.click(modelRow("model", "Sonnet 5"));
    await user.click(moreModelsRow() as HTMLButtonElement);
    await user.click(modelRow("more", "Opus 4.8"));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Search models..." }));
    await user.keyboard("4.7");
    await user.click(modelRow("model", "Opus 4.7"));

    expect(onModelChange.mock.calls.map(([modelId]) => modelId)).toEqual([
      "sonnet",
      "claude-opus-4-8",
      "claude-opus-4-7",
    ]);
    for (const [modelId] of onModelChange.mock.calls) {
      expect(modelId).not.toMatch(FOLDED_EFFORT_SUFFIX);
    }
    // A pick from search lands back on the main page.
    expect(moreColumnHidden()).toBe("true");
    expect(moreModelsRow()).toHaveTextContent("Opus 4.7");
  });

  it("drives the fast toggle from the session's live option and asks for the opposite value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <PickerHarness
        models={claudeModels}
        initialModelId="opus[1m]"
        fastMode={{
          config: {
            configId: "fast",
            name: "fast",
            enabled: true,
            kind: "select",
          },
          onChange,
        }}
      />,
    );
    await openPicker(user);

    const toggle = screen.getByRole("switch", { name: "Fast" });
    expect(toggle).toBeChecked();
    await user.click(toggle);

    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("offers exactly the speeds the Codex session advertised", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <PickerHarness
        providerId={CODEX_PROVIDER_ID}
        models={[
          {
            id: "gpt-6.2-sol",
            name: "6.2 Sol",
            providerId: CODEX_PROVIDER_ID,
          },
        ]}
        initialModelId="gpt-6.2-sol"
        fastMode={{
          config: {
            configId: "fast-mode",
            name: "Speed",
            enabled: false,
            kind: "select",
            speed: { currentValue: "off", options: ["off", "ultrafast"] },
          },
          onChange,
        }}
      />,
    );
    await openPicker(user);
    await user.click(
      screen.getByRole("button", { name: /Response speed, Standard/ }),
    );
    expect(screen.queryByRole("menuitemradio", { name: "Fast" })).toBeNull();
    await user.click(screen.getByRole("menuitemradio", { name: "Ultrafast" }));
    expect(onChange).toHaveBeenCalledWith("ultrafast");
  });

  it("disables models that reopen the session while a turn is running", async () => {
    const user = userEvent.setup();
    render(
      <PickerHarness
        models={claudeModels}
        initialModelId="opus[1m]"
        runActive
      />,
    );
    await openPicker(user);

    expect(modelRow("model", "Fable 5.1")).toBeDisabled();
    expect(modelRow("model", "Opus 5")).toBeEnabled();
    expect(modelRow("model", "Sonnet 5")).toBeEnabled();
    await user.click(moreModelsRow() as HTMLButtonElement);
    expect(modelRow("more", "Opus 4.8")).toBeDisabled();
    expect(modelRow("more", "Fable 5")).toBeEnabled();
  });

  it("leaves a running chat on its alias when the selected row is chosen again", async () => {
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    const release = {
      ...claudeModels[0],
      id: "claude-opus-5-6",
      name: "Opus 5.6",
      opensOnModel: true,
    };
    const models = [
      release,
      { ...release, id: "opus", aliasOf: release.id, opensOnModel: false },
    ];
    const { rerender } = render(
      <PickerHarness
        models={models}
        initialModelId="opus"
        onModelChange={onModelChange}
        runActive
      />,
    );
    await openPicker(user);
    await user.click(modelRow("model", "Opus 5.6"));
    expect(onModelChange).not.toHaveBeenCalled();

    rerender(
      <PickerHarness
        models={models}
        initialModelId="opus"
        onModelChange={onModelChange}
      />,
    );
    await user.click(modelRow("model", "Opus 5.6"));
    expect(onModelChange).toHaveBeenCalledWith("claude-opus-5-6");
  });

  it("offers a model another account serves, and holds it back while a turn runs", async () => {
    // Sonnet as only another account of the provider serves it: the same row,
    // naming that account. Choosing it moves the chat there, which the host
    // refuses mid-turn.
    const models = claudeModels.map((model) =>
      model.id === "sonnet" ? { ...model, accountId: "granted" } : model,
    );
    const user = userEvent.setup();
    const onModelChange = vi.fn();
    const { rerender } = render(
      <PickerHarness
        models={models}
        initialModelId="opus[1m]"
        onModelChange={onModelChange}
        runActive
      />,
    );
    await openPicker(user);
    expect(modelRow("model", "Sonnet 5")).toBeDisabled();
    expect(modelRow("model", "Opus 5")).toBeEnabled();

    rerender(
      <PickerHarness
        models={models}
        initialModelId="opus[1m]"
        onModelChange={onModelChange}
      />,
    );
    expect(modelRow("model", "Sonnet 5")).toBeEnabled();
    await user.click(modelRow("model", "Sonnet 5") as HTMLButtonElement);
    expect(onModelChange).toHaveBeenCalledWith("sonnet");
  });

  it("offers another agent between turns only, and keeps a setup row reachable mid-turn", async () => {
    const user = userEvent.setup();
    const agents: AgentPickerOption[] = [
      { id: CLAUDE_PROVIDER_ID, label: "Claude Code" },
      { id: CODEX_PROVIDER_ID, label: "Codex" },
      {
        id: "grok-acp",
        label: "Grok",
        readiness: "not_ready",
        setupAction: "connect",
      },
    ];
    const agentRow = (label: string) =>
      Array.from(
        document.querySelectorAll<HTMLButtonElement>(
          '[data-col="agent"] button[data-picker-nav-item]',
        ),
      ).find((row) => row.textContent?.includes(label));

    const { unmount } = render(
      <PickerHarness
        models={claudeModels}
        initialModelId="opus[1m]"
        providerColumnMode="visible"
        agents={agents}
        runActive
      />,
    );
    await openPicker(user);
    expect(agentRow("Codex")).toBeDisabled();
    expect(agentRow("Claude Code")).toBeEnabled();
    expect(agentRow("Grok")).toBeEnabled();
    unmount();

    render(
      <PickerHarness
        models={claudeModels}
        initialModelId="opus[1m]"
        providerColumnMode="visible"
        agents={agents}
      />,
    );
    await openPicker(user);
    expect(agentRow("Codex")).toBeEnabled();
  });
});
