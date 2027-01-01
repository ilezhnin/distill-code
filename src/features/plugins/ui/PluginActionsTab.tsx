import { useRef, useState, type ReactNode } from "react";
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
import { grouped, visibleStandaloneCommands } from "../lib/pluginRules";
import {
  isPluginActiveInChat,
  pluginDisplayName,
  usePluginStore,
} from "../stores/pluginStore";
import { PluginCommandDialog, type OpenChat } from "./PluginCommandDialog";
import { PluginCommandResult } from "./PluginCommandResult";
import { usePluginCommandRun } from "./usePluginCommandRun";

/** More commands than this get a search field. */
const MANY_COMMANDS = 12;

/** The chat that is open. One a benchmark or a task owns counts as none. */
export function useOpenChat(sessionId: string | null): OpenChat | null {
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

/** Says that a plugin is off, and turns it on. Nothing while it runs. */
export function PluginOffNotice({
  plugin,
  children,
}: {
  plugin: PluginInfo;
  children: ReactNode;
}) {
  const { t } = useTranslation("plugins");
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const setEnabled = usePluginStore((state) => state.setEnabled);
  if (plugin.status === "enabled") return null;
  return (
    <Alert role="status">
      <AlertDescription>
        <p>{children}</p>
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
  );
}

/** A check without a form: it runs on its row and answers under it. */
function InlineCommandRow({
  plugin,
  command,
  chat,
  isOnHere,
}: {
  plugin: PluginInfo;
  command: PluginCommandDescriptor;
  chat: OpenChat | null;
  isOnHere: boolean;
}) {
  const { t } = useTranslation("plugins");
  const { run, problem, start } = usePluginCommandRun({ plugin, command });
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const setChatEnabled = usePluginStore((state) => state.setChatEnabled);
  const label = command.label || command.id;
  const name = pluginDisplayName(plugin);
  const running = run?.state === "running";

  let sessionId: string | null = null;
  let refusal = "";
  let remedy: (() => void) | null = null;
  if (plugin.status !== "enabled") refusal = t("detail.off", { name });
  else if (chat && isOnHere) sessionId = chat.id;
  else if (!command.requiresChatOn) sessionId = "";
  else if (chat) {
    refusal = t("commands.offInChat", { name, chat: chat.title });
    remedy = () => void setChatEnabled(plugin.id, chat.id, true);
  } else refusal = t("commands.needsChat", { name });

  return (
    <div data-slot="plugin-inline-command" className="space-y-2 px-3 py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm">{label}</p>
          {command.description ? (
            <p className="text-xs text-muted-foreground">
              {command.description}
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy && !running}
          feedbackState={running ? "loading" : "idle"}
          loadingLabel={t("commands.running")}
          aria-label={t("commands.runCheckLabel", { label })}
          onClick={() => void start(sessionId)}
        >
          {t("commands.runCheck")}
        </Button>
      </div>
      {run?.state === "refused" && sessionId === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-xs text-destructive">
            {refusal}
          </p>
          {remedy ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={remedy}
            >
              {t("commands.turnOnHere")}
            </Button>
          ) : null}
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      ) : null}
      {run?.state === "done" && run.outcome.ok ? (
        <PluginCommandResult label={label} result={run.outcome.result} />
      ) : null}
    </div>
  );
}

/**
 * The commands no other surface runs. A row opens the form its command runs
 * from, or runs a check in place.
 */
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

  const commands = visibleStandaloneCommands(plugin.contributions);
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
          {group.entries.map((command) =>
            command.inlineResult && !command.fields?.length ? (
              <InlineCommandRow
                key={command.id}
                plugin={plugin}
                command={command}
                chat={chat}
                isOnHere={isOnHere}
              />
            ) : (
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
            ),
          )}
        </SettingsSection>
      ))}
    </SettingsSections>
  );

  return (
    <div data-slot="plugin-actions" className="space-y-6">
      <PluginOffNotice plugin={plugin}>
        {t("detail.off", { name: pluginDisplayName(plugin) })}
      </PluginOffNotice>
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
