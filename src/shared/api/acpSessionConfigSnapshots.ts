import { logSessionId } from "@/shared/lib/perfLog";
import {
  logReasoningEffortInfo,
  reasoningEffortConfigLogFields,
  shortLogId,
} from "@/shared/lib/reasoningEffortDiagnostics";
import { normalizeConcreteModelId } from "@/shared/lib/modelIdentity";
import { orderEffortOptions } from "@/shared/lib/effortOrder";
import { splitLegacyFoldedModelId } from "@/shared/lib/foldedModelId";
import { isRecord } from "@/shared/lib/isRecord";
import {
  isCachedModelInventoryAuthoritative,
  useProviderModelCacheStore,
} from "@/features/providers/stores/providerModelCacheStore";

export interface AcpModelConfigSnapshot {
  modelId: string;
  modelName: string;
}

export interface AcpSessionConfigSelectOption {
  id: string;
  name?: string;
  description?: string;
  currentValue: string;
  options: Array<{ id: string; name: string; description?: string }>;
}

export interface AcpReasoningEffortConfigSnapshot {
  configId: string;
  currentValue: string;
  options: Array<{ id: string; name: string; description?: string }>;
}

export type AcpSpeedTier = "off" | "fast" | "ultrafast";

export interface AcpFastModeConfigSnapshot {
  configId: string;
  name?: string;
  enabled: boolean;
  kind: "boolean" | "select";
  /** Only an explicit selection of the live tier can request Ultrafast. */
  speed?: { currentValue: AcpSpeedTier; options: AcpSpeedTier[] };
}

/**
 * What a bridge would not do, as the host recorded it on the presented
 * snapshot (`_meta.substitutions`). It is the only machine-readable record of
 * a downgrade: codex clamps an effort to the model's default with no error and
 * no notification, and Claude drops effort to "default" after a session passes
 * through a model that has none.
 *
 * `applied: null` means the model has no such control at all. `requested` and
 * `applied` are always strings in the harness's own vocabulary — "on"/"off"
 * for the fast toggle.
 */
export interface AcpRunSettingsSubstitution {
  role: "model" | "effort" | "fast";
  requested: string | null;
  applied: string | null;
  reason?: string;
}

export interface AcpSessionConfigSnapshots {
  model: AcpModelConfigSnapshot | null;
  reasoningEffort: AcpReasoningEffortConfigSnapshot | null;
  /**
   * Optional so hand-built snapshot literals (tests, mocks) stay valid; the
   * reader always populates it.
   */
  fastMode?: AcpFastModeConfigSnapshot | null;
  /** The bridge's main-thread agent, independent of the Flock persona. */
  agent?: AcpSessionConfigSelectOption;
  /**
   * Present only when the host reported one, so a payload that says nothing
   * about a downgrade is not read as "nothing was refused".
   */
  substitutions?: AcpRunSettingsSubstitution[];
}

interface AcpSessionExecutionConfigSnapshot {
  providerId: string;
  modelId: string;
}

export interface AcpSessionConfigSnapshotContext {
  origin: "notification" | "response";
  requestId?: string;
  providerId?: string;
  modelId?: string;
  reasoningEffortValue?: string;
}

export interface AcpSessionConfigSnapshotHandlers {
  applyConfigSnapshots?: (
    sessionId: string,
    snapshots: AcpSessionConfigSnapshots,
    context: AcpSessionConfigSnapshotContext,
  ) => void;
  applyModelConfigSnapshot?: (
    sessionId: string,
    snapshot: AcpModelConfigSnapshot,
    context: AcpSessionConfigSnapshotContext,
  ) => void;
  applyReasoningEffortConfigSnapshot?: (
    sessionId: string,
    snapshot: AcpReasoningEffortConfigSnapshot,
    context: AcpSessionConfigSnapshotContext,
  ) => void;
  applyFastModeConfigSnapshot?: (
    sessionId: string,
    snapshot: AcpFastModeConfigSnapshot,
    context: AcpSessionConfigSnapshotContext,
  ) => void;
}

let snapshotHandlers: AcpSessionConfigSnapshotHandlers = {};

export function setSessionConfigSnapshotHandlers(
  handlers: AcpSessionConfigSnapshotHandlers,
): void {
  snapshotHandlers = handlers;
}

export function applySessionConfigOptionsSnapshot(
  sessionId: string,
  source: unknown,
  context: AcpSessionConfigSnapshotContext,
): void {
  dispatchSessionConfigSnapshots(sessionId, source, snapshotHandlers, context);
}

// Single fan-out used by both entry points: the registry-backed
// `applySessionConfigOptionsSnapshot` (for shared callers that can't import
// chat code) and the chat adapter's direct call. Keeping the model/reasoning
// dispatch here means a new config category is added in one place.
export function dispatchSessionConfigSnapshots(
  sessionId: string,
  source: unknown,
  handlers: AcpSessionConfigSnapshotHandlers,
  context: AcpSessionConfigSnapshotContext,
): void {
  const snapshots = readSessionConfigOptionsSnapshots(source);
  logReasoningEffortInfo("snapshot dispatch", {
    sessionId: shortLogId(sessionId),
    origin: context.origin,
    requestId: context.requestId ? shortLogId(context.requestId) : null,
    providerId: context.providerId ?? null,
    modelId: context.modelId ?? null,
    hasModelSnapshot: Boolean(snapshots.model),
    hasReasoningEffortSnapshot: Boolean(snapshots.reasoningEffort),
    ...reasoningEffortConfigLogFields(
      "reasoningEffort",
      snapshots.reasoningEffort,
    ),
    ...getConfigOptionsLogFields(source),
  });
  if (handlers.applyConfigSnapshots) {
    handlers.applyConfigSnapshots(sessionId, snapshots, context);
    return;
  }
  if (snapshots.model) {
    if (handlers.applyModelConfigSnapshot) {
      handlers.applyModelConfigSnapshot(sessionId, snapshots.model, context);
    } else {
      warnUnhandledSnapshot("model", sessionId);
    }
  }
  if (snapshots.reasoningEffort) {
    if (handlers.applyReasoningEffortConfigSnapshot) {
      handlers.applyReasoningEffortConfigSnapshot(
        sessionId,
        snapshots.reasoningEffort,
        context,
      );
    } else {
      warnUnhandledSnapshot("reasoningEffort", sessionId);
    }
  }
  if (snapshots.fastMode) {
    if (handlers.applyFastModeConfigSnapshot) {
      handlers.applyFastModeConfigSnapshot(
        sessionId,
        snapshots.fastMode,
        context,
      );
    } else {
      warnUnhandledSnapshot("fastMode", sessionId);
    }
  }
}

// A snapshot arrived but no handler is wired up — surface the misconfiguration
// instead of dropping it silently. The shared (registry) path hits this when
// `registerChatSessionConfigSnapshotHandlers()` hasn't run during startup; the
// chat path always passes concrete handlers, so it never trips this.
function warnUnhandledSnapshot(kind: string, sessionId: string): void {
  console.warn(
    `Dropped ACP ${kind} config snapshot: no snapshot handler registered. ` +
      "Ensure registerChatSessionConfigSnapshotHandlers() runs during startup.",
    { sessionId: logSessionId(sessionId) },
  );
}

export function readSessionConfigOptionsSnapshots(
  source: unknown,
): AcpSessionConfigSnapshots {
  const substitutions = getRunSettingsSubstitutions(source);
  const agent = getSelectConfigOption(
    source,
    (option) => option.id === "agent",
  );
  return {
    model: getModelConfigSnapshot(source),
    reasoningEffort: getReasoningEffortConfigSnapshot(source),
    fastMode: getFastModeConfigSnapshot(source),
    ...(agent ? { agent } : {}),
    ...(substitutions.length > 0 ? { substitutions } : {}),
  };
}

const SUBSTITUTION_ROLES: ReadonlySet<string> = new Set([
  "model",
  "effort",
  "fast",
]);

/**
 * Reads `_meta.substitutions` off a presented snapshot. The host puts it on
 * every response that applied a selection and on the background attach's
 * `config_option_update`, so both entry points find it in the same place.
 */
function getRunSettingsSubstitutions(
  source: unknown,
): AcpRunSettingsSubstitution[] {
  if (!isRecord(source) || !isRecord(source._meta)) {
    return [];
  }
  const entries = source._meta.substitutions;
  if (!Array.isArray(entries)) {
    return [];
  }
  return entries.flatMap((entry) => {
    if (!isRecord(entry)) {
      return [];
    }
    const role = getStringProperty(entry, "role");
    if (!role || !SUBSTITUTION_ROLES.has(role)) {
      return [];
    }
    return [
      {
        role: role as AcpRunSettingsSubstitution["role"],
        requested: getStringProperty(entry, "requested") ?? null,
        applied: getStringProperty(entry, "applied") ?? null,
        ...(getStringProperty(entry, "reason")
          ? { reason: getStringProperty(entry, "reason") as string }
          : {}),
      },
    ];
  });
}

export function readSessionExecutionConfigSnapshot(
  source: unknown,
): AcpSessionExecutionConfigSnapshot | null {
  const provider = getSelectConfigOption(
    source,
    (option) => option.id === "provider" || option.category === "provider",
  );
  const model = getModelConfigSnapshot(source);
  if (!provider || !model) {
    return null;
  }
  return { providerId: provider.currentValue, modelId: model.modelId };
}

/**
 * Read *which model this session is currently on* out of a session-config
 * payload. Deliberately one identity, never a list.
 *
 * A session snapshot is not, and cannot become, a model inventory. The agent
 * host (`presented_snapshot` in `src-tauri/src/services/agent_host/router/options.rs`)
 * passes on whatever model option the bridge stated for this one session, and
 * synthesizes one from the bridge's `models` block only when the bridge has no
 * model option at all. Either way the values are what one bridge session said
 * at one moment: possibly a placeholder current value with no values, and — for
 * a `config_option_update` replayed from `session_events` on `session/load` —
 * whatever an older host build recorded.
 *
 * The one source for a provider's model list is the host inventory
 * (`providersSupportedModelsList`, behind
 * `providerModelCacheStore.refreshProviderModels`). Reading a list out of this
 * snapshot instead has already caused one incident: an empty (or
 * placeholder-only) option list was taken for the provider's inventory and
 * every real model was rejected as unknown. Hence the return type carries no
 * options array, and the contract test in
 * `__tests__/acpSessionConfigSnapshots.test.ts` fails if one is added back.
 */
function getModelConfigSnapshot(
  source: unknown,
): AcpModelConfigSnapshot | null {
  const modelOption = getSelectConfigOption(
    source,
    (option) => option.category === "model",
  );
  if (!modelOption) {
    return null;
  }

  const modelId = currentModelIdentity(modelOption.currentValue);
  if (!modelId) {
    return null;
  }

  const modelName =
    modelOption.options.find((model) => model.id === modelId)?.name ?? modelId;

  return { modelId, modelName };
}

/**
 * The model a snapshot's `currentValue` names.
 *
 * Host builds from before effort was its own selection folded it into the
 * model option (`gpt-5.6-sol[low]`), and `session/load` replays those
 * `config_option_update` events verbatim — they are never rewritten. Such a
 * value is read as its base id, but only when an authoritative inventory lists
 * the base and none lists the folded spelling itself: a harness whose real
 * model id happens to end in a bracketed effort word keeps it.
 */
function currentModelIdentity(currentValue: string): string | undefined {
  const modelId = normalizeConcreteModelId(currentValue);
  const folded = splitLegacyFoldedModelId(modelId);
  if (!modelId || !folded) {
    return modelId;
  }
  return isAuthoritativeInventoryModel(folded.modelId) &&
    !isAuthoritativeInventoryModel(modelId)
    ? folded.modelId
    : modelId;
}

function isAuthoritativeInventoryModel(modelId: string): boolean {
  for (const entry of useProviderModelCacheStore
    .getState()
    .providers.values()) {
    if (
      isCachedModelInventoryAuthoritative(entry) &&
      entry.models.some((model) => model.id === modelId)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Ids agents use for the reasoning-effort knob when they don't also tag it with
 * the `thought_level` category. The Claude bridge tags its `effort` properly
 * and codex and grok tag `reasoning_effort`, but a bridge is free to ship an
 * untagged option under its own name — and an effort control that the snapshot
 * layer fails to recognise doesn't degrade, it disappears.
 */
const REASONING_EFFORT_OPTION_IDS: ReadonlySet<string> = new Set([
  "reasoning_effort",
  "reasoning",
  "reasoning_level",
  "effort",
  "effort_level",
  "thought_level",
]);

function getReasoningEffortConfigSnapshot(
  source: unknown,
): AcpReasoningEffortConfigSnapshot | null {
  const option = getSelectConfigOption(
    source,
    (candidate) =>
      candidate.category === "thought_level" ||
      REASONING_EFFORT_OPTION_IDS.has(
        (getStringProperty(candidate, "id") ?? "").trim().toLowerCase(),
      ),
  );
  if (!option) {
    return null;
  }

  return {
    configId: option.id,
    currentValue: option.currentValue,
    // Weakest stop first for every bridge: grok lists its efforts
    // strongest-first, and a slider drawn in that order reads backwards.
    options: orderEffortOptions(option.options),
  };
}

function getFastModeConfigSnapshot(
  source: unknown,
): AcpFastModeConfigSnapshot | null {
  const options = getConfigOptions(source);
  if (!options) {
    return null;
  }

  let legacyFallback: AcpFastModeConfigSnapshot | null = null;
  for (const option of options) {
    if (!isRecord(option)) {
      continue;
    }
    const snapshot = readFastModeOption(option);
    if (!snapshot) {
      continue;
    }
    if (FAST_MODE_OPTION_IDS.has(snapshot.configId)) {
      return snapshot;
    }
    if (!legacyFallback) {
      legacyFallback = snapshot;
    }
  }
  return legacyFallback;
}

const FAST_MODE_OPTION_IDS: ReadonlySet<string> = new Set([
  "fast",
  "fast-mode",
]);

const EXCLUDED_MODEL_CONFIG_IDS: ReadonlySet<string> = new Set([
  "ultracode",
  "ultrafast-mode",
]);

/**
 * Fast mode arrives either as the dedicated `fast` / `fast-mode` option
 * (categorized under `speed` by newer bridges or `model_config` by older ones)
 * or as a legacy `model_config` toggle: a boolean kind, or a select whose
 * values are exactly on/off. Non-speed toggles (`ultracode` in `model_config`)
 * and distinct tiers (`ultrafast-mode`) are excluded.
 */
function readFastModeOption(
  option: Record<string, unknown>,
): AcpFastModeConfigSnapshot | null {
  const id = getStringProperty(option, "id");
  if (!id) {
    return null;
  }
  const isNamedFast = FAST_MODE_OPTION_IDS.has(id);
  const isLegacyModelConfig =
    getStringProperty(option, "category") === "model_config" &&
    !EXCLUDED_MODEL_CONFIG_IDS.has(id);
  if (!isNamedFast && !isLegacyModelConfig) {
    return null;
  }

  const payload = isRecord(option.kind) ? option.kind : option;
  const name = getStringProperty(option, "name");
  const type = getStringProperty(payload, "type");

  if (type === "boolean") {
    const currentValue = payload.currentValue;
    if (typeof currentValue !== "boolean") {
      return null;
    }
    return { configId: id, name, enabled: currentValue, kind: "boolean" };
  }

  if (type === "select") {
    const currentValue = getStringProperty(payload, "currentValue");
    const values = getSelectOptions(payload.options);
    if (
      id === "fast-mode" &&
      values.some(({ id }) => id === "fast" || id === "ultrafast")
    ) {
      const options = values
        .map((value) => value.id)
        .filter(
          (value): value is AcpSpeedTier =>
            value === "fast" || value === "ultrafast" || value === "off",
        );
      const tier = options.find((value) => value === currentValue);
      if (!tier || !options.includes("off")) return null;
      return {
        configId: id,
        name,
        enabled: tier !== "off",
        kind: "select",
        speed: { currentValue: tier, options },
      };
    }
    if (currentValue !== "on" && currentValue !== "off") {
      return null;
    }
    const isOnOffSelect =
      values.length === 2 &&
      values.some((value) => value.id === "on") &&
      values.some((value) => value.id === "off");
    if (!isNamedFast && !isOnOffSelect) {
      return null;
    }
    return {
      configId: id,
      name,
      enabled: currentValue === "on",
      kind: "select",
    };
  }

  return null;
}

function getSelectConfigOption(
  source: unknown,
  predicate: (option: Record<string, unknown>) => boolean,
): AcpSessionConfigSelectOption | null {
  const options = getConfigOptions(source);
  if (!options) {
    return null;
  }

  const configOption = options.find(
    (option) => isRecord(option) && predicate(option),
  );
  if (!isRecord(configOption)) {
    return null;
  }

  const select = isRecord(configOption.kind) ? configOption.kind : configOption;
  if (select.type !== "select") {
    return null;
  }

  const id = getStringProperty(configOption, "id");
  const currentValue = getStringProperty(select, "currentValue");
  if (!id || !currentValue) {
    return null;
  }

  return {
    id,
    name: getStringProperty(configOption, "name"),
    description: getStringProperty(configOption, "description"),
    currentValue,
    options: getSelectOptions(select.options),
  };
}

function getConfigOptions(source: unknown): unknown[] | null {
  if (!isRecord(source)) {
    return null;
  }
  const configUpdate = source as {
    options?: unknown;
    configOptions?: unknown;
  };
  const options = Array.isArray(configUpdate.configOptions)
    ? configUpdate.configOptions
    : configUpdate.options;
  return Array.isArray(options) ? options : null;
}

function getConfigOptionsLogFields(source: unknown): {
  configOptionCount: number | null;
  configOptionIds: string | null;
  configOptionCategories: string | null;
} {
  const options = getConfigOptions(source);
  if (!options) {
    return {
      configOptionCount: null,
      configOptionIds: null,
      configOptionCategories: null,
    };
  }

  const ids = options
    .flatMap((option) =>
      isRecord(option) ? (getStringProperty(option, "id") ?? []) : [],
    )
    .slice(0, 20);
  const categories = options
    .flatMap((option) =>
      isRecord(option) ? (getStringProperty(option, "category") ?? []) : [],
    )
    .slice(0, 20);

  return {
    configOptionCount: options.length,
    configOptionIds: ids.length > 0 ? ids.join(",") : null,
    configOptionCategories: categories.length > 0 ? categories.join(",") : null,
  };
}

function getSelectOptions(
  options: unknown,
): Array<{ id: string; name: string; description?: string }> {
  const toOption = (
    value: Record<string, unknown>,
    id: string,
  ): { id: string; name: string; description?: string } => {
    const description = getStringProperty(value, "description")?.trim();
    return {
      id,
      name: getStringProperty(value, "name") ?? id,
      ...(description ? { description } : {}),
    };
  };

  if (Array.isArray(options)) {
    return options.flatMap((value) => {
      if (!isRecord(value)) {
        return [];
      }
      const id = getStringProperty(value, "value");
      if (id) {
        return [toOption(value, id)];
      }
      if (!Array.isArray(value.options)) {
        return [];
      }
      return getSelectOptions(value.options);
    });
  }

  if (!isRecord(options)) {
    return [];
  }

  const type = getStringProperty(options, "type");
  if (type === "ungrouped") {
    const values = options.values;
    if (!Array.isArray(values)) {
      return [];
    }
    return values.flatMap((value) => {
      if (!isRecord(value)) {
        return [];
      }
      const id = getStringProperty(value, "value");
      if (!id) {
        return [];
      }
      return [toOption(value, id)];
    });
  }

  if (type !== "grouped" || !Array.isArray(options.groups)) {
    return [];
  }

  return options.groups.flatMap((group) => {
    if (!isRecord(group) || !Array.isArray(group.options)) {
      return [];
    }
    return group.options.flatMap((value) => {
      if (!isRecord(value)) {
        return [];
      }
      const id = getStringProperty(value, "value");
      if (!id) {
        return [];
      }
      return [toOption(value, id)];
    });
  });
}

function getStringProperty(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}
