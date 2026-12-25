import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** What the host says about an installed plugin's condition. */
export type PluginStatus =
  | "enabled"
  | "disabled"
  | "crashed"
  | "tampered"
  | "incompatible"
  | "migration-failed";

export const PLUGIN_STATUSES: readonly PluginStatus[] = [
  "enabled",
  "disabled",
  "crashed",
  "tampered",
  "incompatible",
  "migration-failed",
];

/** Icons a contribution may name. Anything else falls back to the default. */
export type PluginContributionIcon =
  | "audio"
  | "bell"
  | "bolt"
  | "eye"
  | "message"
  | "microphone"
  | "sparkles"
  | "volume";

/** A switch the plugin adds to the chat composer toolbar. */
export interface PluginChatToolbarToggleDescriptor {
  id: string;
  label: string;
  description?: string;
  icon?: PluginContributionIcon;
}

/** An action the plugin adds under a chat message. */
export interface PluginMessageActionDescriptor {
  id: string;
  label: string;
  icon?: PluginContributionIcon;
  /** Whose messages get the action. Absent means both. */
  roles?: ("user" | "assistant")[];
}

/** A status pill the plugin may show in a chat. */
export interface PluginStatusPillDescriptor {
  id: string;
  label: string;
  icon?: PluginContributionIcon;
}

export type PluginSettingValue = string | number | boolean;

interface PluginSettingFieldBase {
  key: string;
  label: string;
  description?: string;
}

/** One field of a plugin's settings form, as its manifest describes it. */
export type PluginSettingField =
  | (PluginSettingFieldBase & { type: "boolean"; default?: boolean })
  | (PluginSettingFieldBase & {
      type: "string";
      default?: string;
      placeholder?: string;
    })
  | (PluginSettingFieldBase & {
      type: "number";
      default?: number;
      min?: number;
      max?: number;
      step?: number;
    })
  | (PluginSettingFieldBase & {
      type: "select";
      default?: string;
      options: { value: string; label: string }[];
    });

/** A command the plugin runs on request, as its manifest declares it. */
export interface PluginCommandDescriptor {
  id: string;
  label: string;
  description?: string;
}

export interface PluginContributions {
  chatToolbarToggles: PluginChatToolbarToggleDescriptor[];
  messageActions: PluginMessageActionDescriptor[];
  statusPills: PluginStatusPillDescriptor[];
  settings: PluginSettingField[];
  commands: PluginCommandDescriptor[];
}

/** An installed plugin as the host reports it. */
export interface PluginInfo {
  id: string;
  /** The name the manifest gives for people. The id is shown when absent. */
  name?: string;
  version: string;
  status: PluginStatus;
  /** Why the plugin is in a failed status, in the host's words. */
  statusDetail?: string;
  /** Permission names from the manifest, such as `chat.send`. */
  permissions: string[];
  /** The version a rollback returns to, when an earlier one is kept. */
  previousVersion?: string;
  contributions: PluginContributions;
  settingsValues: Record<string, PluginSettingValue>;
}

/** A pill a plugin is showing right now in one chat. */
export interface PluginActiveStatusPill {
  pluginId: string;
  pillId: string;
  sessionId: string;
  /** Text that replaces the descriptor's label while the pill is shown. */
  text?: string;
  tone?: "neutral" | "error";
}

/** Everything the renderer shows about plugins. */
export interface PluginHostSnapshot {
  plugins: PluginInfo[];
  /** Session id to the ids of the plugins switched on for that chat. */
  chatEnabled: Record<string, string[]>;
  statusPills: PluginActiveStatusPill[];
  /**
   * Session id to the id of the plugin that keeps that chat's history. Such a
   * chat writes nothing to the operator's memory.
   */
  historyAuthorities: Record<string, string>;
}

export interface PluginActionInvocation {
  pluginId: string;
  actionId: string;
  sessionId: string;
  messageId?: string;
  /** The object a command takes. */
  args?: Record<string, unknown>;
}

export const PLUGIN_STATE_EVENT = "plugin-state-changed";

export function listPlugins() {
  return invoke<PluginHostSnapshot>("plugin_list");
}

export function getPlugin(pluginId: string) {
  return invoke<PluginInfo>("plugin_get", { pluginId });
}

export function installPluginPackage(packagePath: string) {
  return invoke<PluginInfo>("plugin_install_package", { packagePath });
}

export function setPluginEnabled(pluginId: string, enabled: boolean) {
  return invoke<PluginInfo>("plugin_set_enabled", { pluginId, enabled });
}

export function rollbackPlugin(pluginId: string) {
  return invoke<PluginInfo>("plugin_rollback", { pluginId });
}

/** Removes the plugin's program. The host keeps the plugin's data. */
export function uninstallPlugin(pluginId: string) {
  return invoke<void>("plugin_uninstall", { pluginId });
}

export function restartPlugin(pluginId: string) {
  return invoke<PluginInfo>("plugin_restart", { pluginId });
}

export function setPluginChatEnabled(
  pluginId: string,
  sessionId: string,
  enabled: boolean,
) {
  return invoke<void>("plugin_set_chat_enabled", {
    pluginId,
    sessionId,
    enabled,
  });
}

/** Runs the action or command and answers what the plugin answered. */
export function invokePluginAction(invocation: PluginActionInvocation) {
  return invoke<unknown>("plugin_invoke_action", { ...invocation });
}

export function setPluginSetting(
  pluginId: string,
  key: string,
  value: PluginSettingValue,
) {
  return invoke<PluginInfo>("plugin_set_setting", { pluginId, key, value });
}

/** Calls back with the whole state each time the host changes it. */
export function onPluginStateChanged(
  callback: (snapshot: PluginHostSnapshot) => void,
) {
  return listen<PluginHostSnapshot>(PLUGIN_STATE_EVENT, (event) =>
    callback(event.payload),
  );
}
