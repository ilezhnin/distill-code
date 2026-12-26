import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/button";
import { PageShell } from "@/shared/ui/page-shell";
import {
  ADD_TILE_CLASS,
  GALLERY_GRID_CLASS,
  GalleryAddButton,
} from "@/shared/ui/portrait-tile";
import type { PluginInfo, PluginSidebarViewDescriptor } from "../api/plugins";
import type { PluginViewTarget } from "../contributions/PluginSidebarNav";
import {
  DEFAULT_ITEM_ARG,
  findSidebarView,
  type PluginSidebarItem,
} from "../lib/sidebarViewItems";
import {
  sidebarViewKey,
  usePluginSidebarViewStore,
} from "../stores/pluginSidebarViewStore";
import { isPluginActiveInChat, usePluginStore } from "../stores/pluginStore";
import {
  PluginSidebarCreateDialog,
  PluginSidebarDeleteDialog,
} from "./PluginSidebarItemDialogs";
import {
  PluginSidebarItemCard,
  type SidebarItemActions,
} from "./PluginSidebarItemCard";
import { PluginSidebarItemPage } from "./PluginSidebarItemPage";

export interface PluginSidebarViewProps extends PluginViewTarget {
  onNavigate: (target: PluginViewTarget) => void;
  onCreateChat: () => Promise<string | null>;
  onOpenChat: (sessionId: string) => void;
  isChatAvailable?: (sessionId: string) => boolean;
}

function LoadedView({
  plugin,
  view,
  itemId,
  onNavigate,
  onCreateChat,
  onOpenChat,
  isChatAvailable,
}: {
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
} & Omit<PluginSidebarViewProps, "pluginId" | "viewId">) {
  const { t } = useTranslation("plugins");
  const entry = usePluginSidebarViewStore(
    (state) => state.entries[sidebarViewKey(plugin.id, view.id)],
  );
  const load = usePluginSidebarViewStore((state) => state.load);
  const runCommand = usePluginStore((state) => state.runCommand);
  const setChatEnabled = usePluginStore((state) => state.setChatEnabled);
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<PluginSidebarItem | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const target = { pluginId: plugin.id, viewId: view.id };
  const back = () => onNavigate(target);
  const refresh = () => void load(plugin.id, view);
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh on entry, independent of unrelated snapshot changes
  useEffect(() => {
    void load(plugin.id, view);
  }, [load, plugin.id, view.id, view.listCommand]);
  useEffect(() => {
    setFailure(null);
    setDeleting(null);
    if (itemId) setCreating(false);
  }, [itemId]);

  const createCommand = plugin.contributions.commands.find(
    (command) => command.id === view.createCommand,
  );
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

  const loading = !entry || entry.state === "loading";
  const selected = items.find((item) => item.id === itemId);
  const { primaryCommand, deleteCommand } = view;
  const apply = async (item: PluginSidebarItem, actionId: string) => {
    setFailure(null);
    const outcome = await runCommand({
      pluginId: plugin.id,
      actionId,
      sessionId: "",
      args: { [view.itemArg ?? DEFAULT_ITEM_ARG]: item.id },
    });
    if (!outcome.ok) {
      setFailure(outcome.message ?? t("commands.failed"));
      return;
    }
    if (actionId === view.deleteCommand) {
      setDeleting(null);
      if (itemId === item.id) back();
    }
    refresh();
  };
  const actions = (item: PluginSidebarItem): SidebarItemActions => ({
    item,
    busy: busy || starting !== null,
    starting: starting === item.id,
    onChat: () => void startChat(item),
    onPrimary:
      primaryCommand && !item.primary
        ? () => void apply(item, primaryCommand)
        : undefined,
    onDelete: view.deleteCommand
      ? () => {
          setFailure(null);
          setDeleting(item);
        }
      : undefined,
  });
  const problem =
    failure && !deleting ? (
      <p role="alert" className="text-sm text-destructive">
        {failure}
      </p>
    ) : null;
  const confirmation =
    deleting && deleteCommand ? (
      <PluginSidebarDeleteDialog
        name={deleting.name}
        busy={busy}
        failure={failure}
        onCancel={() => {
          setFailure(null);
          setDeleting(null);
        }}
        onConfirm={() => void apply(deleting, deleteCommand)}
      />
    ) : null;

  if (selected)
    return (
      <>
        <PluginSidebarItemPage
          key={selected.id}
          plugin={plugin}
          view={view}
          {...actions(selected)}
          onBack={back}
          onChanged={refresh}
          problem={problem}
        />
        {confirmation}
      </>
    );

  return (
    <PageShell
      contentWidth="full"
      contentAlign={
        (entry?.state === "ready" || items.length > 0) && items.length <= 4
          ? "center"
          : "top"
      }
      contentClassName="agents-gallery-transition-surface pb-40"
      showTopFade
      showBottomFade={false}
    >
      <h1 className="sr-only">{view.label}</h1>
      {problem}
      {entry?.state === "error" ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm text-destructive">
            {entry.message ?? t("sidebarView.loadFailed")}
          </p>
          <Button type="button" variant="outline" onClick={refresh}>
            {t("page.retry")}
          </Button>
        </div>
      ) : loading && (!items.length || itemId) ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("sidebarView.loading")}
        </p>
      ) : itemId ? (
        <p role="alert">{t("sidebarView.missing")}</p>
      ) : (
        <section aria-label={view.label} className="space-y-6">
          {!items.length && (
            <div className="space-y-1">
              <h2 className="text-base font-medium">
                {view.emptyTitle ?? t("sidebarView.emptyTitle")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {view.emptyDescription ??
                  view.description ??
                  t("sidebarView.emptyDescription")}
              </p>
            </div>
          )}
          <div data-slot="plugin-gallery" className={GALLERY_GRID_CLASS}>
            {createCommand && (
              <div className={ADD_TILE_CLASS}>
                <GalleryAddButton
                  disabled={busy}
                  label={createLabel}
                  onClick={() => void create()}
                />
              </div>
            )}
            {items.map((item) => (
              <PluginSidebarItemCard
                key={item.id}
                {...actions(item)}
                onView={() => onNavigate({ ...target, itemId: item.id })}
              />
            ))}
          </div>
        </section>
      )}
      {itemId && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={back}
        >
          {t("sidebarView.back", { label: view.label })}
        </Button>
      )}
      {createCommand && creating && (
        <PluginSidebarCreateDialog
          plugin={plugin}
          view={view}
          command={createCommand}
          open={creating}
          onOpenChange={setCreating}
          onCreated={refresh}
        />
      )}
      {confirmation}
    </PageShell>
  );
}

export function PluginSidebarView({
  pluginId,
  viewId,
  ...handlers
}: PluginSidebarViewProps) {
  const plugins = usePluginStore((state) => state.plugins);
  const found = findSidebarView(plugins, pluginId, viewId);
  if (!found) return null;
  return (
    <LoadedView
      key={sidebarViewKey(pluginId, viewId)}
      {...found}
      {...handlers}
    />
  );
}
