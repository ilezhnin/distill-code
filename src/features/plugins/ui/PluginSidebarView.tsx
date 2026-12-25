import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { MessageSquare, Moon, Plus, Settings2 } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { PageHeader, PageShell } from "@/shared/ui/page-shell";
import type { PluginInfo, PluginSidebarViewDescriptor } from "../api/plugins";
import {
  DEFAULT_ITEM_ARG,
  findSidebarView,
  primaryItem,
  type PluginSidebarItem,
} from "../lib/sidebarViewItems";
import {
  usePluginSidebarViewItems,
  usePluginSidebarViewStore,
} from "../stores/pluginSidebarViewStore";
import { isPluginActiveInChat, usePluginStore } from "../stores/pluginStore";
import {
  PluginSidebarConfigureDialog,
  PluginSidebarCreateDialog,
  hasConfigureSections,
} from "./PluginSidebarItemDialogs";
import { PluginSidebarItemMark } from "./PluginSidebarItemMark";

export interface PluginSidebarViewProps {
  pluginId: string;
  viewId: string;
  /** Makes a new chat without opening it, and answers its id. */
  onCreateChat: () => Promise<string | null>;
  onOpenChat: (sessionId: string) => void;
  /** Whether the chat an item is bound to can still be opened. */
  isChatAvailable?: (sessionId: string) => boolean;
}

/** The small print beside an item's name: its count and the quiet mark. */
function ItemFacts({ item }: { item: PluginSidebarItem }) {
  const { t } = useTranslation("plugins");
  return (
    <>
      {item.count !== undefined ? (
        <span className="text-xs tabular-nums text-muted-foreground">
          {t("sidebarView.messages", { count: item.count })}
        </span>
      ) : null}
      {item.quiet ? (
        <span
          role="img"
          aria-label={t("sidebarView.quiet")}
          title={t("sidebarView.quiet")}
          className="inline-flex text-muted-foreground"
        >
          <Moon aria-hidden="true" className="size-3.5" />
        </span>
      ) : null}
    </>
  );
}

function SectionHeading({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className="space-y-1">
      <h2 className="text-sm font-medium">{title}</h2>
      {description ? (
        <p className="text-sm text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}

function LoadedView({
  plugin,
  view,
  onCreateChat,
  onOpenChat,
  isChatAvailable,
}: {
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
} & Pick<
  PluginSidebarViewProps,
  "onCreateChat" | "onOpenChat" | "isChatAvailable"
>) {
  const { t } = useTranslation("plugins");
  const entry = usePluginSidebarViewItems(plugin.id, view);
  const load = usePluginSidebarViewStore((state) => state.load);
  const runCommand = usePluginStore((state) => state.runCommand);
  const setChatEnabled = usePluginStore((state) => state.setChatEnabled);
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const [creating, setCreating] = useState(false);
  const [configuring, setConfiguring] = useState<PluginSidebarItem | null>(
    null,
  );
  const [starting, setStarting] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const refresh = () => void load(plugin.id, view);
  // The page shows what the plugin has now, not what an earlier visit read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read once per page
  useEffect(() => {
    void load(plugin.id, view);
  }, [load, plugin.id, view.id]);

  const createCommand = plugin.contributions.commands.find(
    (command) => command.id === view.createCommand,
  );
  const canConfigure = hasConfigureSections(plugin, view);
  const createLabel = view.createLabel ?? t("sidebarView.create");

  const create = async () => {
    if (!createCommand) return;
    if ((createCommand.fields ?? []).length > 0) {
      setCreating(true);
      return;
    }
    setFailure(null);
    const outcome = await runCommand({
      pluginId: plugin.id,
      actionId: createCommand.id,
      sessionId: "",
    });
    if (!outcome.ok) {
      setFailure(outcome.message ?? t("sidebarView.createFailed"));
    }
    refresh();
  };

  const startChat = async (item: PluginSidebarItem) => {
    if (starting) return;
    setStarting(item.id);
    setFailure(null);
    const refuse = (message: string | null) =>
      setFailure(message ?? t("sidebarView.startFailed"));
    try {
      const bound =
        item.chatId && (isChatAvailable?.(item.chatId) ?? true)
          ? item.chatId
          : null;
      const sessionId = bound ?? (await onCreateChat());
      if (!sessionId) return refuse(null);
      if (!isPluginActiveInChat(usePluginStore.getState(), plugin, sessionId)) {
        const switched = await setChatEnabled(plugin.id, sessionId, true);
        if (!switched) {
          return refuse(
            usePluginStore.getState().failures[plugin.id]?.message ?? null,
          );
        }
      }
      if (view.startChatCommand) {
        const outcome = await runCommand({
          pluginId: plugin.id,
          actionId: view.startChatCommand,
          sessionId,
          args: {
            [view.itemArg ?? DEFAULT_ITEM_ARG]: item.id,
            bindChat: true,
          },
        });
        if (!outcome.ok) return refuse(outcome.message);
      }
      onOpenChat(sessionId);
      refresh();
    } catch (error) {
      refuse(error instanceof Error ? error.message : null);
    } finally {
      setStarting(null);
    }
  };

  const items = entry?.items ?? [];
  const primary = primaryItem(items);
  const others = items.filter((item) => item !== primary);
  const loading = entry === undefined || entry.state === "loading";

  const actions = (item: PluginSidebarItem, featured: boolean) => (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant={featured ? "primary" : "outline"}
        disabled={busy || starting !== null}
        feedbackState={starting === item.id ? "loading" : "idle"}
        loadingLabel={t("sidebarView.starting")}
        aria-label={t("sidebarView.startChatWith", { name: item.name })}
        onClick={() => void startChat(item)}
      >
        <MessageSquare aria-hidden="true" />
        {featured ? t("sidebarView.startChat") : t("sidebarView.chat")}
      </Button>
      {canConfigure ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t("sidebarView.configureItem", { name: item.name })}
          onClick={() => setConfiguring(item)}
        >
          <Settings2 aria-hidden="true" />
          {t("sidebarView.configure")}
        </Button>
      ) : null}
    </div>
  );

  return (
    <PageShell>
      <PageHeader
        title={view.label}
        description={view.description}
        actions={
          createCommand && items.length > 0 ? (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              onClick={() => void create()}
            >
              <Plus aria-hidden="true" />
              {createLabel}
            </Button>
          ) : undefined
        }
      />

      {failure ? (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      ) : null}

      {entry?.state === "error" ? (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className="text-sm text-destructive">
              {entry.message ?? t("sidebarView.loadFailed")}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={refresh}>
              {t("page.retry")}
            </Button>
          </CardContent>
        </Card>
      ) : items.length === 0 ? (
        loading ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("sidebarView.loading")}
          </p>
        ) : (
          <Card data-slot="plugin-sidebar-view-empty">
            <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
              <h2 className="text-base font-medium">
                {view.emptyTitle ?? t("sidebarView.emptyTitle")}
              </h2>
              <p className="max-w-md text-sm text-muted-foreground">
                {view.emptyDescription ?? t("sidebarView.emptyDescription")}
              </p>
              {createCommand ? (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => void create()}
                >
                  <Plus aria-hidden="true" />
                  {createLabel}
                </Button>
              ) : null}
            </CardContent>
          </Card>
        )
      ) : (
        <>
          {primary ? (
            <section
              className="space-y-3"
              aria-label={
                view.primarySectionTitle ?? t("sidebarView.primaryTitle")
              }
            >
              <SectionHeading
                title={
                  view.primarySectionTitle ?? t("sidebarView.primaryTitle")
                }
                description={view.primarySectionDescription}
              />
              <Card data-slot="plugin-sidebar-view-primary">
                <CardContent className="flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="secondary">
                      {t("sidebarView.primaryBadge")}
                    </Badge>
                    <div className="flex items-center gap-2">
                      <ItemFacts item={primary} />
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <PluginSidebarItemMark item={primary} size="lg" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-lg font-medium">
                        {primary.name}
                      </p>
                      {primary.subtitle ? (
                        <p className="truncate text-sm text-muted-foreground">
                          {primary.subtitle}
                        </p>
                      ) : null}
                    </div>
                    {actions(primary, true)}
                  </div>
                </CardContent>
              </Card>
            </section>
          ) : null}

          {others.length > 0 ? (
            <section
              className="space-y-3"
              aria-label={
                view.secondarySectionTitle ?? t("sidebarView.secondaryTitle")
              }
            >
              <SectionHeading
                title={
                  view.secondarySectionTitle ?? t("sidebarView.secondaryTitle")
                }
                description={view.secondarySectionDescription}
              />
              <Card data-slot="plugin-sidebar-view-list">
                <CardContent className="p-0">
                  <ul className="divide-y">
                    {others.map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center gap-3 px-4 py-3"
                      >
                        <PluginSidebarItemMark item={item} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-sm font-medium">
                              {item.name}
                            </p>
                            <ItemFacts item={item} />
                          </div>
                          {item.subtitle ? (
                            <p className="truncate text-xs text-muted-foreground">
                              {item.subtitle}
                            </p>
                          ) : null}
                        </div>
                        {actions(item, false)}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            </section>
          ) : null}
        </>
      )}

      {createCommand ? (
        <PluginSidebarCreateDialog
          plugin={plugin}
          view={view}
          command={createCommand}
          open={creating}
          onOpenChange={setCreating}
          onCreated={refresh}
        />
      ) : null}
      <PluginSidebarConfigureDialog
        plugin={plugin}
        view={view}
        item={configuring}
        onOpenChange={(open) => {
          if (!open) setConfiguring(null);
        }}
        onChanged={refresh}
      />
    </PageShell>
  );
}

/**
 * The page of a plugin's sidebar view: the items the plugin lists, one of
 * them featured, with a chat and a dialog of settings for each. It shows
 * nothing once the plugin stops running: the app leaves the page then.
 */
export function PluginSidebarView({
  pluginId,
  viewId,
  ...handlers
}: PluginSidebarViewProps) {
  const plugins = usePluginStore((state) => state.plugins);
  const found = useMemo(
    () => findSidebarView(plugins, pluginId, viewId),
    [plugins, pluginId, viewId],
  );
  if (!found) return null;
  return (
    <LoadedView
      key={`${pluginId}/${viewId}`}
      plugin={found.plugin}
      view={found.view}
      {...handlers}
    />
  );
}
