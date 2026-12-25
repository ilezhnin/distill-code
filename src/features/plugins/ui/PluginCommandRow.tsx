import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/button";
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
import { usePluginStore } from "../stores/pluginStore";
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
  return (
    <SettingsRow
      density="compact"
      layout={stacked && field.type !== "boolean" ? "stacked" : "inline"}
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
        return (
          <Input
            className={stacked ? undefined : "w-56"}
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

/**
 * One command inside a dialog of its item: its button, the form of what it
 * takes, and what it answered. It runs on the plugin itself, in no chat.
 * `fixedArgs` are sent as they are and their fields are not shown.
 */
export function PluginCommandRow({
  plugin,
  command,
  fixedArgs,
  onSucceeded,
}: {
  plugin: PluginInfo;
  command: PluginCommandDescriptor;
  fixedArgs?: Readonly<Record<string, PluginSettingValue>>;
  onSucceeded?: (result: unknown) => void;
}) {
  const { t } = useTranslation("plugins");
  const { fields, values, change, run, problem, answer, start } =
    usePluginCommandRun({ plugin, command, fixedArgs, onSucceeded });
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const label = command.label || command.id;
  const running = run?.state === "running";
  const button = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy}
      feedbackState={running ? "loading" : "idle"}
      loadingLabel={t("commands.running")}
      aria-label={fields.length > 0 ? t("commands.run", { label }) : undefined}
      onClick={() => void start("")}
    >
      {label}
    </Button>
  );

  return (
    <li data-slot="plugin-command" className="space-y-1">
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
        <div className="rounded-md border px-3 py-2">
          <p className="text-xs font-medium">{label}</p>
          {command.description ? (
            <p className="text-xs text-muted-foreground">
              {command.description}
            </p>
          ) : null}
          {fields.map((field) => (
            <PluginCommandFieldRow
              key={field.key}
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
      {problem ? (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      ) : null}
      {answer ? <PluginCommandAnswer label={label} text={answer.text} /> : null}
    </li>
  );
}
