import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogFooter,
} from "@/shared/ui/alert-dialog";
import { Button } from "@/shared/ui/button";
import type {
  PluginCommandDescriptor,
  PluginInfo,
  PluginSidebarViewDescriptor,
} from "../api/plugins";
import { PluginCommandRow } from "./PluginCommandRow";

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

export function PluginSidebarDeleteDialog({
  name,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  name: string;
  busy: boolean;
  failure: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation("plugins");
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("sidebarView.deleteTitle", { name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("sidebarView.deleteDescription")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {failure && (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>
            {t("commands.cancel")}
          </AlertDialogCancel>
          <Button
            type="button"
            destructive
            disabled={busy}
            onClick={onConfirm}
            feedbackState={busy ? "loading" : "idle"}
            loadingLabel={t("commands.running")}
          >
            {t("sidebarView.delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
