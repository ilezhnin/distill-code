import type { PluginStatus } from "../api/plugins";

/** What the operator is told of a status its switch cannot show. */
interface PluginTrouble {
  labelKey: string;
  hintKey: string;
}

/** The statuses in which a plugin does not run though it may be wanted. */
export const PLUGIN_TROUBLES: Readonly<
  Record<PluginStatus, PluginTrouble | null>
> = {
  enabled: null,
  disabled: null,
  crashed: { labelKey: "status.crashed", hintKey: "statusHint.crashed" },
  tampered: { labelKey: "status.tampered", hintKey: "statusHint.tampered" },
  incompatible: {
    labelKey: "status.incompatible",
    hintKey: "statusHint.incompatible",
  },
  "migration-failed": {
    labelKey: "status.migrationFailed",
    hintKey: "statusHint.migrationFailed",
  },
};

/** A crashed plugin is still switched on: it only stopped running. */
export const isSwitchedOn = (status: PluginStatus) =>
  status === "enabled" || status === "crashed";
