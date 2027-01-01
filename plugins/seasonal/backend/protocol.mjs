import manifest from "../plugin.json" with { type: "json" };
import { SEASONAL_EVENT_IDS } from "../src/calendar/calendar.mjs";
import {
  readSeasonalPreferences,
  resolveSeasonalSelection,
} from "../src/selection/selection.mjs";
import { look } from "./catalog.mjs";

const fields = manifest.contributes["settings.schema"][0].fields;
const defaults = Object.fromEntries(
  fields.map((field) => [field.key, field.default]),
);
const keys = Object.keys(defaults);
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const validId = (value) =>
  typeof value === "string"
    ? Buffer.byteLength(value) <= 64
    : Number.isSafeInteger(value) && value >= 0;

class Refusal extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function requireValid(condition, message = "Invalid parameters.") {
  if (!condition) throw new Refusal(-32602, message);
}

function shape(value, required, optional = []) {
  requireValid(
    isObject(value) &&
      required.every((key) => Object.hasOwn(value, key)) &&
      Object.keys(value).every(
        (key) => required.includes(key) || optional.includes(key),
      ),
  );
}

function preferences(settings) {
  shape(settings, keys);
  requireValid(
    keys.length <= 64 && Buffer.byteLength(JSON.stringify(settings)) <= 16384,
  );
  for (const key of keys) {
    requireValid(
      typeof settings[key] === typeof defaults[key],
      "Invalid setting type.",
    );
  }
  requireValid(
    settings.minMinutes <= settings.maxMinutes,
    manifest.locales[0] === "es"
      ? "El mínimo no puede superar el máximo."
      : "The minimum interval cannot exceed the maximum.",
  );
  try {
    return readSeasonalPreferences({
      ...settings,
      manualEvent:
        settings.manualEvent === "none" ? null : settings.manualEvent,
      optedOut: SEASONAL_EVENT_IDS.filter((id) => settings[`exclude-${id}`]),
      frequencyMinutes: [settings.minMinutes, settings.maxMinutes],
    });
  } catch {
    throw new Refusal(-32602, "Invalid seasonal setting.");
  }
}

function token(value) {
  requireValid(
    typeof value === "string" &&
      /^[1-9][0-9]{0,19}$/.test(value) &&
      BigInt(value) <= 18446744073709551615n,
  );
  return BigInt(value);
}

export function session() {
  let saved;
  let active = false;
  let activation;
  let revision = 0n;

  function resolve(params) {
    shape(params, ["key", "nowMs", "settings"]);
    const { key, nowMs, settings } = params;
    shape(key, ["pluginId", "contributionId", "activationId", "revision"]);
    requireValid(
      key.pluginId === manifest.id &&
        key.contributionId === manifest.contributes["decoration.pack"][0].id,
    );
    const owner = token(key.activationId);
    const next = token(key.revision);
    requireValid(
      Number.isSafeInteger(nowMs) && nowMs >= 0 && nowMs <= 8640000000000000,
    );
    const snapshot = preferences(settings);
    if (
      (activation !== undefined && owner !== activation) ||
      next <= revision
    ) {
      throw new Refusal(-32000, "Stale selection key.");
    }
    activation = owner;
    revision = next;
    const { current, upcoming } = resolveSeasonalSelection(
      snapshot,
      new Date(nowMs),
    );
    const selected = look(current, manifest);
    const result = {
      key,
      packId: selected?.packId ?? null,
      nextChangeMs: upcoming?.at ?? null,
      currentLabel: selected?.label ?? null,
      nextLabel: look(upcoming?.event, manifest)?.label ?? null,
    };
    if (
      (upcoming &&
        !(
          Number.isSafeInteger(upcoming.at) &&
          upcoming.at > nowMs &&
          upcoming.at <= 8640000000000000
        )) ||
      Buffer.byteLength(JSON.stringify(result)) > 2048
    ) {
      throw new Refusal(-32000, "Invalid calendar result.");
    }
    return result;
  }

  function handle(method, params, notification) {
    if (notification && method === "$/cancel") {
      shape(params, ["id"]);
      requireValid(validId(params.id));
      // Calls complete synchronously, so no pending work can survive to this line.
      return;
    }
    if (!notification && method === "initialize") {
      requireValid(!saved);
      shape(params, ["hostApi", "dataDir"], ["cacheDir", "settings"]);
      requireValid(
        typeof params.hostApi === "string" &&
          params.hostApi.length <= 16 &&
          /^1\.(?:[6-9]|[1-9]\d+)$/.test(params.hostApi) &&
          typeof params.dataDir === "string" &&
          params.dataDir.length > 0 &&
          (params.cacheDir === undefined ||
            (typeof params.cacheDir === "string" &&
              params.cacheDir.length > 0)),
      );
      const { settings = {} } = params;
      shape(settings, [], keys);
      const initial = { ...defaults, ...settings };
      preferences(initial);
      saved = initial;
      return {};
    }
    if (!notification && method === "activate") {
      shape(params, []);
      requireValid(saved && !active);
      active = true;
      return {};
    }
    if (!active) throw new Refusal(-32000, "Seasonal themes are inactive.");
    if (!notification && method === "deactivate") {
      shape(params, []);
      active = false;
      return {};
    }
    if (method === (notification ? "settings.changed" : "settings.check")) {
      shape(params, ["key", "value"]);
      requireValid(
        typeof params.key === "string" && Object.hasOwn(defaults, params.key),
      );
      const proposed = { ...saved, [params.key]: params.value };
      preferences(proposed);
      if (notification) saved = proposed;
      return {};
    }
    if (!notification && method === "decoration.resolve")
      return resolve(params);
    throw new Refusal(-32601, "Method not found.");
  }

  return (message) => {
    const { id, method, params = {} } = message ?? {};
    const notification = id === undefined;
    if (
      !isObject(message) ||
      message.jsonrpc !== "2.0" ||
      typeof method !== "string" ||
      (!notification && !validId(id)) ||
      Object.keys(message).some(
        (key) => !["jsonrpc", "method", "id", "params"].includes(key),
      )
    ) {
      throw new SyntaxError("Invalid request envelope");
    }
    try {
      const result = handle(method, params, notification);
      if (!notification) return { jsonrpc: "2.0", id, result };
    } catch (error) {
      if (notification) {
        console.error("Seasonal notification refused.");
        return;
      }
      const refusal =
        error instanceof Refusal
          ? error
          : new Refusal(-32603, "Could not process the request.");
      return {
        jsonrpc: "2.0",
        id,
        error: { code: refusal.code, message: refusal.message },
      };
    }
  };
}
