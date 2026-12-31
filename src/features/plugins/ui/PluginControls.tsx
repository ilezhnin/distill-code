import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Switch } from "@/shared/ui/switch";
import type { PluginInfo } from "../api/plugins";
import { isSwitchedOn } from "../lib/pluginStatus";
import {
  pluginDisplayName,
  usePluginStore,
  type PluginFailure,
} from "../stores/pluginStore";

const FAILURE_KEYS = {
  enable: "failure.enable",
  disable: "failure.disable",
  rollback: "failure.rollback",
  restart: "failure.restart",
  runtime: "setup.runtimeFailed",
  uninstall: "failure.uninstall",
  chatToggle: "failure.chatToggle",
} as const satisfies Record<PluginFailure["operation"], string>;

/** Turns a plugin on or off for the whole app. */
export function PluginSwitch({ plugin }: { plugin: PluginInfo }) {
  const { t } = useTranslation("plugins");
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const setEnabled = usePluginStore((state) => state.setEnabled);
  const on = isSwitchedOn(plugin.status);

  return (
    <Switch
      aria-label={t(on ? "card.disable" : "card.enable", {
        name: pluginDisplayName(plugin),
      })}
      checked={on}
      disabled={busy}
      onCheckedChange={(checked) => void setEnabled(plugin.id, checked)}
    />
  );
}

/** What was refused last on a plugin, in the host's words, until dismissed. */
export function PluginFailureAlert({ plugin }: { plugin: PluginInfo }) {
  const { t } = useTranslation("plugins");
  const failure = usePluginStore((state) => state.failures[plugin.id]);
  const dismissFailure = usePluginStore((state) => state.dismissFailure);
  if (!failure) return null;

  return (
    <Alert variant="destructive" role="alert">
      <AlertDescription>
        <p>
          {t(FAILURE_KEYS[failure.operation], {
            name: pluginDisplayName(plugin),
          })}
        </p>
        {failure.message ? <p>{failure.message}</p> : null}
        <Button
          type="button"
          variant="alert"
          size="sm"
          onClick={() => dismissFailure(plugin.id)}
        >
          {t("card.dismiss")}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
