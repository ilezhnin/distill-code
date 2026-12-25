import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { SettingsPage } from "@/shared/ui/SettingsPage";
import { SettingsSection } from "@/shared/ui/settings-section";
import { usePluginStore } from "../stores/pluginStore";
import { PluginCard } from "./PluginCard";

/** Asks for a package file. Nothing chosen comes back as null. */
async function pickPluginPackagePath(): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({ multiple: false, directory: false });
  return typeof selected === "string" ? selected : null;
}

/** The Plugins page of Settings: install a package, then manage each plugin. */
export function PluginsSettingsSection({
  sessionId = null,
}: {
  /** The chat that is open, which a plugin's command is run in. */
  sessionId?: string | null;
}) {
  const { t } = useTranslation("plugins");
  const plugins = usePluginStore((state) => state.plugins);
  const loadState = usePluginStore((state) => state.loadState);
  const loadError = usePluginStore((state) => state.loadError);
  const installing = usePluginStore((state) => state.installing);
  const installFailure = usePluginStore((state) => state.installFailure);
  const load = usePluginStore((state) => state.load);
  const install = usePluginStore((state) => state.install);
  const dismissInstallFailure = usePluginStore(
    (state) => state.dismissInstallFailure,
  );

  useEffect(() => {
    void load();
  }, [load]);

  const installFromFile = async () => {
    const packagePath = await pickPluginPackagePath();
    if (packagePath) await install(packagePath);
  };

  return (
    <SettingsPage
      title={t("page.title")}
      description={t("page.description")}
      actions={
        <Button
          type="button"
          variant="primary"
          feedbackState={installing ? "loading" : "idle"}
          loadingLabel={t("page.installing")}
          onClick={() => void installFromFile()}
        >
          {t("page.install")}
        </Button>
      }
    >
      <div className="space-y-4">
        {installFailure ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>
              <p>{t("page.installFailed")}</p>
              {installFailure.message ? <p>{installFailure.message}</p> : null}
              <Button
                type="button"
                variant="alert"
                size="sm"
                onClick={dismissInstallFailure}
              >
                {t("card.dismiss")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {loadState === "error" ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>
              <p>{t("page.loadFailed")}</p>
              {loadError ? <p>{loadError}</p> : null}
              <Button
                type="button"
                variant="alert"
                size="sm"
                onClick={() => void load()}
              >
                {t("page.retry")}
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {loadState === "loading" && plugins.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("page.loading")}</p>
        ) : null}

        {loadState === "ready" && plugins.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("page.empty")}</p>
        ) : null}

        {plugins.length > 0 ? (
          <SettingsSection>
            {plugins.map((plugin) => (
              <PluginCard
                key={plugin.id}
                plugin={plugin}
                sessionId={sessionId}
              />
            ))}
          </SettingsSection>
        ) : null}
      </div>
    </SettingsPage>
  );
}
