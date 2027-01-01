import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, MessageSquare, Star, Trash2 } from "lucide-react";
import { requestOpenSettings } from "@/features/settings/lib/settingsEvents";
import { deleteUserAvatar, importUserAvatarFile } from "@/shared/api/avatars";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { AvatarCustomize } from "@/shared/ui/avatar-customize";
import { pickAvatarImagePath } from "@/shared/ui/avatar-file-picker";
import { Button } from "@/shared/ui/button";
import { IdentityRail } from "@/shared/ui/identity-rail";
import { ProfileLayout } from "@/shared/ui/profile-layout";
import { SettingsRow } from "@/shared/ui/settings-row";
import { Spinner } from "@/shared/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import type {
  PluginInfo,
  PluginItemSectionBinding,
  PluginItemSectionQuickAction,
  PluginSidebarItemSectionDescriptor,
  PluginSidebarViewDescriptor,
  PluginSidebarViewSection,
} from "../api/plugins";
import type { FormValues } from "../lib/commandForm";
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
import { PluginCommandDialog } from "./PluginCommandDialog";
import { PluginCommandRow } from "./PluginCommandRow";
import {
  PluginDynamicSelect,
  PluginDynamicSelectNotice,
} from "./PluginDynamicSelect";
import { ItemBadges, type SidebarItemActions } from "./PluginSidebarItemCard";
import { PluginSidebarItemMark } from "./PluginSidebarItemMark";
import { usePluginOptions } from "./usePluginOptions";
import { itemFields, useSidebarDetails } from "./useSidebarDetails";

interface ItemTab
  extends PluginSidebarViewSection,
    Pick<
      PluginSidebarItemSectionDescriptor,
      "detailCommand" | "binding" | "quickActions" | "manageLink"
    > {
  key: string;
  plugin: PluginInfo;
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
          {(tab.commands ?? []).map((id) => {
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

interface SectionProps {
  tab: ItemTab;
  item: PluginSidebarItem;
  active: boolean;
  onChanged: () => void;
}

/**
 * One choice kept for the item, such as which of a plugin's things it uses,
 * with the few actions that belong to it. Forms open in a dialog.
 */
function BindingSection({
  tab,
  binding,
  item,
  active,
  onChanged,
}: SectionProps & { binding: PluginItemSectionBinding }) {
  const { t } = useTranslation("plugins");
  const id = useId();
  const { plugin, manageLink } = tab;
  const name = pluginDisplayName(plugin);
  const granted = usePluginStore(
    (state) =>
      !!item.chatId && isPluginActiveInChat(state, plugin, item.chatId),
  );
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const failure = usePluginStore((state) => state.failures[plugin.id]);
  const setChatEnabled = usePluginStore((state) => state.setChatEnabled);
  const ready = !binding.requiresChatOn || granted;
  // The plugin is asked about a chat only where it is on.
  const place = granted ? item.chatId : undefined;
  const details = useSidebarDetails(
    plugin,
    { ...item, chatId: place },
    tab.detailCommand,
    undefined,
    active && ready,
  );
  const choices = usePluginOptions({
    plugin,
    optionsCommand: binding.optionsCommand,
    sessionId: place,
    active: active && ready,
  });
  const [asked, setAsked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [told, setTold] = useState<string | null>(null);
  const [opened, setOpened] = useState<PluginItemSectionQuickAction | null>(
    null,
  );
  const openedFrom = useRef<HTMLElement | null>(null);

  // The choice may have been changed on another page of the plugin.
  const revision = usePluginStore((state) => state.dataRevision[plugin.id]);
  const seen = useRef(revision);
  const reread = details.retry;
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    reread();
  });
  // What was saved is shown until the plugin has told it back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each answer ends the wait for it
  useEffect(() => {
    if (details.seed && !saving) setAsked(null);
  }, [details.seed]);

  // A repeated read keeps the last answer on screen until the next one.
  const seedOf = JSON.stringify([item.id, place, plugin.activationId]);
  const [held, setHeld] = useState<{ of: string; seed: FormValues }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: an answer belongs to the request it came for
  useEffect(() => {
    if (details.seed) setHeld({ of: seedOf, seed: details.seed });
  }, [details.seed]);
  const seed = details.seed ?? (held?.of === seedOf ? held.seed : undefined);

  const stored = tab.detailCommand
    ? seed?.[binding.valueKey]
    : choices.data?.selected;
  const allowEmpty = binding.allowEmpty === true;
  const unread = Boolean(tab.detailCommand) && !seed;
  const value =
    asked ??
    (typeof stored === "string" && stored !== ""
      ? stored
      : ready && !unread && allowEmpty
        ? ""
        : undefined);
  const chosen = choices.data?.options.find((option) => option.value === value);

  /** The chat as it stands now: a form may have switched the plugin on. */
  const saveIn = () => {
    const state = usePluginStore.getState();
    const on =
      !!item.chatId && isPluginActiveInChat(state, plugin, item.chatId);
    if (on) return item.chatId ?? "";
    return binding.requiresChatOn ? null : "";
  };
  const save = async (next: string, sessionId: string) => {
    const command = plugin.contributions.commands.find(
      (one) => one.id === binding.saveCommand,
    );
    setTold(null);
    setRefusal(null);
    if (!command) {
      setRefusal(t("sidebarView.actionMissing"));
      return;
    }
    setAsked(next);
    setSaving(true);
    const outcome = await usePluginStore.getState().runCommand({
      pluginId: plugin.id,
      actionId: command.id,
      sessionId,
      args: {
        ...itemFields(command, item),
        ...binding.fixedArgs,
        [binding.saveArgKey]: next,
      },
    });
    setSaving(false);
    if (!outcome.ok) {
      setAsked(null);
      setRefusal(outcome.message ?? t("commands.failed"));
      return;
    }
    onChanged();
  };

  const finish = (action: PluginItemSectionQuickAction, result: unknown) => {
    setOpened(null);
    setRefusal(null);
    setTold(t("sidebarView.actionDone", { action: action.label }));
    onChanged();
    if (!action.selectCreated) return;
    const created =
      typeof result === "object" && result !== null
        ? (result as Record<string, unknown>)[action.createdIdKey ?? "id"]
        : undefined;
    if (typeof created !== "string" || created === "") {
      setTold(null);
      setRefusal(t("sidebarView.createdUnknown"));
      return;
    }
    const sessionId = saveIn();
    if (sessionId === null) setTold(t("sidebarView.createdForLater"));
    else void save(created, sessionId);
  };

  const command = opened
    ? plugin.contributions.commands.find((one) => one.id === opened.command)
    : undefined;
  const picker = { choices, value, allowEmpty };
  const noticeId = `${id}-notice`;
  return (
    <div data-slot="plugin-item-binding" className="space-y-4">
      {binding.requiresChatOn && !item.chatId ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("sidebarView.startChatFirst")}
        </p>
      ) : null}
      {binding.requiresChatOn && item.chatId && !granted ? (
        <Alert role="status">
          <AlertDescription>
            <p>{t("sidebarView.offInItemChat", { name })}</p>
            {failure?.operation === "chatToggle" &&
            failure.sessionId === item.chatId ? (
              <p role="alert" className="text-destructive">
                {failure.message ?? t("contributions.toggleFailed")}
              </p>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() =>
                item.chatId && void setChatEnabled(plugin.id, item.chatId, true)
              }
            >
              {t("sidebarView.turnOnInItemChat", { name })}
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
      {ready && details.error ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-destructive">
            {details.error}
          </p>
          {details.blocked ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={details.retry}
            >
              {t("page.retry")}
            </Button>
          )}
        </div>
      ) : null}
      <SettingsRow
        density="compact"
        label={binding.label}
        description={binding.description}
        action={({ labelId, descriptionId }) => (
          <div className="flex items-center gap-2">
            {saving ? (
              <Spinner
                className="size-3.5"
                aria-label={t("options.saving", { name })}
              />
            ) : null}
            <PluginDynamicSelect
              {...picker}
              emptyLabel={binding.emptyLabel}
              size="sm"
              className="max-w-72"
              disabled={!ready || busy || (unread && asked === null)}
              invalid={refusal !== null}
              labelId={labelId}
              describedBy={[descriptionId, id, noticeId]
                .filter(Boolean)
                .join(" ")}
              onChange={(next) => {
                const sessionId = saveIn();
                if (sessionId !== null) void save(next, sessionId);
              }}
            />
          </div>
        )}
        details={
          <div className="space-y-2">
            {refusal ? (
              <p id={id} role="alert" className="text-xs text-destructive">
                {refusal}
              </p>
            ) : null}
            {chosen || (value === "" && choices.data) ? (
              <p className="text-xs text-muted-foreground">
                {t("sidebarView.currentChoice", {
                  label: chosen
                    ? [
                        chosen.label,
                        chosen.description && `(${chosen.description})`,
                      ]
                        .filter(Boolean)
                        .join(" ")
                    : (binding.emptyLabel ?? t("options.none")),
                })}
              </p>
            ) : null}
            {ready ? (
              <PluginDynamicSelectNotice
                {...picker}
                id={noticeId}
                plugin={plugin}
              />
            ) : null}
          </div>
        }
      />
      <p role="status" className="text-xs text-muted-foreground empty:sr-only">
        {told}
      </p>
      {tab.quickActions?.length || manageLink ? (
        <div className="flex flex-wrap items-center gap-2">
          {tab.quickActions?.map((action) => (
            <Button
              key={`${action.command}:${action.label}`}
              type="button"
              variant={action.variant ?? "outline"}
              size="sm"
              disabled={action.requiresSelection === true && !chosen}
              onClick={(event) => {
                openedFrom.current = event.currentTarget;
                setTold(null);
                setRefusal(null);
                if (
                  plugin.contributions.commands.some(
                    (one) => one.id === action.command,
                  )
                )
                  setOpened(action);
                else setRefusal(t("sidebarView.actionMissing"));
              }}
            >
              {action.label}
            </Button>
          ))}
          {manageLink ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              flush
              onClick={() =>
                requestOpenSettings("plugins", {
                  pluginId: plugin.id,
                  pluginTab: manageLink.collectionId,
                })
              }
            >
              {manageLink.label}
            </Button>
          ) : null}
        </div>
      ) : null}
      {opened && command ? (
        <PluginCommandDialog
          plugin={plugin}
          command={command}
          chat={item.chatId ? { id: item.chatId, title: item.name } : null}
          title={
            opened.bindArgKey && chosen
              ? t("collection.formFor", {
                  action: opened.label,
                  title: chosen.label,
                })
              : opened.label
          }
          submitLabel={opened.label}
          fixedArgs={{
            ...itemFields(command, item),
            ...(opened.bindArgKey && chosen
              ? { [opened.bindArgKey]: chosen.value }
              : {}),
          }}
          returnFocusTo={openedFrom}
          onSucceeded={(result) => finish(opened, result)}
          onClose={() => setOpened(null)}
        />
      ) : null}
    </div>
  );
}

function ExtraSection(props: SectionProps) {
  const { binding } = props.tab;
  return binding ? (
    <BindingSection {...props} binding={binding} />
  ) : (
    <CommandsSection {...props} />
  );
}

/** A section of an older plugin: each of its commands as a form. */
function CommandsSection({ tab, item, active, onChanged }: SectionProps) {
  const { t } = useTranslation("plugins");
  const { plugin } = tab;
  const commands = tab.commands ?? [];
  const granted = usePluginStore(
    (state) =>
      !!item.chatId && isPluginActiveInChat(state, plugin, item.chatId),
  );
  const needsGrant =
    !granted &&
    commands.length > 0 &&
    commands.every(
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
  if (commands.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        {t("sidebarView.noSettings")}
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
