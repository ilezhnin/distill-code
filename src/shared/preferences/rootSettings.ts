// Preference readers are imported during locale/bootstrap setup. Load native
// APIs only when desktop hydration starts, not when these readers are imported.
function isDesktopRuntime(): boolean {
  return typeof window !== "undefined" && Boolean(window.__TAURI_INTERNALS__);
}
async function readGlobalSettings(): Promise<Record<string, unknown>> {
  const { readFlockDocument } = await import("@/shared/api/flockStore");
  return parseSettings(await readFlockDocument("settings.json"));
}
async function updateSettings(
  patch: Record<string, unknown>,
  onlyMissing = false,
): Promise<void> {
  const { invokeWithStartupRetry } = await import(
    "@/shared/api/invokeWithStartupRetry"
  );
  await invokeWithStartupRetry("update_flock_settings", {
    patch,
    onlyMissing,
  });
}

/** Human-editable settings.json keys, with the former browser keys for migration. */
export const PREFERENCE_KEYS = [
  "style-guidelines",
  "locale",
  "keyboard-shortcuts:v1",
  "experimental-features",
  "memory-preferences",
  "assistive-ux",
  "notifications",
  "auto-archive-unpinned-after",
  "auto-archive-unpinned-consented",
  "at-mention-default-category",
  "multi-workspace-enabled",
  "artifact-root-path",
  "artifact-auto-open",
  "harness-subagent-reveal",
  "working-indicator-animation-enabled",
  "preferredModelsByAgent",
  "streaming-shortcut-mode",
  "theme-mode",
  "primary-color",
  "defaultProvider",
  "session-cost-enabled",
  "response-start-gutter-enabled",
  "status-bar-usage-mode",
  "zoom-level",
  "trusted-domains",
  "terminal-fallback-cwd",
  "providerConnections:v1",
  "chat-workspace-metadata",
  "sidebar-disclosures",
] as const;

function legacyKey(name: string): string {
  if (name === "trusted-domains") return "goose_trusted_domains";
  if (name === "theme-mode") return "goose-theme-mode";
  if (name === "primary-color") return "goose-primary-color";
  if (name === "zoom-level") return "goose-zoom-level";
  return `flock:${name}`;
}

/**
 * Setting names by the storage key callers use, built once. `getItem` runs on
 * hot paths — the session list reads one chat's workspace metadata per row —
 * and rebuilding every legacy key to find one allocated a string per key per
 * read.
 */
const SETTING_NAME_BY_KEY: ReadonlyMap<string, string> = new Map(
  PREFERENCE_KEYS.map((name) => [legacyKey(name), name]),
);

let settings: Record<string, unknown> = {};
let ready = false;
let initializing: Promise<void> | undefined;
let writes: Promise<void> = Promise.resolve();
const pending = new Map<string, unknown>();
let refreshing: Promise<void> | undefined;
let trailing = false;
let revision = 0;

function decode(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
/**
 * The encoded text of each object value, keyed by the value itself.
 *
 * `getItem` has to hand back a string, and re-encoding the value on every call
 * made each read cost a full `JSON.stringify` of it: the chat workspace
 * metadata holds an entry for every chat that ever had a workspace, and the
 * session list reads it once per row, every minute and on every focus. Values
 * in `settings` are never mutated in place — a write or a refresh replaces
 * them with a new object — so an unchanged value can keep its text, and
 * handing back the same string instance lets a caller that memoizes on it
 * compare in constant time.
 */
const encodedByValue = new WeakMap<object, string>();

function encode(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  if (typeof value !== "object") return JSON.stringify(value);
  const cached = encodedByValue.get(value);
  if (cached !== undefined) return cached;
  const encoded = JSON.stringify(value);
  encodedByValue.set(value, encoded);
  return encoded;
}
function parseSettings(raw: string | null): Record<string, unknown> {
  const value: unknown = JSON.parse(raw ?? "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("settings.json must contain an object");
  }
  return value as Record<string, unknown>;
}
function settingKey(key: string): string | null {
  return SETTING_NAME_BY_KEY.get(key) ?? null;
}

export async function initializeRootSettings(): Promise<void> {
  if (!isDesktopRuntime()) return;
  initializing ??= (async () => {
    settings = await readGlobalSettings();
    const migrated: Record<string, unknown> = {};
    for (const name of PREFERENCE_KEYS) {
      const raw = window.localStorage.getItem(legacyKey(name));
      if (raw !== null && !(name in settings)) migrated[name] = decode(raw);
    }
    if (Object.keys(migrated).length) {
      await updateSettings(migrated, true);
      settings = await readGlobalSettings();
    }
    ready = true;
    for (const name of PREFERENCE_KEYS)
      window.localStorage.removeItem(legacyKey(name));
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
    window.addEventListener("focus", () => {
      void refreshRootSettings().catch(console.error);
    });
    const { listen } = await import("@tauri-apps/api/event");
    await listen("flock-settings-changed", () => {
      void refreshRootSettings().catch(console.error);
    });
  })().catch((error: unknown) => {
    initializing = undefined;
    throw error;
  });
  return initializing;
}

export async function refreshRootSettings(): Promise<void> {
  if (!isDesktopRuntime()) return;
  if (!ready) await initializeRootSettings();
  if (refreshing) {
    trailing = true;
    return refreshing;
  }
  refreshing = (async () => {
    do {
      trailing = false;
      await writes;
      const startedAtRevision = revision;
      const loaded = await readGlobalSettings();
      if (revision !== startedAtRevision) {
        trailing = true;
        continue;
      }
      if (trailing) continue;
      for (const [name, value] of pending) {
        if (value === null) delete loaded[name];
        else loaded[name] = value;
      }
      settings = loaded;
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    } while (trailing);
  })().finally(() => {
    refreshing = undefined;
  });
  return refreshing;
}

function writeSetting(name: string, value: unknown): void {
  if (!ready) throw new Error("Flock settings have not loaded yet");
  revision += 1;
  if (value === null) delete settings[name];
  else settings[name] = value;
  pending.set(name, value);
  void flushRootSettings().catch((error: unknown) => {
    console.error("Cannot save Flock settings", error);
    window.dispatchEvent(
      new CustomEvent("flock-settings-error", { detail: String(error) }),
    );
  });
}

/** Retry retained patches, including when closing after a temporary failure. */
export function flushRootSettings(): Promise<void> {
  // The backend merges each patch under a lock, so a second window cannot
  // overwrite unrelated settings from an older renderer snapshot.
  writes = writes
    .catch(() => {})
    .then(async () => {
      const patch = Object.fromEntries(pending);
      if (!Object.keys(patch).length) return;
      await updateSettings(patch);
      for (const [key, saved] of Object.entries(patch)) {
        if (pending.get(key) === saved) pending.delete(key);
      }
    });
  return writes;
}

const storage: Storage = {
  get length() {
    return PREFERENCE_KEYS.length;
  },
  key(index) {
    return PREFERENCE_KEYS[index] ? legacyKey(PREFERENCE_KEYS[index]) : null;
  },
  getItem(key) {
    const name = settingKey(key);
    return name && ready
      ? encode(settings[name])
      : window.localStorage.getItem(key);
  },
  setItem(key, value) {
    const name = settingKey(key);
    if (name) writeSetting(name, decode(value));
    else window.localStorage.setItem(key, value);
  },
  removeItem(key) {
    const name = settingKey(key);
    if (name) writeSetting(name, null);
    else window.localStorage.removeItem(key);
  },
  clear() {
    for (const name of PREFERENCE_KEYS) writeSetting(name, null);
  },
};

export function getPreferenceStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  return isDesktopRuntime() ? storage : window.localStorage;
}

/** Project overrides never mutate global settings or another project's cache. */
export async function readEffectiveSettings(
  projectRoot?: string | null,
): Promise<Record<string, unknown>> {
  await refreshRootSettings();
  const global = isDesktopRuntime()
    ? settings
    : Object.fromEntries(
        PREFERENCE_KEYS.flatMap((name) => {
          const raw = getPreferenceStorage()?.getItem(legacyKey(name));
          return raw == null ? [] : [[name, decode(raw)]];
        }),
      );
  if (!projectRoot) return { ...global };
  const { initializeProjectContext, readProjectDocument } = await import(
    "@/shared/api/projectStore"
  );
  await initializeProjectContext(projectRoot);
  const project = parseSettings(
    await readProjectDocument(projectRoot, "settings.json"),
  );
  return { ...global, ...project };
}

const DISCLOSURES = "sidebar-disclosures";
function disclosures(): Record<string, boolean> {
  const raw = getPreferenceStorage()?.getItem(legacyKey(DISCLOSURES));
  if (!raw) return {};
  const map: unknown = JSON.parse(raw);
  if (
    !map ||
    typeof map !== "object" ||
    Array.isArray(map) ||
    Object.values(map).some((v) => typeof v !== "boolean")
  )
    throw new Error("Invalid sidebar disclosures");
  return map as Record<string, boolean>;
}
export function sidebarExpanded(key: string, defaultExpanded = true) {
  return disclosures()[key] ?? defaultExpanded;
}
export function saveSidebarDisclosure(
  key: string,
  value?: boolean,
): Promise<void> {
  const oldKey = `flock:sidebar:preview-expanded:${key}`;
  const legacy = window.localStorage.getItem(oldKey);
  if (value === undefined && legacy !== "true" && legacy !== "false")
    return Promise.resolve();
  const save = async () => {
    const map = disclosures();
    if (value === undefined && Object.hasOwn(map, key)) return;
    const next = { ...map, [key]: value ?? legacy === "true" };
    if (isDesktopRuntime()) {
      if (!ready) throw new Error("Flock settings have not loaded yet");
      await updateSettings({ [DISCLOSURES]: next });
      ++revision;
      settings[DISCLOSURES] = next;
    } else
      window.localStorage.setItem(legacyKey(DISCLOSURES), JSON.stringify(next));
    if (legacy !== null && window.localStorage.getItem(oldKey) === legacy)
      window.localStorage.removeItem(oldKey);
    window.dispatchEvent(
      new StorageEvent("storage", { key: legacyKey(DISCLOSURES) }),
    );
  };
  if (!isDesktopRuntime()) return save();
  const attempt = writes.catch(() => {}).then(save);
  // Report this failure to its caller without blocking unrelated refreshes.
  writes = attempt.catch(() => {});
  return attempt;
}
