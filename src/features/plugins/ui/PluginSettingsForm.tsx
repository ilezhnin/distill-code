import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/shared/lib/cn";
import { Input } from "@/shared/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { SettingsRow } from "@/shared/ui/settings-row";
import {
  SettingsSection,
  SettingsSections,
} from "@/shared/ui/settings-section";
import { Switch } from "@/shared/ui/switch";
import type {
  PluginInfo,
  PluginSettingField,
  PluginSettingValue,
} from "../api/plugins";
import { grouped, settingValues, visibleSettings } from "../lib/pluginRules";
import { usePluginStore } from "../stores/pluginStore";

interface FieldProps<Field extends PluginSettingField> {
  field: Field;
  value: PluginSettingValue | undefined;
  disabled: boolean;
  labelId: string;
  onCommit: (value: PluginSettingValue) => void;
}

type TextField = Extract<PluginSettingField, { type: "string" | "number" }>;

/** A text or number field. It saves when left or on Enter, never per key. */
function TextSettingField({
  field,
  value,
  disabled,
  labelId,
  onCommit,
}: FieldProps<TextField>) {
  const { t } = useTranslation("plugins");
  const saved = value === undefined ? "" : String(value);
  const [draft, setDraft] = useState(saved);
  const [invalid, setInvalid] = useState<string | null>(null);

  useEffect(() => {
    setDraft(saved);
    setInvalid(null);
  }, [saved]);

  const commit = () => {
    if (draft === saved) return;
    if (field.type === "string") {
      onCommit(draft);
      return;
    }
    const number = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(number)) {
      setInvalid(t("settingsForm.notANumber"));
      return;
    }
    if (field.min !== undefined && number < field.min) {
      setInvalid(t("settingsForm.belowMin", { min: field.min }));
      return;
    }
    if (field.max !== undefined && number > field.max) {
      setInvalid(t("settingsForm.aboveMax", { max: field.max }));
      return;
    }
    setInvalid(null);
    onCommit(number);
  };

  return (
    <div
      className={cn(
        "flex flex-col gap-1",
        field.type === "number" ? "w-24" : "w-56",
      )}
    >
      <Input
        type={field.type === "number" ? "number" : "text"}
        aria-labelledby={labelId}
        aria-invalid={invalid ? true : undefined}
        value={draft}
        disabled={disabled}
        placeholder={field.type === "string" ? field.placeholder : undefined}
        min={field.type === "number" ? field.min : undefined}
        max={field.type === "number" ? field.max : undefined}
        step={field.type === "number" ? field.step : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
      {invalid ? (
        <p role="alert" className="text-xs text-destructive">
          {invalid}
        </p>
      ) : null}
    </div>
  );
}

function SettingField({
  plugin,
  field,
  value,
}: {
  plugin: PluginInfo;
  field: PluginSettingField;
  value: PluginSettingValue | undefined;
}) {
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const setSetting = usePluginStore((state) => state.setSetting);
  const commit = (next: PluginSettingValue) =>
    void setSetting(plugin.id, field.key, next);

  return (
    <SettingsRow
      density="compact"
      label={field.label}
      description={field.description}
      action={({ labelId }) => {
        if (field.type === "boolean") {
          return (
            <Switch
              aria-labelledby={labelId}
              checked={value === true}
              disabled={busy}
              onCheckedChange={commit}
            />
          );
        }
        if (field.type === "select") {
          return (
            <Select
              value={typeof value === "string" ? value : undefined}
              disabled={busy}
              onValueChange={commit}
            >
              <SelectTrigger size="sm" aria-labelledby={labelId}>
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
          <TextSettingField
            field={field}
            value={value}
            disabled={busy}
            labelId={labelId}
            onCommit={commit}
          />
        );
      }}
    />
  );
}

/**
 * A plugin's settings under the headings its manifest names, without those
 * that do not apply as the others stand. Each change goes to the host, and
 * the form shows a new value once the host has kept it.
 */
export function PluginSettingsForm({ plugin }: { plugin: PluginInfo }) {
  const values = settingValues(plugin);
  const shown = visibleSettings(plugin.contributions.settings, values);

  return (
    <SettingsSections data-slot="plugin-settings-form">
      {grouped(shown).map((group) => (
        <SettingsSection key={group.name ?? ""} title={group.name}>
          {group.entries.map((field) => (
            <SettingField
              key={field.key}
              plugin={plugin}
              field={field}
              value={values[field.key]}
            />
          ))}
        </SettingsSection>
      ))}
    </SettingsSections>
  );
}
