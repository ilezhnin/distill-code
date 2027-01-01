import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, MoreHorizontal } from "lucide-react";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { PageHeader } from "@/shared/ui/page-shell";
import { Spinner } from "@/shared/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import type { PluginInfo } from "../api/plugins";
import { visibleStandaloneCommands } from "../lib/pluginRules";
import { isSwitchedOn, PLUGIN_TROUBLES } from "../lib/pluginStatus";
import {
  needsRuntime,
  pluginDisplayName,
  usePluginStore,
  type PluginOperation,
} from "../stores/pluginStore";
import { PluginActionsTab } from "./PluginActionsTab";
import { PluginCollectionView } from "./PluginCollectionView";
import { PluginFailureAlert, PluginSwitch } from "./PluginControls";
import { PluginIconTile } from "./PluginIconTile";
import { PluginInfoTab } from "./PluginInfoTab";
import { PluginSettingsForm } from "./PluginSettingsForm";

/** What is said while an operation on the whole plugin goes on. */
const PROGRESS_KEYS: Partial<Record<PluginOperation, string>> = {
  enable: "card.enabling",
  disable: "card.disabling",
  runtime: "setup.runtimeProgress",
  restart: "card.restarting",
  rollback: "card.rollingBack",
  uninstall: "card.uninstalling",
};

/** A collection's id is the plugin's to choose. It may be "settings" as well. */
const collectionTab = (id: string) => `collection:${id}`;

/** Whether the plugin runs, in words beside its name and not by color alone. */
function PluginStatusBadge({ plugin }: { plugin: PluginInfo }) {
  const { t } = useTranslation("plugins");
  const trouble = PLUGIN_TROUBLES[plugin.status];
  if (trouble) {
    return <Badge variant="destructive">{t(trouble.labelKey)}</Badge>;
  }
  return plugin.status === "enabled" ? (
    <Badge variant="secondary">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
      {t("status.enabled")}
    </Badge>
  ) : (
    <Badge variant="outline" className="text-muted-foreground">
      <span
        aria-hidden="true"
        className="size-1.5 rounded-full border border-current"
      />
      {t("status.disabled")}
    </Badge>
  );
}

/** One installed plugin: its switch, its rare actions, and all it offers. */
export function PluginDetail({
  plugin,
  sessionId,
  initialTab,
  tabRequest = 0,
  onBack,
}: {
  plugin: PluginInfo;
  /** The chat that is open, which a command run from here is run in. */
  sessionId: string | null;
  /** The tab a link asked for: a collection's id, or the name of a tab. */
  initialTab?: string;
  /** Counts such links, so that the same one can be followed again. */
  tabRequest?: number;
  onBack: () => void;
}) {
  const { t } = useTranslation("plugins");
  const back = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState<"rollback" | "uninstall" | null>(
    null,
  );
  const collections = plugin.contributions.collections ?? [];
  const tabNamed = (name: string | undefined) =>
    name && collections.some(({ id }) => id === name)
      ? collectionTab(name)
      : (name ?? null);
  const wantedTab = tabNamed(initialTab);
  const [chosenTab, setChosenTab] = useState(wantedTab);
  const operation = usePluginStore((state) => state.pending[plugin.id]);
  const rollback = usePluginStore((state) => state.rollback);
  const restart = usePluginStore((state) => state.restart);
  const prepareRuntime = usePluginStore((state) => state.prepareRuntime);
  const uninstall = usePluginStore((state) => state.uninstall);

  const name = pluginDisplayName(plugin);
  const { previousVersion } = plugin;
  const busy = Boolean(operation);
  const progressKey = operation && PROGRESS_KEYS[operation];
  const trouble = PLUGIN_TROUBLES[plugin.status];
  const canRestart = isSwitchedOn(plugin.status);
  const tabs: { id: string; label: string; content: ReactNode }[] = [];
  if (
    plugin.contributions.settings.length > 0 ||
    (plugin.status === "enabled" &&
      plugin.permissions.includes("decoration.render"))
  ) {
    tabs.push({
      id: "settings",
      label: t("detail.settings"),
      content: (
        <PluginSettingsForm
          plugin={plugin}
          onOpenTab={(id) => setChosenTab(tabNamed(id))}
        />
      ),
    });
  }
  for (const collection of collections) {
    tabs.push({
      id: collectionTab(collection.id),
      label: collection.label,
      content: (
        <PluginCollectionView
          plugin={plugin}
          collection={collection}
          sessionId={sessionId}
        />
      ),
    });
  }
  if (visibleStandaloneCommands(plugin.contributions).length > 0) {
    tabs.push({
      id: "actions",
      label: t("detail.tools"),
      content: <PluginActionsTab plugin={plugin} sessionId={sessionId} />,
    });
  }
  tabs.push({
    id: "info",
    label: t("detail.info"),
    content: <PluginInfoTab plugin={plugin} />,
  });
  const tab = tabs.find(({ id }) => id === chosenTab) ?? tabs[0];

  // The row that opened this is gone, and the focus with it.
  useEffect(() => back.current?.focus(), []);

  // A link can arrive while this page is open on another tab.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a repeated link counts as a new one
  useEffect(() => {
    if (wantedTab) setChosenTab(wantedTab);
  }, [wantedTab, tabRequest]);

  return (
    <div data-slot="plugin-detail" className="space-y-6">
      <div>
        <Button
          ref={back}
          type="button"
          variant="ghost"
          size="xs"
          flush
          leftIcon={<ArrowLeft />}
          onClick={onBack}
        >
          {t("detail.back")}
        </Button>
      </div>
      <PageHeader
        variant="detail"
        titleElement="div"
        title={
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <PluginIconTile plugin={plugin} />
            <h1 className="min-w-0 truncate font-display text-lg font-semibold tracking-tight">
              {name}
            </h1>
            <PluginStatusBadge plugin={plugin} />
            <span className="shrink-0 font-mono text-xs text-muted-foreground">
              {t("detail.version", { version: plugin.version })}
            </span>
          </div>
        }
        description={plugin.description}
        actions={
          <div className="flex items-center gap-3">
            {progressKey ? (
              <span
                role="status"
                className="flex items-center gap-2 text-xs text-muted-foreground"
              >
                <Spinner decorative className="size-3.5" />
                {t(progressKey)}
              </span>
            ) : null}
            <PluginSwitch plugin={plugin} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  aria-label={t("detail.more", { name })}
                >
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canRestart ? (
                  <DropdownMenuItem onSelect={() => void restart(plugin.id)}>
                    {t("card.restart")}
                  </DropdownMenuItem>
                ) : null}
                {previousVersion ? (
                  <DropdownMenuItem onSelect={() => setConfirming("rollback")}>
                    {t("card.rollback", { version: previousVersion })}
                  </DropdownMenuItem>
                ) : null}
                {canRestart || previousVersion ? (
                  <DropdownMenuSeparator />
                ) : null}
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => setConfirming("uninstall")}
                >
                  {t("card.uninstall")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />
      {trouble ? (
        <Alert variant="warning">
          <AlertDescription>
            {needsRuntime(plugin) ? (
              <>
                <p>{t("setup.runtime", { name, version: plugin.version })}</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void prepareRuntime(plugin)}
                >
                  {t("setup.runtimeStart")}
                </Button>
              </>
            ) : (
              <>
                <p>{t(trouble.hintKey, { name, version: plugin.version })}</p>
                {plugin.statusDetail ? <p>{plugin.statusDetail}</p> : null}
              </>
            )}
            {plugin.status === "crashed" && !needsRuntime(plugin) ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void restart(plugin.id)}
              >
                {t("card.restart")}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      <PluginFailureAlert plugin={plugin} />
      {tabs.length === 1 ? (
        tab.content
      ) : (
        <Tabs value={tab.id} onValueChange={setChosenTab} className="gap-6">
          <TabsList
            variant="weight"
            className="max-w-full flex-wrap justify-start gap-y-2"
          >
            {tabs.map(({ id, label }) => (
              <TabsTrigger key={id} variant="weight" value={id}>
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          {tabs.map(({ id, content }) => (
            <TabsContent key={id} value={id}>
              {content}
            </TabsContent>
          ))}
        </Tabs>
      )}
      <ConfirmDialog
        open={confirming === "rollback"}
        onOpenChange={(open) => setConfirming(open ? "rollback" : null)}
        title={t("rollbackDialog.title", { version: previousVersion })}
        description={t("rollbackDialog.description")}
        cancelLabel={t("rollbackDialog.cancel")}
        confirmLabel={t("rollbackDialog.confirm")}
        onConfirm={() => {
          setConfirming(null);
          void rollback(plugin.id);
        }}
      />
      <ConfirmDialog
        open={confirming === "uninstall"}
        onOpenChange={(open) => setConfirming(open ? "uninstall" : null)}
        title={t("uninstallDialog.title", { name })}
        description={t("uninstallDialog.description")}
        cancelLabel={t("uninstallDialog.cancel")}
        confirmLabel={t("uninstallDialog.confirm")}
        onConfirm={() => {
          setConfirming(null);
          void uninstall(plugin.id);
        }}
      />
    </div>
  );
}
