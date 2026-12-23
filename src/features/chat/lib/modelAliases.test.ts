import { describe, expect, it } from "vitest";
import type { ModelOption } from "../types";
import { hideAliasTwins, listedModelId } from "./modelAliases";

function row(id: string, name: string, extra: Partial<ModelOption> = {}) {
  return { id, name, providerId: "claude-acp", ...extra } as ModelOption;
}

const ids = (models: ModelOption[]) => models.map((model) => model.id);

describe("model aliases", () => {
  it("keeps one row per model and finds it from every name of the model", () => {
    const models = [
      row("claude-opus-5-6", "Opus 5.6"),
      row("opus[1m]", "Opus 5.6", { aliasOf: "claude-opus-5-6" }),
      row("opus", "Opus 5.6", { aliasOf: "opus[1m]" }),
      row("default", "Opus 5.6"),
      row("sonnet", "Sonnet 5.6"),
    ];

    expect(ids(hideAliasTwins(models))).toEqual(["claude-opus-5-6", "sonnet"]);
    for (const model of models.slice(0, 4)) {
      expect(listedModelId(models, model.id, "claude-acp")).toBe(
        "claude-opus-5-6",
      );
    }
    expect(listedModelId(models, "sonnet")).toBe("sonnet");
  });

  it("keeps an alias whose model is not listed", () => {
    const models = [
      row("opus", "Opus 5.6", { aliasOf: "claude-opus-5-6" }),
      row("default", "Fable 5.2"),
    ];

    expect(hideAliasTwins(models)).toEqual(models);
    expect(listedModelId(models, "opus")).toBe("opus");
  });

  it("does not stand another account's model in for this account's alias", () => {
    const models = [
      row("opus", "Opus 5.6", { aliasOf: "claude-opus-5-6" }),
      row("claude-opus-5-6", "Opus 5.6", { accountId: "second-account" }),
    ];

    expect(hideAliasTwins(models)).toEqual(models);
    expect(listedModelId(models, "opus")).toBe("opus");
  });

  it("keeps rows that name each other and leaves an unlisted id alone", () => {
    const models = [
      row("a", "Model A", { aliasOf: "b" }),
      row("b", "Model A", { aliasOf: "a" }),
    ];

    expect(hideAliasTwins(models)).toEqual(models);
    expect(listedModelId(models, "gone")).toBe("gone");
    expect(listedModelId(models, null)).toBeNull();
  });
});
