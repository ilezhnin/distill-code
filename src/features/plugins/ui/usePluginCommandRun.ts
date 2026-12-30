import { useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PluginCommandDescriptor,
  PluginInfo,
  PluginSettingValue,
} from "../api/plugins";
import {
  commandArgs,
  formatCommandResult,
  initialValues,
  type FormValues,
} from "../lib/commandForm";
import { usePluginSidebarViewStore } from "../stores/pluginSidebarViewStore";
import {
  usePluginStore,
  type PluginCommandOutcome,
} from "../stores/pluginStore";

/** How far the operator's last try to run a command got. */
export type PluginCommandRun =
  | { state: "invalid"; key: string; message: string }
  /** The form is right, but there is nowhere to run it now. */
  | { state: "refused" }
  | { state: "running" }
  | { state: "done"; outcome: PluginCommandOutcome };

/**
 * A command's form and its run, for whatever draws them. `fixedArgs` are sent
 * as they are and their fields are left out of the form.
 */
export function usePluginCommandRun({
  plugin,
  command,
  fixedArgs,
  seed,
  onSucceeded,
}: {
  plugin: PluginInfo;
  command: PluginCommandDescriptor;
  seed?: Readonly<FormValues>;
  fixedArgs?: Readonly<Record<string, PluginSettingValue>>;
  onSucceeded?: (result: unknown) => void;
}) {
  const { t } = useTranslation("plugins");
  const fields = (command.fields ?? []).filter(
    (field) => !fixedArgs || !Object.hasOwn(fixedArgs, field.key),
  );
  // Reapply only the operator's edits when a live read finishes.
  const [edits, setEdits] = useState<FormValues>({});
  const values = { ...initialValues(fields, seed), ...edits };
  const [run, setRun] = useState<PluginCommandRun | null>(null);
  const runCommand = usePluginStore((state) => state.runCommand);

  const change = (key: string, value: PluginSettingValue) => {
    setEdits((current) => ({ ...current, [key]: value }));
    if (run?.state === "invalid" || run?.state === "refused") setRun(null);
  };

  /**
   * Runs it in the chat `sessionId`, on the plugin itself when that is empty,
   * and not at all when it is `null`. A wrong field is told of first.
   */
  const start = async (sessionId: string | null) => {
    const built = commandArgs(fields, values, seed ? edits : undefined);
    if (!built.ok) {
      const { field } = built;
      let message = t("commands.required", { field: field.label });
      if (built.reason === "number") {
        message = t("settingsForm.notANumber");
        const number = Number(values[field.key]);
        if (field.type === "number" && Number.isFinite(number)) {
          if (field.min !== undefined && number < field.min) {
            message = t("settingsForm.belowMin", { min: field.min });
          } else if (field.max !== undefined && number > field.max) {
            message = t("settingsForm.aboveMax", { max: field.max });
          }
        }
      }
      setRun({ state: "invalid", key: field.key, message });
      return;
    }
    if (sessionId === null) {
      setRun({ state: "refused" });
      return;
    }
    setRun({ state: "running" });
    const args = { ...built.args, ...fixedArgs };
    const outcome = await runCommand({
      pluginId: plugin.id,
      actionId: command.id,
      sessionId,
      ...(Object.keys(args).length > 0 ? { args } : {}),
    });
    setRun({ state: "done", outcome });
    if (outcome.ok) {
      // A manual binding changes the preferred chat even with the preview
      // already mounted. Only the host-filtered list may update that preview.
      const current = usePluginStore
        .getState()
        .plugins.find(
          (p) =>
            p.id === plugin.id &&
            p.activationId === plugin.activationId &&
            p.status === "enabled",
        );
      for (const view of current?.contributions.sidebarViews ?? []) {
        if (view.startChatCommand === command.id && sessionId)
          void usePluginSidebarViewStore.getState().load(plugin.id, view);
      }
      if (seed)
        setEdits((current) =>
          Object.fromEntries(
            Object.entries(current).filter(
              ([key, value]) =>
                !Object.hasOwn(edits, key) || edits[key] !== value,
            ),
          ),
        );
      onSucceeded?.(outcome.result);
    }
  };

  const outcome = run?.state === "done" ? run.outcome : null;
  let problem: string | null = null;
  if (run?.state === "invalid") problem = run.message;
  if (outcome && !outcome.ok) {
    problem = outcome.message ?? t("commands.failed");
  }
  const answer = outcome?.ok
    ? {
        text: formatCommandResult(outcome.result, {
          yes: t("commands.yes"),
          no: t("commands.no"),
          nothing: t("commands.nothing"),
        }),
      }
    : null;

  return { fields, values, change, run, problem, answer, start };
}
