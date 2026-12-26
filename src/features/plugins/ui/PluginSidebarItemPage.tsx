import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, MessageSquare, Star, Trash2 } from "lucide-react";
import { deleteUserAvatar, importUserAvatarFile } from "@/shared/api/avatars";
import { AvatarCustomize } from "@/shared/ui/avatar-customize";
import { pickAvatarImagePath } from "@/shared/ui/avatar-file-picker";
import { Button } from "@/shared/ui/button";
import { IdentityRail } from "@/shared/ui/identity-rail";
import { ProfileLayout } from "@/shared/ui/profile-layout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import type {
  PluginInfo,
  PluginSidebarViewDescriptor,
  PluginSidebarViewSection,
} from "../api/plugins";
import {
  DEFAULT_ITEM_ARG,
  isSidebarAvatar,
  type PluginSidebarItem,
} from "../lib/sidebarViewItems";
import {
  isPluginActiveInChat,
  pluginDisplayName,
  pluginErrorText,
  usePluginStore,
} from "../stores/pluginStore";
import { PluginCommandRow } from "./PluginCommandRow";
import { ItemBadges, type SidebarItemActions } from "./PluginSidebarItemCard";
import { PluginSidebarItemMark } from "./PluginSidebarItemMark";
import { itemFields, useSidebarDetails } from "./useSidebarDetails";

interface ItemTab extends PluginSidebarViewSection {
  key: string;
  plugin: PluginInfo;
  detailCommand?: string;
}

function ItemControls({
  tab,
  item,
  itemArg,
  details,
  onChanged,
}: {
  tab: ItemTab;
  item: PluginSidebarItem;
  itemArg?: string;
  details: ReturnType<typeof useSidebarDetails>;
  onChanged: () => void;
}) {
  const { t } = useTranslation("plugins");
  const { plugin } = tab;
  const commands = plugin.contributions.commands;
  return (
    <div className="space-y-6">
      {details.loading && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("sidebarView.reading")}
        </p>
      )}
      {details.error && (
        <div className="flex items-center gap-3">
          <p role="alert" className="text-sm text-destructive">
            {details.error}
          </p>
          {!details.blocked && (
            <Button type="button" variant="outline" onClick={details.retry}>
              {t("page.retry")}
            </Button>
          )}
        </div>
      )}
      {!details.blocked && (
        <ul aria-label={tab.title} className="space-y-10">
          {tab.commands.map((id) => {
            const command = commands.find((one) => one.id === id);
            if (!command)
              return (
                <li key={id} role="alert">
                  {t("sidebarView.actionMissing")}
                </li>
              );
            return (
              <PluginCommandRow
                key={id}
                plugin={plugin}
                command={command}
                fixedArgs={itemFields(command, item, itemArg)}
                seed={details.seed}
                blocked={details.loading || !!details.error}
                sessionId={
                  itemArg && !command.requiresChatOn ? "" : item.chatId
                }
                onSucceeded={() => {
                  details.retry();
                  onChanged();
                }}
              />
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ExtraSection({
  tab,
  item,
  active,
  onChanged,
}: {
  tab: ItemTab;
  item: PluginSidebarItem;
  active: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation("plugins");
  const { plugin } = tab;
  const granted = usePluginStore(
    (state) =>
      !!item.chatId && isPluginActiveInChat(state, plugin, item.chatId),
  );
  const needsGrant =
    !granted &&
    tab.commands.every(
      (id) =>
        plugin.contributions.commands.find((command) => command.id === id)
          ?.requiresChatOn === true,
    );
  const details = useSidebarDetails(
    plugin,
    item,
    tab.detailCommand,
    undefined,
    active && !needsGrant,
  );
  if (needsGrant)
    return (
      <p role="alert" className="text-sm text-muted-foreground">
        {t("sidebarView.chatRequired", { name: pluginDisplayName(plugin) })}
      </p>
    );
  return (
    <ItemControls
      tab={tab}
      item={item}
      details={details}
      onChanged={onChanged}
    />
  );
}

function ItemSettings({
  plugin,
  view,
  item,
  onChanged,
}: {
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
  item: PluginSidebarItem;
  onChanged: () => void;
}) {
  const { t } = useTranslation("plugins");
  const plugins = usePluginStore((state) => state.plugins);
  const itemArg = view.itemArg ?? DEFAULT_ITEM_ARG;
  const details = useSidebarDetails(plugin, item, view.detailCommand, itemArg);
  const [selected, select] = useState("local-0");
  const [visited, setVisited] = useState<Set<string>>(() => new Set());
  const own = (view.configureSections ?? [])
    .map((section, index) => ({
      ...section,
      key: `local-${index}`,
      plugin,
      commands: section.commands.filter(
        (id) =>
          id !== view.deleteCommand &&
          id !== view.avatarCommand &&
          id !== view.detailCommand,
      ),
    }))
    .filter((section) => section.commands.length);
  const extra = plugins.flatMap((other) =>
    other.id === plugin.id || other.status !== "enabled"
      ? []
      : (other.contributions.sidebarItemSections ?? []).map((section) => ({
          ...section,
          key: JSON.stringify([other.id, section.id]),
          plugin: other,
        })),
  );
  if (!own.length)
    own.push({
      key: "local-0",
      plugin,
      title: t("sidebarView.overview"),
      commands: [],
    });
  const tabs: ItemTab[] = [...own, ...extra];
  const active = tabs.some((tab) => tab.key === selected)
    ? selected
    : tabs[0].key;
  return (
    <Tabs
      value={active}
      onValueChange={(key) => {
        select(key);
        setVisited((previous) => new Set(previous).add(key));
      }}
      className="gap-6"
    >
      <TabsList
        variant="weight"
        className="max-w-full flex-wrap justify-start gap-y-2"
      >
        {tabs.map((tab) => (
          <TabsTrigger key={tab.key} variant="weight" value={tab.key}>
            {tab.title}
          </TabsTrigger>
        ))}
      </TabsList>
      {tabs.map((tab) => (
        <TabsContent
          key={tab.key}
          value={tab.key}
          forceMount={
            tab.plugin.id === plugin.id || visited.has(tab.key)
              ? true
              : undefined
          }
          hidden={tab.key !== active}
          className="data-[state=inactive]:hidden"
        >
          {tab.plugin.id !== plugin.id ? (
            <ExtraSection
              key={item.chatId}
              tab={tab}
              item={item}
              active={tab.key === active}
              onChanged={onChanged}
            />
          ) : tab.commands.length ? (
            <ItemControls
              tab={tab}
              item={item}
              itemArg={itemArg}
              details={details}
              onChanged={onChanged}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {view.description ?? t("sidebarView.noSettings")}
            </p>
          )}
        </TabsContent>
      ))}
    </Tabs>
  );
}

export function PluginSidebarItemPage({
  plugin,
  view,
  item,
  busy,
  starting,
  onChat,
  onPrimary,
  onDelete,
  onBack,
  onChanged,
  problem,
}: SidebarItemActions & {
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
  onBack: () => void;
  onChanged: () => void;
  problem: ReactNode;
}) {
  const { t } = useTranslation("plugins");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chooseAvatar = async () => {
    const actionId = view.avatarCommand;
    if (!actionId || uploading || busy) return;
    setUploading(true);
    setError(null);
    try {
      const sourcePath = await pickAvatarImagePath(t("sidebarView.images"));
      if (!sourcePath) return;
      const avatar = await importUserAvatarFile({ sourcePath });
      if (!isSidebarAvatar(avatar))
        throw new Error(t("sidebarView.avatarFailed"));
      const state = usePluginStore.getState();
      const discard = async () => {
        if (avatar !== item.avatar) await deleteUserAvatar(avatar);
      };
      if (
        state.pending[plugin.id] ||
        !state.plugins.some(
          (one) => one.id === plugin.id && one.status === "enabled",
        )
      ) {
        await discard();
        setError(t("sidebarView.avatarFailed"));
        return;
      }
      const outcome = await state.runCommand({
        pluginId: plugin.id,
        actionId,
        sessionId: "",
        args: { [view.itemArg ?? DEFAULT_ITEM_ARG]: item.id, avatar },
      });
      // A lost reply may follow a successful write. Only discard a known refusal.
      if (!outcome.ok) {
        setError(outcome.message ?? t("sidebarView.avatarFailed"));
        return;
      }
      const result = outcome.result;
      if (
        result === false ||
        (result &&
          typeof result === "object" &&
          (("ok" in result && result.ok === false) ||
            ("accepted" in result && result.accepted === false)))
      ) {
        await discard();
        setError(pluginErrorText(result) ?? t("sidebarView.avatarFailed"));
        return;
      }
      onChanged();
    } catch (error) {
      setError(pluginErrorText(error) ?? t("sidebarView.avatarFailed"));
    } finally {
      setUploading(false);
    }
  };
  const back = t("sidebarView.back", { label: view.label });
  const disabled = busy || uploading;
  return (
    <ProfileLayout
      animateSections={false}
      header={
        <div className="flex min-w-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={back}
            title={back}
            onClick={onBack}
          >
            <ChevronLeft />
          </Button>
          <h1 className="truncate text-[20px] font-normal leading-6 text-surface-agent-profile-fg">
            {item.name}
          </h1>
        </div>
      }
      identityRail={
        <IdentityRail
          avatar={
            <AvatarCustomize
              label={t("sidebarView.changeAvatar")}
              disabled={disabled}
              onChoose={view.avatarCommand ? chooseAvatar : undefined}
            >
              <PluginSidebarItemMark item={item} size="profile" />
            </AvatarCustomize>
          }
          description={item.subtitle}
          modeControl={<ItemBadges item={item} />}
          actions={
            <>
              <Button
                type="button"
                disabled={disabled}
                onClick={onChat}
                leftIcon={<MessageSquare />}
                feedbackState={starting ? "loading" : "idle"}
                loadingLabel={t("sidebarView.starting")}
              >
                {t("sidebarView.startChat")}
              </Button>
              {onPrimary && (
                <Button
                  type="button"
                  disabled={disabled}
                  variant="outline"
                  leftIcon={<Star />}
                  onClick={onPrimary}
                >
                  {t("sidebarView.makePrimary")}
                </Button>
              )}
              {onDelete && (
                <Button
                  type="button"
                  disabled={disabled}
                  variant="outline"
                  destructive
                  leftIcon={<Trash2 />}
                  onClick={onDelete}
                >
                  {t("sidebarView.delete")}
                </Button>
              )}
              {problem}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
            </>
          }
        />
      }
    >
      <ItemSettings
        plugin={plugin}
        item={item}
        view={view}
        onChanged={onChanged}
      />
    </ProfileLayout>
  );
}
