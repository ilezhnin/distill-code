import { z } from "zod/v4";

import { FLOCKCTL_BOUNDS } from "../helpers";
import { CommandError, defineCommand } from "../types";

const getPluginSchema = z
  .object({
    plugin_id: z
      .string()
      .trim()
      .min(1)
      .max(FLOCKCTL_BOUNDS.id)
      .describe("Id of the plugin to read (from list)."),
  })
  .strict();

interface PluginControl {
  id: string;
  label: string;
}

interface GetPluginResult {
  plugin_id: string;
  name: string;
  version: string;
  status:
    | "enabled"
    | "disabled"
    | "crashed"
    | "tampered"
    | "incompatible"
    | "migration-failed";
  /** Why the plugin is in a failed status; null when it is not. */
  status_detail: string | null;
  /** The version a rollback returns to; null when none is kept. */
  previous_version: string | null;
  permissions: string[];
  /** Ids of the chats the plugin is switched on for. */
  enabled_session_ids: string[];
  chat_toolbar_toggles: PluginControl[];
  message_actions: PluginControl[];
  status_pills: PluginControl[];
  /** The fields of the plugin's settings form; their values are not given. */
  settings: Array<{
    key: string;
    label: string;
    type: "boolean" | "string" | "number" | "select";
  }>;
}

const controls = (items: readonly PluginControl[]): PluginControl[] =>
  items.map(({ id, label }) => ({ id, label }));

export const getPluginCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "Read one installed plugin: status, permissions, what it adds",
  description:
    "Read one installed plugin: its status, the permissions it was given " +
    "and the controls and settings it adds; does not change anything on " +
    "screen.",
  helpFooter: `Example:
  flockctl plugin get --plugin-id <plugin-id> --json

Result:
  {"plugin_id": "...", "name": "...", "version": "...",
   "status": "enabled"|"disabled"|"crashed"|"tampered"|
             "incompatible"|"migration-failed",
   "status_detail": "..."|null, "previous_version": "..."|null,
   "permissions": ["..."], "enabled_session_ids": ["..."],
   "chat_toolbar_toggles": [{"id": "...", "label": "..."}],
   "message_actions": [{"id": "...", "label": "..."}],
   "status_pills": [{"id": "...", "label": "..."}],
   "settings": [{"key": "...", "label": "...",
                 "type": "boolean"|"string"|"number"|"select"}]}
  "settings" names the fields of the plugin's settings form; the values
  the user gave are not returned. An unknown id fails with
  "plugin_not_found".`,
  schema: getPluginSchema,
  execute: async (args): Promise<GetPluginResult> => {
    const { listPlugins } = await import("@/features/plugins/api/plugins");
    const { plugins, chatEnabled } = await listPlugins();
    const plugin = plugins.find((candidate) => candidate.id === args.plugin_id);
    if (!plugin) {
      throw new CommandError(
        "plugin_not_found",
        `No plugin "${args.plugin_id}"; list plugins with \`flockctl plugin list\`.`,
      );
    }
    return {
      plugin_id: plugin.id,
      name: plugin.name ?? plugin.id,
      version: plugin.version,
      status: plugin.status,
      status_detail: plugin.statusDetail ?? null,
      previous_version: plugin.previousVersion ?? null,
      permissions: [...plugin.permissions],
      enabled_session_ids: Object.entries(chatEnabled)
        .filter(([, pluginIds]) => pluginIds.includes(plugin.id))
        .map(([sessionId]) => sessionId),
      chat_toolbar_toggles: controls(plugin.contributions.chatToolbarToggles),
      message_actions: controls(plugin.contributions.messageActions),
      status_pills: controls(plugin.contributions.statusPills),
      settings: plugin.contributions.settings.map((field) => ({
        key: field.key,
        label: field.label,
        type: field.type,
      })),
    };
  },
});
