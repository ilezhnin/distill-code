import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { Input } from "@/shared/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { SettingsRow } from "@/shared/ui/settings-row";
import { Switch } from "@/shared/ui/switch";
import type {
  PluginCommandDescriptor,
  PluginCommandField,
  PluginInfo,
  PluginSettingValue,
} from "../api/plugins";
import { commandNeedsChat } from "../lib/pluginRules";
import type { FormValues } from "../lib/commandForm";
import {
  isPluginActiveInChat,
  pluginDisplayName,
  pluginErrorText,
  usePluginStore,
} from "../stores/pluginStore";
import { usePluginCommandRun } from "./usePluginCommandRun";

/** One field of a command's form: beside its label, or `stacked` under it. */
export function PluginCommandFieldRow({
  field,
  value,
  disabled,
  invalid,
  stacked = false,
  onChange,
}: {
  field: PluginCommandField;
  value: PluginSettingValue | undefined;
  disabled: boolean;
  invalid: boolean;
  stacked?: boolean;
  onChange: (value: PluginSettingValue) => void;
}) {
  const { t } = useTranslation("plugins");
  const [pickerError, setPickerError] = useState<string | null>(null);
  const extensions = field.type === "string" ? field.fileExtensions : undefined;
  const multiline = field.type === "string" && field.multiline;
  const browse = async () => {
    if (!extensions) return;
    setPickerError(null);
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const selected = await open({
        multiple: false,
        directory: false,
        filters: [{ name: field.label, extensions }],
      });
      if (typeof selected === "string") onChange(selected);
    } catch (error) {
      setPickerError(pluginErrorText(error) ?? t("commands.browseFailed"));
    }
  };
  return (
    <SettingsRow
      density={stacked ? "default" : "compact"}
      layout={
        (stacked || extensions || multiline) && field.type !== "boolean"
          ? "stacked"
          : "inline"
      }
      label={
        field.required
          ? t("commands.requiredLabel", { label: field.label })
          : field.label
      }
      description={field.description}
      action={({ labelId }) => {
        if (field.type === "boolean") {
          return (
            <Switch
              aria-labelledby={labelId}
              aria-invalid={invalid ? true : undefined}
              checked={value === true}
              disabled={disabled}
              onCheckedChange={onChange}
            />
          );
        }
        if (field.type === "select") {
          return (
            <Select
              value={typeof value === "string" ? value : undefined}
              disabled={disabled}
              onValueChange={onChange}
            >
              <SelectTrigger
                size={stacked ? "default" : "sm"}
                className={stacked ? "w-full" : undefined}
                aria-labelledby={labelId}
                aria-invalid={invalid ? true : undefined}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {field.options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        }
        if (multiline) {
          return (
            <Textarea
              className="min-h-32 resize-y"
              aria-labelledby={labelId}
              aria-invalid={invalid || undefined}
              value={value === undefined ? "" : String(value)}
              disabled={disabled}
              placeholder={field.placeholder}
              onChange={(event) => onChange(event.target.value)}
            />
          );
        }
        const input = (
          <Input
            className={stacked || extensions ? "w-full" : "w-56"}
            type={field.type === "number" ? "number" : "text"}
            aria-labelledby={labelId}
            aria-invalid={invalid ? true : undefined}
            value={value === undefined ? "" : String(value)}
            disabled={disabled}
            placeholder={
              field.type === "string" ? field.placeholder : undefined
            }
            min={field.type === "number" ? field.min : undefined}
            max={field.type === "number" ? field.max : undefined}
            step={field.type === "number" ? field.step : undefined}
            onChange={(event) => onChange(event.target.value)}
          />
        );
        if (!extensions) return input;
        return (
          <>
            <div className="flex w-full items-center gap-2">
              {input}
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={browse}
              >
                {t("commands.browse")}
              </Button>
            </div>
            {pickerError && (
              <p role="alert" className="text-sm text-destructive">
                {pickerError}
              </p>
            )}
          </>
        );
      }}
    />
  );
}

/** What a command answered, or that it answered nothing. */
export function PluginCommandAnswer({
  label,
  text,
}: {
  label: string;
  text: string | null;
}) {
  const { t } = useTranslation("plugins");
  return text === null ? (
    <p role="status" className="text-xs text-muted-foreground">
      {t("commands.emptyResult")}
    </p>
  ) : (
    <p
      role="status"
      aria-label={t("commands.result", { label })}
      className="max-h-48 overflow-auto rounded-sm border bg-muted/40 p-2 text-xs whitespace-pre-wrap"
    >
      {text}
    </p>
  );
}

export function PluginCommandRow({
  plugin,
  command,
  fixedArgs,
  seed,
  sessionId = "",
  blocked = false,
  onSucceeded,
}: {
  plugin: PluginInfo;
  command: PluginCommandDescriptor;
  seed?: FormValues;
  sessionId?: string;
  blocked?: boolean;
  fixedArgs?: Readonly<Record<string, PluginSettingValue>>;
  onSucceeded?: (result: unknown) => void;
}) {
  const { t } = useTranslation("plugins");
  const { fields, values, change, run, problem, answer, start } =
    usePluginCommandRun({ plugin, command, fixedArgs, seed, onSucceeded });
  const granted = usePluginStore(
    (state) =>
      Boolean(sessionId) && isPluginActiveInChat(state, plugin, sessionId),
  );
  const needsGrant =
    !granted && commandNeedsChat(command, { ...values, ...fixedArgs });
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const label = command.label || command.id;
  const running = run?.state === "running";
  const button = (
    <Button
      type="button"
      variant={fields.length ? "primary" : "outline"}
      disabled={busy || blocked}
      feedbackState={running ? "loading" : "idle"}
      loadingLabel={t("commands.running")}
      aria-label={fields.length > 0 ? t("commands.run", { label }) : undefined}
      onClick={() => void start(needsGrant ? null : sessionId)}
    >
      {label}
    </Button>
  );

  return (
    <li data-slot="plugin-command" className="space-y-3">
      {fields.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          {button}
          {command.description ? (
            <span className="min-w-0 text-xs text-muted-foreground">
              {command.description}
            </span>
          ) : null}
        </div>
      ) : (
        <div>
          <h3 className="text-base font-medium">{label}</h3>
          {command.description ? (
            <p className="text-xs text-muted-foreground">
              {command.description}
            </p>
          ) : null}
          {fields.map((field) => (
            <PluginCommandFieldRow
              key={field.key}
              stacked
              field={field}
              value={values[field.key]}
              disabled={running}
              invalid={run?.state === "invalid" && run.key === field.key}
              onChange={(value) => change(field.key, value)}
            />
          ))}
          <div className="flex justify-end pt-1">{button}</div>
        </div>
      )}
      {run?.state === "refused" && needsGrant && (
        <p role="alert" className="text-sm text-destructive">
          {t("sidebarView.chatRequired", { name: pluginDisplayName(plugin) })}
        </p>
      )}
      {problem ? (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      ) : null}
      {answer ? <PluginCommandAnswer label={label} text={answer.text} /> : null}
    </li>
  );
}
