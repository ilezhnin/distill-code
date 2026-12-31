import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDecorationState } from "@/shared/decorations/store";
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
import { pluginDisplayName, usePluginStore } from "../stores/pluginStore";
import { PluginSetup, usePluginSetup } from "./PluginSetup";

/** A check that is over sooner is not mentioned: it would only flicker. */
const CHECKING_SHOWN_AFTER_MS = 300;

interface FieldProps<Field extends PluginSettingField> {
  field: Field;
  value: PluginSettingValue | undefined;
  disabled: boolean;
  labelId: string;
  /** What is said under the field at the moment, when something is. */
  noticeId: string | undefined;
  /** The draft is one the host did not keep. */
  refused: boolean;
  onCommit: (value: PluginSettingValue) => void;
  onEdit: () => void;
}

type TextField = Extract<PluginSettingField, { type: "string" | "number" }>;

/** A text or number field. It saves when left or on Enter, never per key. */
function TextSettingField({
  field,
  value,
  disabled,
  labelId,
  noticeId,
  refused,
  onCommit,
  onEdit,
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
        aria-describedby={noticeId}
        aria-invalid={invalid || refused ? true : undefined}
        value={draft}
        disabled={disabled}
        placeholder={field.type === "string" ? field.placeholder : undefined}
        min={field.type === "number" ? field.min : undefined}
        max={field.type === "number" ? field.max : undefined}
        step={field.type === "number" ? field.step : undefined}
        onChange={(event) => {
          setDraft(event.target.value);
          setInvalid(null);
          onEdit();
        }}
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

/** Whether `running` has been true for longer than `ms`. */
function useLasting(running: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setLasting(true), ms);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [running, ms]);
  return lasting;
}

/**
 * One setting. The plugin may refuse a value before it is saved: the reason
 * is said under the field, which still shows what is kept.
 */
function SettingField({
  plugin,
  field,
  value,
}: {
  plugin: PluginInfo;
  field: PluginSettingField;
  value: PluginSettingValue | undefined;
}) {
  const { t } = useTranslation("plugins");
  const name = pluginDisplayName(plugin);
  const decorates = plugin.permissions.includes("decoration.render");
  const consent =
    decorates &&
    plugin.permissions.includes("decoration.completion") &&
    field.key === "soundEnabled";
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const setSetting = usePluginStore((state) => state.setSetting);
  const [asking, setAsking] = useState(false);
  const checking = useLasting(asking, CHECKING_SHOWN_AFTER_MS);
  const [refusal, setRefusal] = useState<string | null>(null);
  const id = useId();
  const noticeId = refusal || checking ? id : undefined;
  const setup = usePluginSetup(plugin, field, value);

  const commit = async (next: PluginSettingValue) => {
    if (decorates && typeof next === "number") {
      if (field.key === "minMinutes" || field.key === "maxMinutes") {
        if (!Number.isInteger(next) || next < 1 || next > 120) {
          setRefusal(t("decoration.minutes"));
          return;
        }
        const values = settingValues(plugin);
        const min =
          field.key === "minMinutes" ? next : (values.minMinutes ?? 5);
        const max =
          field.key === "maxMinutes" ? next : (values.maxMinutes ?? 10);
        if (typeof min !== "number" || typeof max !== "number" || min > max) {
          setRefusal(t("decoration.order"));
          return;
        }
      }
      if (
        (field.key === "intensity" || field.key === "volume") &&
        (next < 0 || next > 1)
      ) {
        setRefusal(t("decoration.unit"));
        return;
      }
    }
    setRefusal(null);
    setAsking(true);
    const outcome = await setSetting(plugin.id, field.key, next);
    setAsking(false);
    if (!outcome.ok) {
      setRefusal(outcome.message ?? t("failure.setting", { name }));
    }
  };

  return (
    <SettingsRow
      density="compact"
      label={consent ? t("decoration.sound") : field.label}
      description={consent ? t("decoration.purpose") : field.description}
      details={
        setup ? (
          <PluginSetup {...setup} />
        ) : refusal ? (
          <p id={id} role="alert" className="text-xs text-destructive">
            {refusal}
          </p>
        ) : checking ? (
          <p id={id} role="status" className="text-xs text-muted-foreground">
            {t("settingsForm.checking", { name })}
          </p>
        ) : null
      }
      action={({ labelId, descriptionId }) => {
        if (field.type === "boolean") {
          return (
            <Switch
              aria-labelledby={labelId}
              aria-describedby={
                consent
                  ? [descriptionId, noticeId].filter(Boolean).join(" ")
                  : noticeId
              }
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
              disabled={busy || setup?.busy}
              onValueChange={setup ? setup.choose : commit}
            >
              <SelectTrigger
                size="sm"
                aria-labelledby={labelId}
                aria-describedby={noticeId}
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
          <TextSettingField
            field={field}
            value={value}
            disabled={busy}
            labelId={labelId}
            noticeId={noticeId}
            refused={refusal !== null}
            onCommit={commit}
            onEdit={() => setRefusal(null)}
          />
        );
      }}
    />
  );
}

function DecorationStatus({ plugin }: { plugin: PluginInfo }) {
  const { t, i18n } = useTranslation("plugins");
  const { providers, error } = useDecorationState();
  const plugins = usePluginStore((state) => state.plugins);
  const provider = providers.find((p) => p.pluginId === plugin.id);
  if (!provider && !error) return null;
  const locale = i18n.resolvedLanguage || i18n.language;
  let refusal: string | null = null;
  if (provider?.status === "conflict") {
    const names = providers
      .filter((p) => p.status === "conflict")
      .map((p) =>
        pluginDisplayName(
          plugins.find((candidate) => candidate.id === p.pluginId) ?? {
            id: p.pluginId,
          },
        ),
      );
    refusal = t("decoration.conflict", {
      names: new Intl.ListFormat(locale).format(names),
    });
  } else if (provider?.status === "error") {
    refusal = t("decoration.error", { message: provider.message });
  } else if (
    error &&
    (!provider ||
      provider.status === "active" ||
      provider.status === "resolving")
  ) {
    refusal = t("decoration.unavailable");
  }
  const date =
    provider?.nextChangeMs == null
      ? null
      : new Intl.DateTimeFormat(locale, {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(provider.nextChangeMs);
  return (
    <SettingsSection title={t("decoration.title")}>
      {refusal ? (
        <p role="alert" className="text-sm text-destructive">
          {refusal}
        </p>
      ) : (
        <div role="status">
          {provider?.status === "resolving" ? (
            <p className="text-sm text-muted-foreground">
              {t("decoration.resolving")}
            </p>
          ) : (
            <SettingsRow
              density="compact"
              label={t("decoration.current")}
              description={provider?.currentLabel ?? t("decoration.inactive")}
            />
          )}
          {date && (
            <SettingsRow
              density="compact"
              label={t("decoration.next")}
              description={
                provider?.nextLabel
                  ? t("decoration.upcoming", {
                      label: provider.nextLabel,
                      date,
                    })
                  : t("decoration.clearing", { date })
              }
            />
          )}
        </div>
      )}
    </SettingsSection>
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
      {plugin.permissions.includes("decoration.render") &&
        plugin.status === "enabled" && <DecorationStatus plugin={plugin} />}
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
