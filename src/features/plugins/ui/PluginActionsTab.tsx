import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { getDisplaySessionTitle } from "@/features/chat/lib/sessionTitle";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/ui/collapsible";
import { DisclosureButton } from "@/shared/ui/disclosure-button";
import { RowButton } from "@/shared/ui/row-button";
import { SearchBar } from "@/shared/ui/SearchBar";
import {
  SettingsSection,
  SettingsSections,
} from "@/shared/ui/settings-section";
import type { PluginCommandDescriptor, PluginInfo } from "../api/plugins";
import { grouped, pluginActions } from "../lib/pluginRules";
import {
  isPluginActiveInChat,
  pluginDisplayName,
  usePluginStore,
} from "../stores/pluginStore";
import { PluginCommandDialog, type OpenChat } from "./PluginCommandDialog";

/** More commands than this get a search field. */
const MANY_COMMANDS = 12;

/** The chat that is open. One a benchmark or a task owns counts as none. */
function useOpenChat(sessionId: string | null): OpenChat | null {
  const { t } = useTranslation("common");
  const session = useChatSessionStore((state) =>
    sessionId ? state.getSession(sessionId) : undefined,
  );
  if (!session || session.executionOwner) return null;
  const title = getDisplaySessionTitle(
    session.title,
    t("session.defaultTitle"),
  );
  return { id: session.id, title };
}

/** The commands a plugin declared. A row opens the form its command runs from. */
export function PluginActionsTab({
  plugin,
  sessionId,
}: {
  plugin: PluginInfo;
  sessionId: string | null;
}) {
  const { t } = useTranslation("plugins");
  const [query, setQuery] = useState("");
  const [showingMore, setShowingMore] = useState(false);
  const [openedId, setOpenedId] = useState<string | null>(null);
  const openedFrom = useRef<HTMLElement>(null);
  const chat = useOpenChat(sessionId);
  const isOnHere = usePluginStore(
    (state) => chat !== null && isPluginActiveInChat(state, plugin, chat.id),
  );
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const setEnabled = usePluginStore((state) => state.setEnabled);

  const { sidebarViews, sidebarItemSections } = plugin.contributions;
  const internal = new Set([
    ...sidebarViews.flatMap((view) => [view.detailCommand, view.avatarCommand]),
    ...(sidebarItemSections ?? []).map((section) => section.detailCommand),
  ]);
  const commands = pluginActions(plugin.contributions).filter(
    (command) => !internal.has(command.id),
  );
  const opened = commands.find((command) => command.id === openedId);
  const wanted = query.trim().toLocaleLowerCase();
  const found = commands.filter(({ label, description, group }) =>
    [label, description, group].some((text) =>
      text?.toLocaleLowerCase().includes(wanted),
    ),
  );
  // A search looks through the rarely needed ones as well.
  const usual = wanted ? found : commands.filter((one) => !one.advanced);
  const advanced = wanted ? [] : commands.filter((one) => one.advanced);

  const sections = (listed: readonly PluginCommandDescriptor[]) => (
    <SettingsSections>
      {grouped(listed).map((group) => (
        <SettingsSection
          key={group.name ?? ""}
          title={group.name}
          data-slot="plugin-command-group"
        >
          {group.entries.map((command) => (
            <div key={command.id} className="py-0.5">
              <RowButton
                variant="list"
                label={command.label || command.id}
                description={command.description}
                trailing={
                  <>
                    {command.requiresChatOn === true && !isOnHere ? (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t("commands.needsChatMark")}
                      </span>
                    ) : null}
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                  </>
                }
                onClick={(event) => {
                  openedFrom.current = event.currentTarget;
                  setOpenedId(command.id);
                }}
              />
            </div>
          ))}
        </SettingsSection>
      ))}
    </SettingsSections>
  );

  return (
    <div data-slot="plugin-actions" className="space-y-6">
      {plugin.status === "enabled" ? null : (
        <Alert role="status">
          <AlertDescription>
            <p>{t("detail.off", { name: pluginDisplayName(plugin) })}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void setEnabled(plugin.id, true)}
            >
              {t("detail.turnOn")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {commands.length > MANY_COMMANDS ? (
        <SearchBar
          value={query}
          onChange={setQuery}
          placeholder={t("commands.search")}
          aria-label={t("commands.search")}
        />
      ) : null}
      {wanted && found.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("commands.noMatch")}
        </p>
      ) : null}
      {sections(usual)}
      {advanced.length > 0 ? (
        <Collapsible open={showingMore} onOpenChange={setShowingMore}>
          <CollapsibleTrigger asChild>
            <DisclosureButton type="button">
              {t("commands.more")}
            </DisclosureButton>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-3">
            {sections(advanced)}
          </CollapsibleContent>
        </Collapsible>
      ) : null}
      {opened ? (
        <PluginCommandDialog
          key={opened.id}
          plugin={plugin}
          command={opened}
          chat={chat}
          returnFocusTo={openedFrom}
          onClose={() => setOpenedId(null)}
        />
      ) : null}
    </div>
  );
}
