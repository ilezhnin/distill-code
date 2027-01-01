import { useEffect, useId, useRef, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { cn } from "@/shared/lib/cn";
import type {
  PluginCommandDescriptor,
  PluginInfo,
  PluginSettingValue,
} from "../api/plugins";
import type { FormValues } from "../lib/commandForm";
import { commandNeedsChat } from "../lib/pluginRules";
import {
  isPluginActiveInChat,
  pluginDisplayName,
  usePluginStore,
} from "../stores/pluginStore";
import { PluginCommandResult } from "./PluginCommandResult";
import { PluginCommandFieldRow } from "./PluginCommandRow";
import { usePluginCommandRun } from "./usePluginCommandRun";

/** The chat that is open, when plugins may work in it. */
export interface OpenChat {
  id: string;
  title: string;
}

/**
 * One command: its form, where it runs, and what it answered. The line above
 * the buttons follows the form, since some commands need a chat only as they
 * are filled in.
 *
 * A surface that runs a command on one of its own items says what it knows
 * in `fixedArgs`, which the form then leaves out.
 */
export function PluginCommandDialog({
  plugin,
  command,
  chat,
  title,
  submitLabel,
  fixedArgs,
  seed,
  requiresChat = false,
  returnFocusTo,
  onSucceeded,
  onClose,
}: {
  plugin: PluginInfo;
  command: PluginCommandDescriptor;
  chat: OpenChat | null;
  /** Names the item it acts on. Where it runs is then told only if nowhere. */
  title?: string;
  submitLabel?: string;
  fixedArgs?: Readonly<Record<string, PluginSettingValue>>;
  seed?: Readonly<FormValues>;
  /** It acts on the open chat even if its manifest entry does not say so. */
  requiresChat?: boolean;
  /** What opened the dialog, and gets the focus back. */
  returnFocusTo: RefObject<HTMLElement | null>;
  onSucceeded?: (result: unknown) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("plugins");
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const runButton = useRef<HTMLButtonElement>(null);
  const { fields, values, change, run, problem, start } = usePluginCommandRun({
    plugin,
    command,
    fixedArgs,
    seed,
    onSucceeded,
  });
  const isOnHere = usePluginStore(
    (state) => chat !== null && isPluginActiveInChat(state, plugin, chat.id),
  );
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const failure = usePluginStore((state) => state.failures[plugin.id]);
  const setEnabled = usePluginStore((state) => state.setEnabled);
  const setChatEnabled = usePluginStore((state) => state.setChatEnabled);
  const label = command.label || command.id;
  const name = pluginDisplayName(plugin);
  const running = run?.state === "running";
  const answered = run?.state === "done" && run.outcome.ok;

  // Where it runs: a chat, the plugin itself (""), or nowhere yet (null).
  let sessionId: string | null = null;
  let place: string;
  let remedy: { label: string; apply: () => void } | null = null;
  if (plugin.status !== "enabled") {
    place = t("detail.off", { name });
    remedy = {
      label: t("detail.turnOn"),
      apply: () => void setEnabled(plugin.id, true),
    };
  } else if (chat && isOnHere) {
    sessionId = chat.id;
    place = t("commands.runsInChat", { chat: chat.title });
  } else if (
    !requiresChat &&
    !commandNeedsChat(command, { ...values, ...fixedArgs })
  ) {
    sessionId = "";
    place = t("commands.runsWithoutChat");
  } else if (chat) {
    place = t("commands.offInChat", { name, chat: chat.title });
    remedy = {
      label: t("commands.turnOnHere"),
      apply: () => void setChatEnabled(plugin.id, chat.id, true),
    };
  } else {
    place = t("commands.needsChat", { name });
  }
  const refused = run?.state === "refused" && sessionId === null;
  const remedyFailure =
    sessionId === null &&
    (failure?.operation === "chatToggle" || failure?.operation === "enable")
      ? (failure.message ?? t("contributions.toggleFailed"))
      : null;

  useEffect(() => {
    if (run?.state !== "invalid") return;
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [run]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        size="lg"
        closeLabel={t("commands.close")}
        {...(command.description ? {} : { "aria-describedby": undefined })}
        onOpenAutoFocus={(event) => {
          if (fields.length > 0) return;
          event.preventDefault();
          runButton.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{title ?? label}</DialogTitle>
          {command.description ? (
            <DialogDescription>{command.description}</DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogBody asChild>
          <form
            id={formId}
            ref={form}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (!running) void start(sessionId);
            }}
          >
            {fields.map((field) => (
              <PluginCommandFieldRow
                key={field.key}
                stacked
                plugin={plugin}
                sessionId={sessionId ?? ""}
                field={field}
                value={values[field.key]}
                disabled={running}
                invalid={run?.state === "invalid" && run.key === field.key}
                onChange={(value) => change(field.key, value)}
              />
            ))}
            {run?.state === "done" && run.outcome.ok ? (
              <PluginCommandResult label={label} result={run.outcome.result} />
            ) : null}
          </form>
        </DialogBody>
        <div className="shrink-0 space-y-2 px-6 pb-4 text-xs">
          {problem ? (
            <p role="alert" className="text-destructive">
              {problem}
            </p>
          ) : null}
          {remedyFailure ? (
            <p role="alert" className="text-destructive">
              {remedyFailure}
            </p>
          ) : null}
          {title === undefined || sessionId === null ? (
            <div
              data-slot="plugin-command-place"
              className="flex min-h-7 flex-wrap items-center justify-between gap-2"
            >
              <p
                role={refused ? "alert" : undefined}
                className={cn(
                  "min-w-0 flex-1",
                  refused ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {place}
              </p>
              {remedy ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  onClick={remedy.apply}
                >
                  {remedy.label}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t(answered ? "commands.close" : "commands.cancel")}
          </Button>
          <Button
            ref={runButton}
            type="submit"
            form={formId}
            variant="primary"
            feedbackState={running ? "loading" : "idle"}
            loadingLabel={t("commands.running")}
          >
            {answered ? t("commands.again") : (submitLabel ?? label)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
