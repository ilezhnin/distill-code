import { create } from "zustand";
import { runDoctorFix } from "@/shared/api/doctor";
import type { Setup } from "./pluginSetup";
import {
  finishPackageReview,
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
  type PackageReview,
  type PluginActionInvocation,
  type PluginActiveMessageAction,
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
  | "runtime"
  | "uninstall"
  | "chatToggle"
  | "command"
  | "setting";

/** What a form asks for, and shows the outcome of where it was asked. */
type FormOperation = Extract<PluginOperation, "command" | "setting">;

/** A refused or failed operation, kept until the next try or dismissal. */
export interface PluginFailure {
  /** A command's or a setting's outcome belongs to the form it came from. */
  operation: Exclude<PluginOperation, FormOperation>;
  /** The host's own words, when it gave any. */
  message: string | null;
  /** The chat the operation was for, when it was for one. */
  sessionId?: string;
}

/** What the operator last asked of one action on one message. */
export type PluginPendingAction = "start" | { stop: number };

/** Why an action was not started, or its run `stop` not stopped. */
export interface PluginActionFailure {
  /** The host's own words, when it gave any. */
  message: string | null;
  stop?: number;
}

/** Why something a form asked for was not done. */
interface PluginRefusal {
  ok: false;
  /** The host's own words, when it gave any. */
  message: string | null;
}

/** How a command the operator ran ended. */
export type PluginCommandOutcome =
  | { ok: true; result: unknown }
  | PluginRefusal;

/** Whether the host kept a setting the operator chose, or why not. */
export type PluginSettingOutcome = { ok: true } | PluginRefusal;

type PluginFailureScope = Pick<PluginFailure, "sessionId">;

export type PluginLoadState = "idle" | "loading" | "ready" | "error";

export const NO_PLUGINS: readonly PluginInfo[] = [];
export const NO_PLUGIN_IDS: readonly string[] = [];
export const NO_STATUS_PILLS: readonly PluginActiveStatusPill[] = [];
export const NO_ACTION_STATES: readonly PluginActiveMessageAction[] = [];

interface PluginStoreState {
  snapshotRevision?: string;
  sidebarLinks: NonNullable<PluginHostSnapshot["sidebarLinks"]>;
  contextByChat: NonNullable<PluginHostSnapshot["contextByChat"]>;
  registryErrors: NonNullable<PluginHostSnapshot["registryErrors"]>;
  sidebarOwnedChats: NonNullable<PluginHostSnapshot["sidebarOwnedChats"]>;
  sidebarVisibility: NonNullable<PluginHostSnapshot["sidebarVisibility"]>;
  plugins: readonly PluginInfo[];
  /** Pending choices survive navigation, but never a change of activation. */
  setups: Readonly<Record<string, Setup>>;
  /** Session id to the ids of the plugins switched on for that chat. */
  chatEnabled: Readonly<Record<string, readonly string[]>>;
  statusPills: readonly PluginActiveStatusPill[];
  /** The message actions that run, or that ended with an error. */
  messageActionStates: readonly PluginActiveMessageAction[];
  /** Action key to what was asked of it and is not answered yet. */
  pendingActions: Readonly<Record<string, PluginPendingAction>>;
  /** Action key to its last refused click. */
  actionFailures: Readonly<Record<string, PluginActionFailure>>;
  /** Session id to the id of the plugin that keeps that chat's history. */
  historyAuthorities: Readonly<Record<string, string>>;
  loadState: PluginLoadState;
  loadError: string | null;
  installing: boolean;
  review: PackageReview | null;
  /** The last install that failed, with the host's words when it gave any. */
  installFailure: { message: string | null } | null;
  /** Plugin id to the operation running on it. */
  pending: Readonly<Record<string, PluginOperation>>;
  /** Plugin id to its last failed operation. */
  failures: Readonly<Record<string, PluginFailure>>;
  /** Plugin id to a counter bumped after each successful command or setting write. */
  dataRevision: Readonly<Record<string, number>>;
}

interface PluginStoreActions {
  load: () => Promise<boolean>;
  /** Takes the host's state whole. Nothing the host left out survives. */
  applySnapshot: (snapshot: PluginHostSnapshot) => void;
  /** The id of the plugin that was installed, or `null` when none was. */
  install: (packagePath: string) => Promise<string | null>;
  finishReview: (review: PackageReview, proceed: boolean) => Promise<void>;
  setEnabled: (pluginId: string, enabled: boolean) => Promise<boolean>;
  rollback: (pluginId: string) => Promise<boolean>;
  restart: (pluginId: string) => Promise<boolean>;
  prepareRuntime: (plugin: PluginInfo) => Promise<boolean>;
  uninstall: (pluginId: string) => Promise<boolean>;
  setChatEnabled: (
    pluginId: string,
    sessionId: string,
    enabled: boolean,
    sidebarTicket?: string,
  ) => Promise<boolean>;
  /**
   * Runs or stops an action on a message. It waits for no other operation of
   * the plugin, so a busy plugin can always be stopped.
   */
  invokeAction: (
    invocation: PluginActionInvocation & { messageId: string },
  ) => Promise<boolean>;
  /**
   * Runs a declared command and hands back what the plugin answered. The
   * outcome is the caller's to show: it is not kept as the plugin's failure.
   */
  runCommand: (
    invocation: PluginActionInvocation,
  ) => Promise<PluginCommandOutcome>;
  /**
   * Has the host keep a setting, which the plugin may refuse. The outcome is
   * the caller's to show, as with a command.
   */
  setSetting: (
    pluginId: string,
    key: string,
    value: PluginSettingValue,
  ) => Promise<PluginSettingOutcome>;
  dismissFailure: (pluginId: string) => void;
  dismissInstallFailure: () => void;
}

export type PluginStore = PluginStoreState & PluginStoreActions;

// The supervisor reports this before it can start a Node backend. Only
// offer Flock's own pinned runtime, never a package-supplied installer.
const missingNode =
  "The backend could not be started: No managed Node is installed to run this backend";

export function needsRuntime(plugin: PluginInfo) {
  return (
    plugin.status === "crashed" &&
    plugin.statusDetail === missingNode &&
    plugin.contributions.settings.some(
      (field) => field.type === "select" && field.setupCommand,
    )
  );
}

export function currentSetup(setup: Setup, plugin?: PluginInfo) {
  return (
    plugin?.status === "enabled" &&
    plugin.activationId === setup.activationId &&
    plugin.id === setup.pluginId &&
    plugin.settingsValues[setup.key] === setup.saved
  );
}

let ticket = 0;
let connection = 0;
const INITIAL_STATE: PluginStoreState = {
  snapshotRevision: undefined,
  sidebarLinks: {},
  contextByChat: {},
  registryErrors: [],
  sidebarOwnedChats: {},
  sidebarVisibility: {},
  plugins: NO_PLUGINS,
  setups: {},
  chatEnabled: {},
  statusPills: NO_STATUS_PILLS,
  messageActionStates: NO_ACTION_STATES,
  pendingActions: {},
  actionFailures: {},
  historyAuthorities: {},
  loadState: "idle",
  loadError: null,
  installing: false,
  review: null,
  installFailure: null,
  pending: {},
  failures: {},
  dataRevision: {},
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

type ActionTarget = Pick<
  PluginActiveMessageAction,
  "pluginId" | "actionId" | "sessionId" | "messageId"
>;

/** Names one action of one plugin on one message. */
export function pluginActionKey(target: ActionTarget): string {
  const { pluginId, actionId, sessionId, messageId } = target;
  return JSON.stringify([pluginId, actionId, sessionId, messageId]);
}

/** The run of an action the host shows on a message, when it shows one. */
export function shownActionOf(
  state: Pick<PluginStoreState, "messageActionStates">,
  target: ActionTarget,
): PluginActiveMessageAction | undefined {
  return state.messageActionStates.find(
    (shown) =>
      shown.messageId === target.messageId &&
      shown.actionId === target.actionId &&
      shown.pluginId === target.pluginId &&
      shown.sessionId === target.sessionId,
  );
}

/**
 * The refused clicks that still say something. A stop's does while its run
 * is shown, and a start's until a later run begins.
 */
function standingFailures(
  state: PluginStoreState,
  snapshot: PluginHostSnapshot,
): Record<string, PluginActionFailure> {
  const known = new Set(snapshot.plugins.map((plugin) => plugin.id));
  const runs = (shown: readonly PluginActiveMessageAction[]) =>
    new Map(
      shown
        .filter((entry) => entry.active)
        .map((entry) => [pluginActionKey(entry), entry.generation]),
    );
  const before = runs(state.messageActionStates);
  const now = runs(snapshot.messageActionStates);
  return Object.fromEntries(
    Object.entries(state.actionFailures).filter(([key, { stop }]) => {
      if (!known.has(JSON.parse(key)[0])) return false;
      const run = now.get(key);
      return stop === undefined
        ? run === undefined || run === before.get(key)
        : run === stop;
    }),
  );
}

/**
 * The list as it was when nothing in it changed, so a run that starts or
 * stops redraws its own message and not every one on screen.
 */
function kept<T>(before: readonly T[], after: readonly T[]): readonly T[] {
  return JSON.stringify(before) === JSON.stringify(after) ? before : after;
}

export const usePluginStore = create<PluginStore>((set, get) => {
  /** The newest click of each action key. Only its outcome is shown. */
  const newestClick = new Map<string, symbol>();

  /**
   * Runs one operation on a plugin. Nothing is shown as done before the host
   * says so: a failure leaves the state as it was and is kept for the plugin's
   * own card or control. A second operation on a busy plugin is refused.
   */
  async function run<T>(
    pluginId: string,
    operation: PluginFailure["operation"],
    call: () => Promise<T>,
    apply: (state: PluginStoreState, result: T) => Partial<PluginStoreState>,
    scope: PluginFailureScope = {},
  ): Promise<boolean> {
    if (get().pending[pluginId]) return false;
    set((state) => ({
      pending: { ...state.pending, [pluginId]: operation },
      failures: without(state.failures, pluginId),
    }));
    const active = connection;
    const revision = get().snapshotRevision;
    try {
      const result = await call();
      set((state) => ({
        ...(active === connection && revision === state.snapshotRevision
          ? apply(state, result)
          : {}),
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

  /** Runs what a form asked for on a plugin that is not busy. */
  async function runForForm<T>(
    pluginId: string,
    operation: FormOperation,
    call: () => Promise<T>,
  ): Promise<{ ok: true; result: T } | PluginRefusal> {
    if (get().pending[pluginId]) return { ok: false, message: null };
    set((state) => ({
      pending: { ...state.pending, [pluginId]: operation },
    }));
    try {
      return { ok: true, result: await call() };
    } catch (error) {
      return { ok: false, message: pluginErrorText(error) };
    } finally {
      set((state) => ({ pending: without(state.pending, pluginId) }));
    }
  }

  const applyPlugin = (state: PluginStoreState, plugin: PluginInfo) => ({
    plugins: replacePlugin(state.plugins, plugin),
  });

  return {
    ...INITIAL_STATE,

    load: async () => {
      const read = ++ticket;
      set({ loadState: "loading", loadError: null });
      try {
        const snapshot = await listPlugins();
        if (read !== ticket) return false;
        get().applySnapshot(snapshot);
        return true;
      } catch (error) {
        if (read !== ticket) return false;
        set({
          loadState: "error",
          loadError: pluginErrorText(error),
        });
        return false;
      }
    },

    applySnapshot: (snapshot) => {
      const prior = get().snapshotRevision;
      if (
        prior &&
        (!snapshot.snapshotRevision ||
          BigInt(snapshot.snapshotRevision) < BigInt(prior))
      ) {
        if (get().loadState === "loading") set({ loadState: "ready" });
        return;
      }
      ++ticket;
      const known = new Set(snapshot.plugins.map((plugin) => plugin.id));
      set((state) => ({
        snapshotRevision: snapshot.snapshotRevision,
        contextByChat: snapshot.contextByChat ?? {},
        sidebarLinks: snapshot.sidebarLinks ?? {},
        registryErrors: snapshot.registryErrors ?? [],
        plugins: kept(state.plugins, snapshot.plugins),
        setups: Object.fromEntries(
          Object.entries(state.setups).filter(([, setup]) =>
            currentSetup(
              setup,
              snapshot.plugins.find((plugin) => plugin.id === setup.pluginId),
            ),
          ),
        ),
        chatEnabled: snapshot.chatEnabled,
        statusPills: snapshot.statusPills,
        messageActionStates: snapshot.messageActionStates,
        actionFailures: standingFailures(state, snapshot),
        historyAuthorities: snapshot.historyAuthorities,
        sidebarOwnedChats: snapshot.sidebarOwnedChats ?? {},
        sidebarVisibility: snapshot.sidebarVisibility ?? {},
        loadState: "ready",
        loadError: null,
        failures: Object.fromEntries(
          Object.entries(state.failures).filter(([id]) => known.has(id)),
        ),
      }));
    },

    install: async (packagePath) => {
      if (get().installing) return null;
      const before = get().plugins;
      let reviewed: PackageReview | undefined;
      set({ installing: true, installFailure: null });
      try {
        const plugin = await installPluginPackage(packagePath, (review) => {
          reviewed = review;
          set({ review });
        });
        set((state) => ({
          ...applyPlugin(state, plugin),
          installing: false,
          review: null,
        }));
        return plugin.id;
      } catch (error) {
        // Older hosts can reject after publishing the committed activation.
        // Never attribute a different package's crash to this review.
        const message = pluginErrorText(error);
        if (reviewed || (message === missingNode && (await get().load()))) {
          const added = get().plugins.filter(
            (plugin) =>
              (reviewed
                ? plugin.id === reviewed.id &&
                  plugin.version === reviewed.version &&
                  plugin.status === "crashed" &&
                  plugin.statusDetail === message
                : needsRuntime(plugin)) &&
              !before.some(
                (old) =>
                  old.id === plugin.id &&
                  old.activationId === plugin.activationId,
              ),
          );
          if (added.length === 1) {
            set({ installing: false, review: null });
            return added[0].id;
          }
        }
        set({
          installing: false,
          review: null,
          installFailure: { message },
        });
        return null;
      }
    },

    finishReview: async (review, proceed) => {
      if (get().review !== review) return;
      set({ review: null, installFailure: null });
      try {
        await finishPackageReview(review, proceed);
      } catch (error) {
        if (get().installing) {
          set({ review, installFailure: { message: pluginErrorText(error) } });
        }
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

    prepareRuntime: (plugin) =>
      run(
        plugin.id,
        "runtime",
        async () => {
          const current = () =>
            get().plugins.some(
              (item) =>
                item.id === plugin.id &&
                item.activationId === plugin.activationId &&
                needsRuntime(item),
            );
          if (!current()) return;
          try {
            await runDoctorFix("node-runtime", "command");
          } catch {
            // Startup can finish installing Node while the offer is open.
            // Doctor then refuses a redundant download. Check the actual
            // launch before reporting a failure, hiding diagnostic paths.
            if (!current()) return;
            try {
              return await restartPlugin(plugin.id);
            } catch {
              throw new Error();
            }
          }
          if (current()) return restartPlugin(plugin.id);
        },
        (state, updated) => (updated ? applyPlugin(state, updated) : {}),
      ),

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
          messageActionStates: state.messageActionStates.filter(
            (shown) => shown.pluginId !== pluginId,
          ),
          historyAuthorities: Object.fromEntries(
            Object.entries(state.historyAuthorities).filter(
              ([, keeper]) => keeper !== pluginId,
            ),
          ),
        }),
      ),

    setChatEnabled: (pluginId, sessionId, enabled, sidebarTicket) =>
      run(
        pluginId,
        "chatToggle",
        () =>
          sidebarTicket
            ? setPluginChatEnabled(pluginId, sessionId, enabled, sidebarTicket)
            : setPluginChatEnabled(pluginId, sessionId, enabled),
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

    invokeAction: async (invocation) => {
      const key = pluginActionKey(invocation);
      const stop = invocation.on === false ? invocation.generation : undefined;
      const click = Symbol(key);
      newestClick.set(key, click);
      set((state) => ({
        pendingActions: {
          ...state.pendingActions,
          [key]: stop === undefined ? "start" : { stop },
        },
        actionFailures: without(state.actionFailures, key),
      }));
      let failure: PluginActionFailure | null = null;
      try {
        await invokePluginAction(invocation);
      } catch (error) {
        failure = { message: pluginErrorText(error), stop };
      }
      if (newestClick.get(key) === click) {
        newestClick.delete(key);
        set((state) => {
          const shown = shownActionOf(state, invocation);
          // The run may have ended by itself while its stop was refused.
          const over =
            stop !== undefined && !(shown?.active && shown.generation === stop);
          return {
            pendingActions: without(state.pendingActions, key),
            actionFailures:
              failure && !over
                ? { ...state.actionFailures, [key]: failure }
                : state.actionFailures,
          };
        });
      }
      return failure === null;
    },

    runCommand: async (invocation) => {
      const outcome = await runForForm(invocation.pluginId, "command", () =>
        invokePluginAction(invocation),
      );
      if (outcome.ok) {
        set((state) => ({
          dataRevision: {
            ...state.dataRevision,
            [invocation.pluginId]:
              (state.dataRevision[invocation.pluginId] ?? 0) + 1,
          },
        }));
      }
      return outcome;
    },

    setSetting: async (pluginId, key, value) => {
      const outcome = await runForForm(pluginId, "setting", async () => {
        const plugin = await setPluginSetting(pluginId, key, value);
        // A replacement can activate while the old process checks a setting.
        const current = get().plugins.find((item) => item.id === pluginId);
        if (current && current.activationId === plugin.activationId) {
          set((state) => applyPlugin(state, plugin));
        }
      });
      if (outcome.ok) {
        set((state) => ({
          dataRevision: {
            ...state.dataRevision,
            [pluginId]: (state.dataRevision[pluginId] ?? 0) + 1,
          },
        }));
      }
      return outcome.ok ? { ok: true } : outcome;
    },

    dismissFailure: (pluginId) =>
      set((state) => ({ failures: without(state.failures, pluginId) })),

    dismissInstallFailure: () => set({ installFailure: null }),
  };
});

/** Puts the store back to its first state. For tests. */
export function resetPluginStore() {
  ++ticket;
  ++connection;
  usePluginStore.setState(INITIAL_STATE);
}

/** Whether an action of a plugin runs, or has failed, on the message. */
export function useMessageActionLive(
  sessionId: string | undefined,
  messageId: string,
): boolean {
  return usePluginStore(
    (state) =>
      state.messageActionStates.some(
        (shown) =>
          shown.sessionId === sessionId && shown.messageId === messageId,
      ) ||
      Object.keys(state.actionFailures).some((key) => {
        const [, , failedIn, failedOn] = JSON.parse(key);
        return failedIn === sessionId && failedOn === messageId;
      }),
  );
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
  const current = ++connection;
  ++ticket;
  usePluginStore.setState({
    loadState: "loading",
    snapshotRevision: undefined,
  });
  const unlisten = await onPluginStateChanged((snapshot) => {
    if (current === connection)
      usePluginStore.getState().applySnapshot(snapshot);
  }).catch(async (error) => {
    // A retired listener must not start a newer read on the replacement connection.
    if (current === connection) await usePluginStore.getState().load();
    throw error;
  });
  if (current === connection) await usePluginStore.getState().load();
  return () => {
    if (current === connection) {
      ++ticket;
      ++connection;
    }
    unlisten();
  };
}

/** The name people know a plugin by: its manifest's, or else its id. */
export function pluginDisplayName(
  plugin: Pick<PluginInfo, "id" | "name">,
): string {
  return plugin.name?.trim() || plugin.id;
}
