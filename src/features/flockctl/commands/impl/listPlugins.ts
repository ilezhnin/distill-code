import { z } from "zod/v4";

import { defineCommand } from "../types";

const listPluginsSchema = z.object({}).strict();

interface ListPluginsResult {
  plugins: Array<{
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
  }>;
}

export const listPluginsCommand = defineCommand({
  effect: "read",
  visibility: "none",
  destructive: false,
  summary: "List the installed plugins with their version and status",
  description:
    "List the plugins installed in Flock with their version and status; " +
    'does not change anything on screen. Read one plugin with action "get".',
  helpFooter: `Example:
  flockctl plugin list --json

Result:
  {"plugins": [{"plugin_id": "...", "name": "...", "version": "...",
                "status": "enabled"|"disabled"|"crashed"|"tampered"|
                          "incompatible"|"migration-failed",
                "status_detail": "..."|null}, ...]}
  Only an "enabled" plugin is running. "status_detail" says why a plugin
  is in a failed status. Installing, switching and removing plugins is
  done in the app's Settings, not from flockctl.`,
  schema: listPluginsSchema,
  execute: async (): Promise<ListPluginsResult> => {
    const { listPlugins } = await import("@/features/plugins/api/plugins");
    const { plugins } = await listPlugins();
    return {
      plugins: plugins.map((plugin) => ({
        plugin_id: plugin.id,
        name: plugin.name ?? plugin.id,
        version: plugin.version,
        status: plugin.status,
        status_detail: plugin.statusDetail ?? null,
      })),
    };
  },
});
