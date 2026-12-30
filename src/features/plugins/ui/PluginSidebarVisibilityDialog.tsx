import { useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { SIDEBAR_SECTION_HEADER_ACTION_REVEAL_CLASS } from "@/features/sessions/ui/session-list/SidebarSectionHeader";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import {
  lockSidebarVisibility,
  unlockSidebarVisibility,
  updateSidebarVisibility,
} from "../api/plugins";
import { useSidebarVisibility } from "../lib/sidebarPrivacy";
import type { PluginSidebarItem } from "../lib/sidebarViewItems";
import { pluginErrorText } from "../stores/pluginStore";

interface VisibilityTarget {
  pluginId: string;
  viewId: string;
  items: readonly PluginSidebarItem[];
}

export function PluginSidebarVisibilityMenu({
  sidebarLabel,
  children,
  onFailure,
  ...target
}: VisibilityTarget & {
  sidebarLabel?: string;
  children?: ReactNode;
  onFailure: (message: string | null) => void;
}) {
  const { t } = useTranslation("plugins");
  const [managing, setManaging] = useState(false);
  const visibility = useSidebarVisibility(target.pluginId, target.viewId);
  const lock = async () => {
    onFailure(null);
    try {
      await lockSidebarVisibility(target.pluginId, target.viewId);
    } catch (error) {
      onFailure(pluginErrorText(error) ?? t("commands.failed"));
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            flush={!!sidebarLabel}
            className={
              sidebarLabel
                ? cn("size-5", SIDEBAR_SECTION_HEADER_ACTION_REVEAL_CLASS)
                : undefined
            }
            aria-label={
              sidebarLabel
                ? t("sidebarView.options", { name: sidebarLabel })
                : t("privacy.more")
            }
          >
            <MoreHorizontal aria-hidden="true" className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {children}
          <DropdownMenuItem onSelect={() => setManaging(true)}>
            {t("privacy.manage")}
          </DropdownMenuItem>
          {visibility?.revealed && visibility.hiddenIds.length > 0 && (
            <DropdownMenuItem onSelect={() => void lock()}>
              {t("privacy.lock")}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {managing && (
        <PluginSidebarVisibilityDialog
          {...target}
          close={() => setManaging(false)}
        />
      )}
    </>
  );
}

function PluginSidebarVisibilityDialog({
  pluginId,
  viewId,
  items,
  close,
}: VisibilityTarget & { close: () => void }) {
  const { t } = useTranslation("plugins");
  const visibility = useSidebarVisibility(pluginId, viewId);
  const locked = visibility?.hasPin && !visibility.revealed;
  const [hidden, setHidden] = useState(() => new Set(visibility?.hiddenIds));
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [remove, setRemove] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (secondary = false) => {
    if (busy) return;
    setFailure(null);
    setBusy(true);
    try {
      if (locked) {
        await unlockSidebarVisibility(pluginId, viewId, pin);
        setPin("");
        if (!secondary) close();
        return;
      }
      const next = pin.trim();
      if (!remove && (pin || confirm)) {
        if (Array.from(next).length < 6 || Array.from(next).length > 32)
          return setFailure(t("privacy.length"));
        if (next !== confirm.trim()) return setFailure(t("privacy.mismatch"));
      }
      await updateSidebarVisibility(
        pluginId,
        viewId,
        [...hidden],
        remove ? "remove" : next ? { set: next } : "keep",
        secondary,
      );
      close();
    } catch (error) {
      const message = pluginErrorText(error);
      setFailure(
        message === "Incorrect PIN"
          ? t("privacy.wrong")
          : (message ?? t("commands.failed")),
      );
    } finally {
      setBusy(false);
    }
  };
  const formId = "sidebar-visibility";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("privacy.manage")}</DialogTitle>
          <DialogDescription>
            {locked ? t("privacy.prompt") : t("privacy.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            id={formId}
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {!locked && (
              <>
                <div className="space-y-2">
                  {items.map((item, index) => (
                    <label
                      key={item.id}
                      htmlFor={`hide-${index}`}
                      className="flex items-center gap-2 text-sm"
                    >
                      <Checkbox
                        id={`hide-${index}`}
                        disabled={busy}
                        checked={hidden.has(item.id)}
                        onCheckedChange={(checked) => {
                          const next = new Set(hidden);
                          if (checked) next.add(item.id);
                          else next.delete(item.id);
                          setHidden(next);
                        }}
                      />
                      {t("privacy.hide", { name: item.name })}
                    </label>
                  ))}
                </div>
                {visibility?.hasPin && (
                  <label
                    htmlFor="remove-pin"
                    className="flex items-center gap-2 text-sm"
                  >
                    <Checkbox
                      id="remove-pin"
                      checked={remove}
                      disabled={busy}
                      onCheckedChange={(checked) => setRemove(checked === true)}
                    />
                    {t("privacy.remove")}
                  </label>
                )}
              </>
            )}
            {!remove && (
              <label htmlFor="sidebar-pin" className="grid gap-1 text-sm">
                {locked
                  ? t("privacy.pin")
                  : visibility?.hasPin
                    ? t("privacy.change")
                    : t("privacy.set")}
                <Input
                  id="sidebar-pin"
                  type="password"
                  autoComplete={locked ? "current-password" : "new-password"}
                  disabled={busy}
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                />
              </label>
            )}
            {!locked && !remove && (
              <label htmlFor="sidebar-confirm" className="grid gap-1 text-sm">
                {t("privacy.confirm")}
                <Input
                  id="sidebar-confirm"
                  type="password"
                  autoComplete="new-password"
                  disabled={busy}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </label>
            )}
            {failure && (
              <p role="alert" className="text-sm text-destructive">
                {failure}
              </p>
            )}
          </form>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void submit(true)}
          >
            {locked ? t("privacy.unlock") : t("privacy.keep")}
          </Button>
          <Button type="submit" form={formId} disabled={busy}>
            {locked ? t("privacy.show") : t("privacy.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
