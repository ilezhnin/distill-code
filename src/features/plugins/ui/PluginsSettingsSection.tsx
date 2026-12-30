import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Puzzle } from "lucide-react";
import { useAttachmentDropTarget } from "@/features/chat/hooks/useAttachmentDropTarget";
import { cn } from "@/shared/lib/cn";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { SettingsPage } from "@/shared/ui/SettingsPage";
import { usePluginStore } from "../stores/pluginStore";
import { PluginDetail } from "./PluginDetail";
import { PluginList } from "./PluginList";

const PACKAGE_EXTENSION = "flockplugin";

/** Asks for a package file. Nothing chosen comes back as null. */
async function pickPluginPackagePath(fileType: string): Promise<string | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: fileType, extensions: [PACKAGE_EXTENSION] }],
  });
  return typeof selected === "string" ? selected : null;
}

/** The Plugins page of Settings: the installed plugins, or one of them. */
export function PluginsSettingsSection({
  sessionId = null,
}: {
  /** The chat that is open, which a plugin's command is run in. */
  sessionId?: string | null;
}) {
  const { t } = useTranslation("plugins");
  const page = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [leftId, setLeftId] = useState<string | null>(null);
  const [dropRefused, setDropRefused] = useState(false);
  const plugins = usePluginStore((state) => state.plugins);
  const registryErrors = usePluginStore((s) => s.registryErrors);
  const restart = usePluginStore((s) => s.restart);
  const loadState = usePluginStore((state) => state.loadState);
  const loadError = usePluginStore((state) => state.loadError);
  const installing = usePluginStore((state) => state.installing);
  const installFailure = usePluginStore((state) => state.installFailure);
  const load = usePluginStore((state) => state.load);
  const install = usePluginStore((state) => state.install);
  const dismissInstallFailure = usePluginStore(
    (state) => state.dismissInstallFailure,
  );
  // One the host no longer lists shows the list again.
  const selected = plugins.find((plugin) => plugin.id === selectedId);

  useEffect(() => {
    void load();
  }, [load]);

  const installPackage = async (packagePath: string) => {
    setDropRefused(false);
    const installedId = await install(packagePath);
    if (installedId) setSelectedId(installedId);
  };

  const installFromFile = async () => {
    const packagePath = await pickPluginPackagePath(t("page.fileType"));
    if (packagePath) await installPackage(packagePath);
  };

  const { isAttachmentDragOver } = useAttachmentDropTarget({
    disabled: installing,
    targetRef: page,
    bindTargetEvents: true,
    // The host installs from a path, which such a file does not have.
    onDropFiles: () => setDropRefused(true),
    onDropPaths: (paths) => {
      const [path] = paths;
      if (
        paths.length === 1 &&
        path.toLowerCase().endsWith(`.${PACKAGE_EXTENSION}`)
      ) {
        void installPackage(path);
      } else {
        dismissInstallFailure();
        setDropRefused(true);
      }
    },
  });

  const installButton = (
    <Button
      type="button"
      variant="primary"
      feedbackState={installing ? "loading" : "idle"}
      loadingLabel={t("page.installing")}
      onClick={() => void installFromFile()}
    >
      {t("page.install")}
    </Button>
  );
  const isEmpty =
    loadState === "ready" &&
    plugins.length === 0 &&
    registryErrors.length === 0;

  const notices = (
    <>
      {dropRefused || installFailure ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            <p>{t(dropRefused ? "page.dropRefused" : "page.installFailed")}</p>
            {!dropRefused && installFailure?.message ? (
              <p>{installFailure.message}</p>
            ) : null}
            <Button
              type="button"
              variant="alert"
              size="sm"
              onClick={() => {
                setDropRefused(false);
                dismissInstallFailure();
              }}
            >
              {t("card.dismiss")}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {registryErrors.map(({ pluginId }) => (
        <Alert key={pluginId} role="alert" variant="destructive">
          <AlertDescription>
            {t("page.registryFailed", { name: pluginId })}
            <Button
              type="button"
              variant="alert"
              size="sm"
              onClick={() => void restart(pluginId).then(() => load())}
            >
              {t("page.retry")}
            </Button>
          </AlertDescription>
        </Alert>
      ))}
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
    </>
  );

  return (
    <div
      ref={page}
      data-slot="plugins-page"
      data-drag-over={isAttachmentDragOver ? "true" : undefined}
      className={cn(
        "relative min-h-full rounded-md",
        isAttachmentDragOver &&
          "outline-2 outline-offset-8 outline-dashed outline-ring",
      )}
    >
      {selected ? (
        <div className="space-y-4">
          {notices}
          <PluginDetail
            key={selected.id}
            plugin={selected}
            sessionId={sessionId}
            onBack={() => {
              setLeftId(selected.id);
              setSelectedId(null);
            }}
          />
        </div>
      ) : (
        <SettingsPage
          title={t("page.title")}
          description={t("page.description")}
          actions={isEmpty ? undefined : installButton}
        >
          <div className="space-y-4">
            {notices}

            {loadState === "loading" && plugins.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("page.loading")}
              </p>
            ) : null}

            {isEmpty ? (
              <Card>
                <CardContent className="flex flex-col items-center gap-3 text-center">
                  <Puzzle
                    aria-hidden="true"
                    className="size-6 text-muted-foreground"
                  />
                  <p className="text-sm">{t("page.emptyTitle")}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("page.empty")}
                  </p>
                  {installButton}
                </CardContent>
              </Card>
            ) : null}

            {plugins.length > 0 ? (
              <PluginList
                plugins={plugins}
                focusedId={leftId}
                onOpen={setSelectedId}
              />
            ) : null}

            {loadState === "ready" ? (
              <p className="text-xs text-muted-foreground">
                {t("page.dropHint")}
              </p>
            ) : null}
          </div>
        </SettingsPage>
      )}
      {isAttachmentDragOver ? (
        <p
          role="status"
          className="pointer-events-none absolute inset-x-0 top-2 mx-auto w-fit rounded-md bg-popover px-3 py-1.5 text-sm text-popover-foreground"
        >
          {t("page.dropNow")}
        </p>
      ) : null}
    </div>
  );
}
