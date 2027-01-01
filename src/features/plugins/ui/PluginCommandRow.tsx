import { useId, useState } from "react";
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
import { Slider, SliderField } from "@/shared/ui/slider";
import { Switch } from "@/shared/ui/switch";
import type {
  PluginCommandDescriptor,
  PluginCommandField,
  PluginDynamicSelectField,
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
import { PluginCommandResult } from "./PluginCommandResult";
import {
  PluginDynamicSelect,
  PluginDynamicSelectNotice,
} from "./PluginDynamicSelect";
import { usePluginCommandRun } from "./usePluginCommandRun";
import { usePluginOptions } from "./usePluginOptions";

type PluginNumberField = Extract<PluginCommandField, { type: "number" }>;

/** The field when it is drawn as a slider, which needs both its ends. */
export function sliderBounds(
  field: PluginNumberField,
): { min: number; max: number } | null {
  const { control, min, max } = field;
  return control === "slider" && min !== undefined && max !== undefined
    ? { min, max }
    : null;
}

/** A slider with its value beside it, or "Not set" while it has none. */
export function PluginNumberSlider({
  field,
  bounds,
  value,
  ...props
}: {
  field: PluginNumberField;
  bounds: { min: number; max: number };
  value: PluginSettingValue | undefined;
  disabled: boolean;
  className?: string;
  "aria-labelledby": string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  onValueChange: (value: number) => void;
  onValueCommit?: (value: number) => void;
}) {
  const { t, i18n } = useTranslation("plugins");
  const number = Number(value);
  if (value === undefined || value === "" || !Number.isFinite(number)) {
    const { className, ...slider } = props;
    return (
      <div className={className ?? "flex w-52 items-center gap-3"}>
        <Slider
          {...slider}
          {...bounds}
          step={field.step}
          value={bounds.min}
          aria-valuetext={t("settingsForm.notSet")}
        />
        <span
          aria-hidden="true"
          className="shrink-0 text-xs text-muted-foreground"
        >
          {t("settingsForm.notSet")}
        </span>
      </div>
    );
  }
  return (
    <SliderField
      {...props}
      {...bounds}
      step={field.step}
      value={number}
      displayFormat={field.displayFormat}
      unit={field.unit}
      locale={i18n.resolvedLanguage}
      valueClassName="w-16 whitespace-nowrap"
    />
  );
}

function DynamicCommandField({
  plugin,
  field,
  sessionId,
  value,
  disabled,
  invalid,
  stacked,
  labelId,
  onChange,
}: {
  plugin: PluginInfo;
  field: PluginDynamicSelectField & { required?: boolean };
  sessionId: string;
  value: PluginSettingValue | undefined;
  disabled: boolean;
  invalid: boolean;
  stacked: boolean;
  labelId: string;
  onChange: (value: PluginSettingValue) => void;
}) {
  const noticeId = useId();
  const choices = usePluginOptions({
    plugin,
    optionsCommand: field.optionsCommand,
    sessionId,
  });
  // A field that may be left out can also be emptied again.
  const allowEmpty = field.allowEmpty === true || !field.required;
  const chosen = typeof value === "string" ? value : undefined;
  const picker = {
    choices,
    value: chosen ?? (field.required ? undefined : ""),
    allowEmpty,
    emptyStateText: field.emptyStateText,
  };
  return (
    <div className="space-y-2">
      <PluginDynamicSelect
        {...picker}
        emptyLabel={field.emptyLabel}
        disabled={disabled}
        invalid={invalid}
        size={stacked ? "default" : "sm"}
        className={stacked ? "w-full" : undefined}
        labelId={labelId}
        describedBy={noticeId}
        onChange={onChange}
      />
      <PluginDynamicSelectNotice {...picker} id={noticeId} plugin={plugin} />
    </div>
  );
}

/** One field of a command's form: beside its label, or `stacked` under it. */
export function PluginCommandFieldRow({
  plugin,
  sessionId = "",
  field,
  value,
  disabled,
  invalid,
  stacked = false,
  onChange,
}: {
  plugin: PluginInfo;
  /** A chat the plugin is on for, when the command runs in one. */
  sessionId?: string;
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
        if (field.type === "select" && field.optionsCommand !== undefined) {
          return (
            <DynamicCommandField
              plugin={plugin}
              field={field}
              sessionId={sessionId}
              value={value}
              disabled={disabled}
              invalid={invalid}
              stacked={stacked}
              labelId={labelId}
              onChange={onChange}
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
                {(field.options ?? []).map((option) => (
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
        const bounds = field.type === "number" ? sliderBounds(field) : null;
        if (field.type === "number" && bounds) {
          return (
            <PluginNumberSlider
              field={field}
              bounds={bounds}
              value={value}
              disabled={disabled}
              className={stacked ? "flex w-full items-center gap-3" : undefined}
              aria-labelledby={labelId}
              aria-invalid={invalid ? true : undefined}
              onValueChange={onChange}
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
  const { fields, values, change, run, problem, start } = usePluginCommandRun({
    plugin,
    command,
    fixedArgs,
    seed,
    onSucceeded,
  });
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
              plugin={plugin}
              sessionId={granted ? sessionId : ""}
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
      {run?.state === "done" && run.outcome.ok ? (
        <PluginCommandResult label={label} result={run.outcome.result} />
      ) : null}
    </li>
  );
}
