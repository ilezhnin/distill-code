import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import { SettingsRow } from "@/shared/ui/settings-row";
import { Switch } from "@/shared/ui/switch";
import type { PluginInfo, PluginStatus } from "../api/plugins";
import {
  pluginDisplayName,
  usePluginStore,
  type PluginOperation,
} from "../stores/pluginStore";
import { PluginCommands } from "./PluginCommands";
import { PluginSettingsForm } from "./PluginSettingsForm";

const STATUS_LABEL_KEYS = {
  enabled: "status.enabled",
  disabled: "status.disabled",
  crashed: "status.crashed",
  tampered: "status.tampered",
  incompatible: "status.incompatible",
  "migration-failed": "status.migrationFailed",
} as const satisfies Record<PluginStatus, string>;

const STATUS_HINT_KEYS = {
  enabled: null,
  disabled: null,
  crashed: "statusHint.crashed",
  tampered: "statusHint.tampered",
  incompatible: "statusHint.incompatible",
  "migration-failed": "statusHint.migrationFailed",
} as const satisfies Record<PluginStatus, string | null>;

const FAILURE_KEYS = {
  enable: "failure.enable",
  disable: "failure.disable",
  rollback: "failure.rollback",
  restart: "failure.restart",
  uninstall: "failure.uninstall",
  chatToggle: "failure.chatToggle",
  action: "failure.action",
  setting: "failure.setting",
} as const satisfies Record<PluginOperation, string>;

/** Manifest permission names to the keys of their plain descriptions. */
const PERMISSION_KEYS: Record<string, string> = {
  ui: "permissions.ui",
  "chat.events:text": "permissions.chatEvents",
  "chat.message:read": "permissions.chatMessage",
  "chat.input": "permissions.chatInput",
  "chat.history:read": "permissions.chatHistory",
  "chat.send": "permissions.chatSend",
  notify: "permissions.notify",
  "device.audio": "permissions.deviceAudio",
  network: "permissions.network",
  "process.spawn": "permissions.processSpawn",
  background: "permissions.background",
};

function statusBadgeVariant(status: PluginStatus) {
  if (status === "enabled") return "secondary";
  if (status === "disabled") return "outline";
  return "destructive";
}

/** One installed plugin: what it is, what it asks for and what can be done. */
export function PluginCard({
  plugin,
  sessionId = null,
}: {
  plugin: PluginInfo;
  /** The chat that is open, which a command run from here is run in. */
  sessionId?: string | null;
}) {
  const { t } = useTranslation("plugins");
  const [confirmingUninstall, setConfirmingUninstall] = useState(false);
  const operation = usePluginStore((state) => state.pending[plugin.id]);
  const failure = usePluginStore((state) => state.failures[plugin.id]);
  const setEnabled = usePluginStore((state) => state.setEnabled);
  const rollback = usePluginStore((state) => state.rollback);
  const restart = usePluginStore((state) => state.restart);
  const uninstall = usePluginStore((state) => state.uninstall);
  const dismissFailure = usePluginStore((state) => state.dismissFailure);

  const name = pluginDisplayName(plugin);
  const busy = Boolean(operation);
  // A crashed plugin is still switched on: it only stopped running.
  const switchedOn = plugin.status === "enabled" || plugin.status === "crashed";
  const hintKey = STATUS_HINT_KEYS[plugin.status];

  return (
    <SettingsRow
      data-slot="plugin-card"
      data-plugin-status={plugin.status}
      align="start"
      label={
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="truncate">{name}</span>
          <Badge variant={statusBadgeVariant(plugin.status)}>
            {t(STATUS_LABEL_KEYS[plugin.status])}
          </Badge>
        </span>
      }
      description={
        <>
          {plugin.description ? (
            <span className="block">{plugin.description}</span>
          ) : null}
          <span className="block">
            {t("card.identity", { id: plugin.id, version: plugin.version })}
          </span>
        </>
      }
      action={
        <Switch
          aria-label={t(switchedOn ? "card.disable" : "card.enable", { name })}
          checked={switchedOn}
          disabled={busy}
          onCheckedChange={(checked) => void setEnabled(plugin.id, checked)}
        />
      }
      details={
        <div className="space-y-3">
          {hintKey ? (
            <Alert variant="warning">
              <AlertDescription>
                <p>{t(hintKey)}</p>
                {plugin.statusDetail ? <p>{plugin.statusDetail}</p> : null}
              </AlertDescription>
            </Alert>
          ) : null}

          <div data-slot="plugin-permissions">
            <p className="text-xs text-muted-foreground">
              {plugin.permissions.length > 0
                ? t("card.permissionsTitle")
                : t("card.noPermissions")}
            </p>
            {plugin.permissions.length > 0 ? (
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                {plugin.permissions.map((permission) => (
                  <li key={permission}>
                    {PERMISSION_KEYS[permission]
                      ? t(PERMISSION_KEYS[permission])
                      : t("permissions.unknown", { name: permission })}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <PluginSettingsForm plugin={plugin} />

          <PluginCommands plugin={plugin} sessionId={sessionId} />

          <div className="flex flex-wrap items-center gap-2">
            {plugin.status === "crashed" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                feedbackState={operation === "restart" ? "loading" : "idle"}
                loadingLabel={t("card.restarting")}
                onClick={() => void restart(plugin.id)}
              >
                {t("card.restart")}
              </Button>
            ) : null}
            {plugin.previousVersion ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                feedbackState={operation === "rollback" ? "loading" : "idle"}
                loadingLabel={t("card.rollingBack")}
                onClick={() => void rollback(plugin.id)}
              >
                {t("card.rollback", { version: plugin.previousVersion })}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              destructive
              disabled={busy}
              feedbackState={operation === "uninstall" ? "loading" : "idle"}
              loadingLabel={t("card.uninstalling")}
              onClick={() => setConfirmingUninstall(true)}
            >
              {t("card.uninstall")}
            </Button>
            <span className="text-xs text-muted-foreground">
              {t("card.uninstallKeepsData")}
            </span>
          </div>
          {plugin.previousVersion ? (
            <p
              data-slot="plugin-rollback-note"
              className="text-xs text-muted-foreground"
            >
              {t("card.rollbackKeepsData")}
            </p>
          ) : null}

          {failure ? (
            <Alert variant="destructive" role="alert">
              <AlertDescription>
                <p>{t(FAILURE_KEYS[failure.operation], { name })}</p>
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
          ) : null}

          <ConfirmDialog
            open={confirmingUninstall}
            onOpenChange={setConfirmingUninstall}
            title={t("uninstallDialog.title", { name })}
            description={t("uninstallDialog.description")}
            cancelLabel={t("uninstallDialog.cancel")}
            confirmLabel={t("uninstallDialog.confirm")}
            onConfirm={() => {
              setConfirmingUninstall(false);
              void uninstall(plugin.id);
            }}
          />
        </div>
      }
    />
  );
}
