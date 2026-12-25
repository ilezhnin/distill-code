import { useTranslation } from "react-i18next";
import { Puzzle } from "lucide-react";
import { SettingsRow } from "@/shared/ui/settings-row";
import {
  SettingsSection,
  SettingsSections,
} from "@/shared/ui/settings-section";
import type { PluginInfo } from "../api/plugins";
import { PLUGIN_PERMISSIONS } from "../lib/pluginPermissions";

function PermissionRow({ name }: { name: string }) {
  const { t } = useTranslation("plugins");
  const permission = PLUGIN_PERMISSIONS[name];
  const Icon = permission?.icon ?? Puzzle;
  return (
    <SettingsRow
      density="compact"
      leading={
        <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
      }
      label={
        permission ? t(permission.titleKey) : t("permissions.unknown", { name })
      }
      description={permission ? t(permission.detailKey) : undefined}
    />
  );
}

/** What a plugin may do, who sees to it, and what the plugin is. */
export function PluginInfoTab({ plugin }: { plugin: PluginInfo }) {
  const { t } = useTranslation("plugins");
  const enforced = plugin.permissions.filter(
    (name) => PLUGIN_PERMISSIONS[name]?.enforced,
  );
  const stated = plugin.permissions.filter((name) => !enforced.includes(name));
  const facts = [
    { label: t("info.id"), value: plugin.id },
    { label: t("info.version"), value: plugin.version },
    ...(plugin.previousVersion
      ? [{ label: t("info.previous"), value: plugin.previousVersion }]
      : []),
  ];

  return (
    <SettingsSections>
      {plugin.permissions.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("card.noPermissions")}
        </p>
      ) : null}
      {enforced.length > 0 ? (
        <SettingsSection title={t("info.enforced")}>
          {enforced.map((name) => (
            <PermissionRow key={name} name={name} />
          ))}
        </SettingsSection>
      ) : null}
      {stated.length > 0 ? (
        <SettingsSection title={t("info.stated")}>
          {stated.map((name) => (
            <PermissionRow key={name} name={name} />
          ))}
        </SettingsSection>
      ) : null}
      <SettingsSection title={t("info.about")}>
        {facts.map(({ label, value }) => (
          <SettingsRow
            key={label}
            density="compact"
            label={label}
            action={
              <span className="text-sm text-muted-foreground select-text">
                {value}
              </span>
            }
          />
        ))}
        <SettingsRow
          density="compact"
          label={t("info.data")}
          description={t("info.dataKept")}
        />
      </SettingsSection>
    </SettingsSections>
  );
}
