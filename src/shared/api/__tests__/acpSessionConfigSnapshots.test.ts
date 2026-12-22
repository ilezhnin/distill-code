import { afterEach, describe, expect, it } from "vitest";

import { useProviderModelCacheStore } from "@/features/providers/stores/providerModelCacheStore";
import { readSessionConfigOptionsSnapshots } from "../acpSessionConfigSnapshots";

it("keeps Antigravity's model family and thinking level as separate ACP choices", () => {
  const model = {
    id: "model",
    category: "model",
    type: "select",
    currentValue: "example-family",
    options: [{ value: "example-family", name: "Example family" }],
  };
  const thought = {
    id: "thought_level",
    category: "thought_level",
    type: "select",
    currentValue: "low",
    options: [
      { value: "low", name: "Low" },
      { value: "high", name: "High" },
    ],
  };
  const legacy = { currentModelId: "example-family-low" };
  expect(
    readSessionConfigOptionsSnapshots({
      models: legacy,
      configOptions: [model, thought],
    }),
  ).toMatchObject({
    model: { modelId: "example-family", modelName: "Example family" },
    reasoningEffort: {
      configId: "thought_level",
      currentValue: "low",
      options: [
        { id: "low", name: "Low" },
        { id: "high", name: "High" },
      ],
    },
  });
  expect(
    readSessionConfigOptionsSnapshots({
      models: legacy,
      configOptions: [model],
    }).reasoningEffort,
  ).toBeNull();
});

describe("a replayed model snapshot with an effort folded into the model id", () => {
  // What an older host recorded in `session_events`, replayed verbatim on
  // session/load: the effort glued onto the model id, in the options as well.
  const replayedFoldedSnapshot = {
    configOptions: [
      {
        id: "model",
        category: "model",
        kind: {
          type: "select",
          currentValue: "gpt-5.6-sol[low]",
          options: [
            { value: "gpt-5.6-sol[low]", name: "GPT-5.6 Sol (low)" },
            { value: "gpt-5.6-sol[high]", name: "GPT-5.6 Sol (high)" },
          ],
        },
      },
    ],
  };

  function seedInventory(modelIds: string[]): void {
    useProviderModelCacheStore.setState({
      providers: new Map([
        [
          "codex-acp",
          {
            providerId: "codex-acp",
            models: modelIds.map((id) => ({ id, name: id })),
            fetchedAt: Date.now(),
          },
        ],
      ]),
    });
  }

  afterEach(() => {
    useProviderModelCacheStore.setState({ providers: new Map() });
  });

  it("is read as the base model when the inventory lists the base", () => {
    seedInventory(["gpt-5.6-sol", "gpt-5.6-luna", "gpt-6.3-astra"]);

    expect(
      readSessionConfigOptionsSnapshots(replayedFoldedSnapshot).model,
    ).toEqual({ modelId: "gpt-5.6-sol", modelName: "gpt-5.6-sol" });

    expect(
      readSessionConfigOptionsSnapshots({
        configOptions: [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: "gpt-6.3-astra[persistent]",
            options: [
              {
                value: "gpt-6.3-astra[persistent]",
                name: "6.3 Astra (persistent)",
              },
            ],
          },
          {
            id: "reasoning_effort",
            category: "thought_level",
            type: "select",
            currentValue: "persistent",
            options: [
              { value: "high", name: "High" },
              {
                value: "persistent",
                name: "Persistent",
                description: "Keep working on long-running tasks",
              },
            ],
          },
        ],
      }),
    ).toEqual({
      model: {
        modelId: "gpt-6.3-astra",
        modelName: "gpt-6.3-astra",
      },
      reasoningEffort: {
        configId: "reasoning_effort",
        currentValue: "persistent",
        options: [
          { id: "high", name: "High" },
          {
            id: "persistent",
            name: "Persistent",
            description: "Keep working on long-running tasks",
          },
        ],
      },
      fastMode: null,
    });
  });

  it("is kept verbatim when no authoritative inventory lists the base", () => {
    expect(
      readSessionConfigOptionsSnapshots(replayedFoldedSnapshot).model,
    ).toEqual({ modelId: "gpt-5.6-sol[low]", modelName: "GPT-5.6 Sol (low)" });
  });

  it("is kept verbatim when the inventory lists the bracketed id as a model of its own", () => {
    seedInventory(["gpt-5.6-sol", "gpt-5.6-sol[low]"]);

    expect(
      readSessionConfigOptionsSnapshots(replayedFoldedSnapshot).model?.modelId,
    ).toBe("gpt-5.6-sol[low]");
  });
});

describe("fast mode config option parsing", () => {
  it("retains Codex speed tiers and rejects a selection outside the live menu", () => {
    const read = (currentValue: string, ids: string[]) =>
      readSessionConfigOptionsSnapshots({
        configOptions: [
          {
            id: "fast-mode",
            name: "Speed",
            category: "speed",
            type: "select",
            currentValue,
            options: ids.map((value) => ({ value })),
          },
        ],
      }).fastMode;
    const options = ["off", "fast", "ultrafast"];
    for (const currentValue of options) {
      expect(read(currentValue, options)).toEqual({
        configId: "fast-mode",
        name: "Speed",
        kind: "select",
        enabled: currentValue !== "off",
        speed: { currentValue, options },
      });
    }
    expect(read("fast", ["off", "ultrafast"])).toBeNull();
    expect(read("off", ["off", "ultrafast"])?.speed?.options).toEqual([
      "off",
      "ultrafast",
    ]);
  });

  it("recognises fast and fast-mode under the speed category and ignores ultrafast-mode", () => {
    const codex = readSessionConfigOptionsSnapshots({
      configOptions: [
        {
          id: "ultrafast-mode",
          name: "Ultrafast",
          category: "speed",
          type: "select",
          currentValue: "on",
          options: [
            { value: "off", name: "Off" },
            { value: "on", name: "On" },
          ],
        },
        {
          id: "fast-mode",
          name: "Fast",
          category: "speed",
          type: "select",
          currentValue: "off",
          options: [
            { value: "off", name: "Off" },
            { value: "on", name: "On" },
          ],
        },
      ],
    });
    expect(codex.fastMode).toEqual({
      configId: "fast-mode",
      name: "Fast",
      enabled: false,
      kind: "select",
    });

    const onlyUltrafast = readSessionConfigOptionsSnapshots({
      configOptions: [
        {
          id: "ultrafast-mode",
          name: "Ultrafast",
          category: "speed",
          type: "select",
          currentValue: "off",
          options: [
            { value: "off", name: "Off" },
            { value: "on", name: "On" },
          ],
        },
      ],
    });
    expect(onlyUltrafast.fastMode).toBeNull();
  });

  it("ignores Claude Code's ultracode model_config toggle and still reads fast", () => {
    const claudeWithoutFast = readSessionConfigOptionsSnapshots({
      configOptions: [
        {
          id: "ultracode",
          name: "Ultracode",
          category: "model_config",
          type: "select",
          currentValue: "off",
          options: [
            { value: "on", name: "On" },
            { value: "off", name: "Off" },
          ],
        },
      ],
    });
    expect(claudeWithoutFast.fastMode).toBeNull();

    const claudeWithBoth = readSessionConfigOptionsSnapshots({
      configOptions: [
        {
          id: "ultracode",
          name: "Ultracode",
          category: "model_config",
          type: "select",
          currentValue: "off",
          options: [
            { value: "on", name: "On" },
            { value: "off", name: "Off" },
          ],
        },
        {
          id: "fast",
          name: "Fast Mode",
          category: "speed",
          type: "select",
          currentValue: "on",
          options: [
            { value: "off", name: "Off" },
            { value: "on", name: "On" },
          ],
        },
      ],
    });
    expect(claudeWithBoth.fastMode).toEqual({
      configId: "fast",
      name: "Fast Mode",
      enabled: true,
      kind: "select",
    });

    const shadowedByLegacyModelConfig = readSessionConfigOptionsSnapshots({
      configOptions: [
        {
          id: "other_toggle",
          name: "Other Toggle",
          category: "model_config",
          type: "boolean",
          currentValue: false,
        },
        {
          id: "fast",
          name: "Fast Mode",
          category: "speed",
          type: "select",
          currentValue: "on",
          options: [
            { value: "off", name: "Off" },
            { value: "on", name: "On" },
          ],
        },
      ],
    });
    expect(shadowedByLegacyModelConfig.fastMode).toEqual({
      configId: "fast",
      name: "Fast Mode",
      enabled: true,
      kind: "select",
    });
  });
});
