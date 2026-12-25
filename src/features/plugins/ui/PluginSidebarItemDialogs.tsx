import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import type {
  PluginCommandDescriptor,
  PluginInfo,
  PluginSidebarViewDescriptor,
} from "../api/plugins";
import {
  DEFAULT_ITEM_ARG,
  type PluginSidebarItem,
} from "../lib/sidebarViewItems";
import { PluginCommandRow } from "./PluginCommands";

/** The plugin's commands with the given ids, in the order they are named. */
function commandsOf(
  plugin: PluginInfo,
  ids: readonly string[],
): PluginCommandDescriptor[] {
  return ids.flatMap((id) => {
    const command = plugin.contributions.commands.find(
      (known) => known.id === id,
    );
    return command ? [command] : [];
  });
}

/** The form of the view's create command. It closes once an item is made. */
export function PluginSidebarCreateDialog({
  plugin,
  view,
  command,
  open,
  onOpenChange,
  onCreated,
}: {
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
  command: PluginCommandDescriptor;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation("plugins");
  const title = view.createLabel ?? t("sidebarView.create");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {command.description ?? t("sidebarView.createDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="space-y-2" aria-label={title}>
            <PluginCommandRow
              plugin={plugin}
              command={{ ...command, description: undefined }}
              sessionId={null}
              chatless
              onSucceeded={() => {
                onCreated();
                onOpenChange(false);
              }}
            />
          </ul>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

/**
 * What can be changed about one item: a tab for each section the view
 * lists. The item's id is filled in, and not shown, for each command that
 * takes it.
 */
export function PluginSidebarConfigureDialog({
  plugin,
  view,
  item,
  onOpenChange,
  onChanged,
}: {
  plugin: PluginInfo;
  view: PluginSidebarViewDescriptor;
  /** The item being configured. The dialog is closed without one. */
  item: PluginSidebarItem | null;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation("plugins");
  const sections = (view.configureSections ?? [])
    .map((section) => ({
      title: section.title,
      commands: commandsOf(plugin, section.commands),
    }))
    .filter((section) => section.commands.length > 0);
  const itemArg = view.itemArg ?? DEFAULT_ITEM_ARG;
  return (
    <Dialog open={item !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        {item ? (
          <>
            <DialogHeader>
              <DialogTitle>
                {t("sidebarView.configureTitle", { name: item.name })}
              </DialogTitle>
              <DialogDescription>
                {t("sidebarView.configureDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogBody>
              <Tabs defaultValue="0">
                <TabsList>
                  {sections.map((section, index) => (
                    <TabsTrigger key={section.title} value={String(index)}>
                      {section.title}
                    </TabsTrigger>
                  ))}
                </TabsList>
                {sections.map((section, index) => (
                  <TabsContent key={section.title} value={String(index)}>
                    <ul className="space-y-2" aria-label={section.title}>
                      {section.commands.map((command) => (
                        <PluginCommandRow
                          key={`${item.id}/${command.id}`}
                          plugin={plugin}
                          command={command}
                          sessionId={null}
                          chatless
                          fixedArgs={
                            command.fields?.some(
                              (field) => field.key === itemArg,
                            )
                              ? { [itemArg]: item.id }
                              : undefined
                          }
                          onSucceeded={onChanged}
                        />
                      ))}
                    </ul>
                  </TabsContent>
                ))}
              </Tabs>
            </DialogBody>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/** Whether the view lists anything to configure that the plugin has. */
export function hasConfigureSections(
  plugin: PluginInfo,
  view: PluginSidebarViewDescriptor,
): boolean {
  return (view.configureSections ?? []).some(
    (section) => commandsOf(plugin, section.commands).length > 0,
  );
}
