import { create } from "zustand";
import {
  installPluginPackage,
  invokePluginAction,
  listPlugins,
  onPluginStateChanged,
  restartPlugin,
  rollbackPlugin,
  setPluginChatEnabled,
  setPluginEnabled,
  setPluginSetting,
  uninstallPlugin,
  type PluginActionInvocation,
  type PluginActiveStatusPill,
  type PluginHostSnapshot,
  type PluginInfo,
  type PluginSettingValue,
} from "../api/plugins";

/** What the store can be doing to one plugin. */
export type PluginOperation =
  | "enable"
  | "disable"
  | "rollback"
  | "restart"
  | "uninstall"
  | "chatToggle"
  | "action"
  | "setting";

/** A refused or failed operation, kept until the next try or dismissal. */
export interface PluginFailure {
  operation: PluginOperation;
  /** The host's own words, when it gave any. */
  message: string | null;
  /** The chat the operation was for, when it was for one. */
  sessionId?: string;
  /** The contributed action and the message it was run on. */
  actionId?: string;
  messageId?: string;
}

/** How a command the operator ran from the plugin's card ended. */
export type PluginCommandOutcome =
  | { ok: true; result: unknown }
  /** The host's own words, when it gave any. */
  | { ok: false; message: string | null };

type PluginFailureScope = Pick<
  PluginFailure,
  "sessionId" | "actionId" | "messageId"
>;

export type PluginLoadState = "idle" | "loading" | "ready" | "error";

export const NO_PLUGINS: readonly PluginInfo[] = [];
export const NO_PLUGIN_IDS: readonly string[] = [];
export const NO_STATUS_PILLS: readonly PluginActiveStatusPill[] = [];

interface PluginStoreState {
  plugins: readonly PluginInfo[];
  /** Session id to the ids of the plugins switched on for that chat. */
  chatEnabled: Readonly<Record<string, readonly string[]>>;
  statusPills: readonly PluginActiveStatusPill[];
  /** Session id to the id of the plugin that keeps that chat's history. */
  historyAuthorities: Readonly<Record<string, string>>;
  loadState: PluginLoadState;
  loadError: string | null;
  installing: boolean;
  /** The last install that failed, with the host's words when it gave any. */
  installFailure: { message: string | null } | null;
  /** Plugin id to the operation running on it. */
  pending: Readonly<Record<string, PluginOperation>>;
  /** Plugin id to its last failed operation. */
  failures: Readonly<Record<string, PluginFailure>>;
}

interface PluginStoreActions {
  load: () => Promise<boolean>;
  /** Takes the host's state whole. Nothing the host left out survives. */
  applySnapshot: (snapshot: PluginHostSnapshot) => void;
  install: (packagePath: string) => Promise<boolean>;
  setEnabled: (pluginId: string, enabled: boolean) => Promise<boolean>;
  rollback: (pluginId: string) => Promise<boolean>;
  restart: (pluginId: string) => Promise<boolean>;
  uninstall: (pluginId: string) => Promise<boolean>;
  setChatEnabled: (
    pluginId: string,
    sessionId: string,
    enabled: boolean,
  ) => Promise<boolean>;
  invokeAction: (invocation: PluginActionInvocation) => Promise<boolean>;
  /**
   * Runs a declared command and hands back what the plugin answered. The
   * outcome is the caller's to show: it is not kept as the plugin's failure.
   */
  runCommand: (
    invocation: PluginActionInvocation,
  ) => Promise<PluginCommandOutcome>;
  setSetting: (
    pluginId: string,
    key: string,
    value: PluginSettingValue,
  ) => Promise<boolean>;
  dismissFailure: (pluginId: string) => void;
  dismissInstallFailure: () => void;
}

export type PluginStore = PluginStoreState & PluginStoreActions;

const INITIAL_STATE: PluginStoreState = {
  plugins: NO_PLUGINS,
  chatEnabled: {},
  statusPills: NO_STATUS_PILLS,
  historyAuthorities: {},
  loadState: "idle",
  loadError: null,
  installing: false,
  installFailure: null,
  pending: {},
  failures: {},
};

/** The host's refusal as text, or nothing when it carried none. */
export function pluginErrorText(error: unknown): string | null {
  if (typeof error === "string") return error.trim() || null;
  if (error instanceof Error) return error.message.trim() || null;
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === "string") return message.trim() || null;
  }
  return null;
}

function without<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}

function replacePlugin(
  plugins: readonly PluginInfo[],
  plugin: PluginInfo,
): PluginInfo[] {
  return plugins.some((known) => known.id === plugin.id)
    ? plugins.map((known) => (known.id === plugin.id ? plugin : known))
    : [...plugins, plugin];
}

export const usePluginStore = create<PluginStore>((set, get) => {
  /**
   * Runs one operation on a plugin. Nothing is shown as done before the host
   * says so: a failure leaves the state as it was and is kept for the plugin's
   * own card or control. A second operation on a busy plugin is refused.
   */
  async function run<T>(
    pluginId: string,
    operation: PluginOperation,
    call: () => Promise<T>,
    apply: (state: PluginStoreState, result: T) => Partial<PluginStoreState>,
    scope: PluginFailureScope = {},
  ): Promise<boolean> {
    if (get().pending[pluginId]) return false;
    set((state) => ({
      pending: { ...state.pending, [pluginId]: operation },
      failures: without(state.failures, pluginId),
    }));
    try {
      const result = await call();
      set((state) => ({
        ...apply(state, result),
        pending: without(state.pending, pluginId),
      }));
      return true;
    } catch (error) {
      set((state) => ({
        pending: without(state.pending, pluginId),
        failures: {
          ...state.failures,
          [pluginId]: {
            operation,
            message: pluginErrorText(error),
            ...scope,
          },
        },
      }));
      return false;
    }
  }

  const applyPlugin = (state: PluginStoreState, plugin: PluginInfo) => ({
    plugins: replacePlugin(state.plugins, plugin),
  });

  return {
    ...INITIAL_STATE,

    load: async () => {
      set({ loadState: "loading", loadError: null });
      try {
        get().applySnapshot(await listPlugins());
        return true;
      } catch (error) {
        // An unknown state shows no plugin and none of its controls.
        set({
          plugins: NO_PLUGINS,
          chatEnabled: {},
          statusPills: NO_STATUS_PILLS,
          historyAuthorities: {},
          loadState: "error",
          loadError: pluginErrorText(error),
        });
        return false;
      }
    },

    applySnapshot: (snapshot) => {
      const known = new Set(snapshot.plugins.map((plugin) => plugin.id));
      set((state) => ({
        plugins: snapshot.plugins,
        chatEnabled: snapshot.chatEnabled,
        statusPills: snapshot.statusPills,
        historyAuthorities: snapshot.historyAuthorities,
        loadState: "ready",
        loadError: null,
        failures: Object.fromEntries(
          Object.entries(state.failures).filter(([id]) => known.has(id)),
        ),
      }));
    },

    install: async (packagePath) => {
      if (get().installing) return false;
      set({ installing: true, installFailure: null });
      try {
        const plugin = await installPluginPackage(packagePath);
        set((state) => ({ ...applyPlugin(state, plugin), installing: false }));
        return true;
      } catch (error) {
        set({
          installing: false,
          installFailure: { message: pluginErrorText(error) },
        });
        return false;
      }
    },

    setEnabled: (pluginId, enabled) =>
      run(
        pluginId,
        enabled ? "enable" : "disable",
        () => setPluginEnabled(pluginId, enabled),
        applyPlugin,
      ),

    rollback: (pluginId) =>
      run(pluginId, "rollback", () => rollbackPlugin(pluginId), applyPlugin),

    restart: (pluginId) =>
      run(pluginId, "restart", () => restartPlugin(pluginId), applyPlugin),

    uninstall: (pluginId) =>
      run(
        pluginId,
        "uninstall",
        () => uninstallPlugin(pluginId),
        (state) => ({
          plugins: state.plugins.filter((plugin) => plugin.id !== pluginId),
          chatEnabled: Object.fromEntries(
            Object.entries(state.chatEnabled).map(([sessionId, ids]) => [
              sessionId,
              ids.filter((id) => id !== pluginId),
            ]),
          ),
          statusPills: state.statusPills.filter(
            (pill) => pill.pluginId !== pluginId,
          ),
          historyAuthorities: Object.fromEntries(
            Object.entries(state.historyAuthorities).filter(
              ([, keeper]) => keeper !== pluginId,
            ),
          ),
        }),
      ),

    setChatEnabled: (pluginId, sessionId, enabled) =>
      run(
        pluginId,
        "chatToggle",
        () => setPluginChatEnabled(pluginId, sessionId, enabled),
        (state) => {
          const others = (state.chatEnabled[sessionId] ?? []).filter(
            (id) => id !== pluginId,
          );
          return {
            chatEnabled: {
              ...state.chatEnabled,
              [sessionId]: enabled ? [...others, pluginId] : others,
            },
            // A plugin switched off for a chat shows nothing in it.
            statusPills: enabled
              ? state.statusPills
              : state.statusPills.filter(
                  (pill) =>
                    pill.pluginId !== pluginId || pill.sessionId !== sessionId,
                ),
          };
        },
        { sessionId },
      ),

    invokeAction: (invocation) =>
      run(
        invocation.pluginId,
        "action",
        () => invokePluginAction(invocation),
        () => ({}),
        {
          sessionId: invocation.sessionId,
          actionId: invocation.actionId,
          messageId: invocation.messageId,
        },
      ),

    runCommand: async (invocation) => {
      const { pluginId } = invocation;
      if (get().pending[pluginId]) return { ok: false, message: null };
      set((state) => ({
        pending: { ...state.pending, [pluginId]: "action" },
      }));
      try {
        return { ok: true, result: await invokePluginAction(invocation) };
      } catch (error) {
        return { ok: false, message: pluginErrorText(error) };
      } finally {
        set((state) => ({ pending: without(state.pending, pluginId) }));
      }
    },

    setSetting: (pluginId, key, value) =>
      run(
        pluginId,
        "setting",
        () => setPluginSetting(pluginId, key, value),
        applyPlugin,
      ),

    dismissFailure: (pluginId) =>
      set((state) => ({ failures: without(state.failures, pluginId) })),

    dismissInstallFailure: () => set({ installFailure: null }),
  };
});

/** Puts the store back to its first state. For tests. */
export function resetPluginStore() {
  usePluginStore.setState(INITIAL_STATE);
}

/** The id of the plugin that keeps the chat's history, when one does. */
export function historyKeeperOf(
  state: Pick<PluginStoreState, "historyAuthorities">,
  sessionId: string | null | undefined,
): string | undefined {
  return sessionId ? state.historyAuthorities[sessionId] : undefined;
}

/** Whether the plugin is running and switched on for the chat. */
export function isPluginActiveInChat(
  state: Pick<PluginStoreState, "chatEnabled">,
  plugin: PluginInfo,
  sessionId: string,
): boolean {
  return (
    plugin.status === "enabled" &&
    (state.chatEnabled[sessionId] ?? NO_PLUGIN_IDS).includes(plugin.id)
  );
}

/**
 * Loads the host's state and keeps it current until the returned function is
 * called. It listens before it loads, so no change falls between the two.
 */
export async function startPluginStateSync(): Promise<() => void> {
  const unlisten = await onPluginStateChanged((snapshot) =>
    usePluginStore.getState().applySnapshot(snapshot),
  );
  await usePluginStore.getState().load();
  return unlisten;
}

/** The name people know a plugin by: its manifest's, or else its id. */
export function pluginDisplayName(
  plugin: Pick<PluginInfo, "id" | "name">,
): string {
  return plugin.name?.trim() || plugin.id;
}
