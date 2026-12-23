import type { ModelOption } from "../types";

/**
 * Ids a harness lists for "whatever the CLI resolves this to right now"
 * rather than for one model: Claude Code's "default", and "current".
 */
const MODEL_ALIAS_IDS = new Set(["current", "default"]);

export function isModelAlias(modelId?: string | null): boolean {
  return modelId != null && MODEL_ALIAS_IDS.has(modelId);
}

function rowLabel(model: ModelOption): string {
  return (model.displayName ?? model.name).trim().toLowerCase();
}

/** The model a row is another name for, when the harness says so. */
function aliasTarget(model: ModelOption): string | undefined {
  const target = model.aliasOf?.trim();
  return target ? target : undefined;
}

function isAliasRow(model: ModelOption): boolean {
  return aliasTarget(model) != null || isModelAlias(model.id);
}

/**
 * The row an alias row is another name for. The pairing is the harness's own
 * `aliasOf` where it states one; labels are compared only for a moving alias
 * nothing pairs ("default" named by the model it runs today).
 *
 * A model only another account serves is no twin: choosing it moves the chat
 * to that account, which the alias does not.
 */
function aliasTwin(
  model: ModelOption,
  models: readonly ModelOption[],
): ModelOption | undefined {
  if (!isAliasRow(model)) {
    return undefined;
  }
  const target = aliasTarget(model);
  return models.find(
    (candidate) =>
      candidate.id !== model.id &&
      (target
        ? candidate.id === target
        : !isAliasRow(candidate) && rowLabel(candidate) === rowLabel(model)) &&
      (candidate.accountId == null || candidate.accountId === model.accountId),
  );
}

/** The listed row that stands for `model`: itself unless it is an alias. */
function standingRow(
  model: ModelOption,
  models: readonly ModelOption[],
): ModelOption {
  const seen = new Set([model.id]);
  let row = model;
  for (;;) {
    const twin = aliasTwin(row, models);
    if (!twin) {
      return row;
    }
    if (seen.has(twin.id)) {
      // Rows that name each other: none of them is the model's own.
      return model;
    }
    seen.add(twin.id);
    row = twin;
  }
}

/**
 * One row per model: an alias is dropped when the model it names is listed.
 *
 * Claude Code lists Opus 5.6 as "claude-opus-5-6", "opus", "opus[1m]" and
 * "default". A chat may run on any of them, and the inventory keeps every id,
 * but a menu that shows two of them shows the same model twice. Find the row
 * of a running selection with `listedModelId`.
 */
export function hideAliasTwins(models: ModelOption[]): ModelOption[] {
  return models.filter((model) => standingRow(model, models) === model);
}

/**
 * The id of the row that stands for `modelId` in `hideAliasTwins(models)`: a
 * chat on "opus" is shown on the row of the release it runs. An id nothing
 * lists stays as it is.
 */
export function listedModelId<T extends string | null | undefined>(
  models: readonly ModelOption[],
  modelId: T,
  modelProviderId?: string | null,
): T | string {
  const model = models.find(
    (candidate) =>
      candidate.id === modelId &&
      (!modelProviderId ||
        !candidate.providerId ||
        candidate.providerId === modelProviderId),
  );
  return model ? standingRow(model, models).id : modelId;
}
