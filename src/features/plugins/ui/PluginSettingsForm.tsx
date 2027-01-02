import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { useDecorationState } from "@/shared/decorations/store";
import { cn } from "@/shared/lib/cn";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/ui/collapsible";
import { Input } from "@/shared/ui/input";
import { SearchBar } from "@/shared/ui/SearchBar";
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
  PluginDynamicSelectField,
  PluginInfo,
  PluginSettingField,
  PluginSettingsGroupOptions,
  PluginSettingValue,
  PluginStaticSelectField,
} from "../api/plugins";
import {
  grouped,
  settingValues,
  shouldAutoCollapseGroup,
  visibleSettings,
} from "../lib/pluginRules";
import { requestSetup, setupKey, type Setup } from "../stores/pluginSetup";
import {
  currentSetup,
  pluginDisplayName,
  usePluginStore,
} from "../stores/pluginStore";
import { PluginNumberSlider, sliderBounds } from "./PluginCommandRow";
import {
  PluginDynamicSelect,
  PluginDynamicSelectNotice,
} from "./PluginDynamicSelect";
import {
  PluginPreviewButton,
  PluginPreviewNotice,
  previewSourceOf,
  usePluginPreview,
  type PluginPreview,
  type PreviewOf,
} from "./PluginPreview";
import { PluginSetup, usePluginSetup } from "./PluginSetup";
import {
  useLasting,
  usePluginOptions,
  WAIT_SHOWN_AFTER_MS,
} from "./usePluginOptions";

/** More switches than this in one folded group get a filter. */
const MANY_SWITCHES = 10;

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

type NumberField = Extract<PluginSettingField, { type: "number" }>;

/**
 * A number on a slider. It saves once per gesture and goes back to what is
 * kept when the value is refused. A gesture made while the last one is being
 * saved is saved after it.
 */
function SliderSettingField({
  field,
  bounds,
  value,
  disabled,
  labelId,
  noticeId,
  refused,
  onCommit,
  onEdit,
}: Omit<FieldProps<NumberField>, "onCommit"> & {
  bounds: { min: number; max: number };
  onCommit: (value: PluginSettingValue) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(value);
  const kept = useRef(value);
  kept.current = value;
  const moved = useRef(false);
  const wanted = useRef<number | null>(null);
  const saving = useRef(false);

  useEffect(() => {
    if (!moved.current && wanted.current === null) setDraft(value);
  }, [value]);

  const commit = async (next: number) => {
    moved.current = false;
    wanted.current = next;
    if (saving.current) return;
    saving.current = true;
    while (wanted.current !== null) {
      const asked: number = wanted.current;
      wanted.current = null;
      const saved = await onCommit(asked);
      if (!saved && wanted.current === null && !moved.current) {
        setDraft(kept.current);
      }
    }
    saving.current = false;
  };

  return (
    <PluginNumberSlider
      field={field}
      bounds={bounds}
      value={draft}
      disabled={disabled}
      aria-labelledby={labelId}
      aria-describedby={noticeId}
      aria-invalid={refused ? true : undefined}
      onValueChange={(next) => {
        moved.current = true;
        setDraft(next);
        onEdit();
      }}
      onValueCommit={(next) => void commit(next)}
    />
  );
}

/** Opens a tab of the plugin's page by the id its manifest gives it. */
type OpenTab = (id: string) => void;

/**
 * Checks again the choices that were refused while this setting stood in
 * their way, so that the operator need not choose them twice.
 */
function recheckRefusedSetups(pluginId: string, activationId?: string) {
  const { plugins, setups } = usePluginStore.getState();
  const plugin = plugins.find((one) => one.id === pluginId);
  if (!plugin || plugin.activationId !== activationId) return;
  for (const field of plugin.contributions.settings) {
    if (field.type !== "select" || field.setupCommand === undefined) continue;
    const setup = setups[setupKey(plugin, field)];
    if (
      setup?.key === field.key &&
      currentSetup(setup, plugin) &&
      setup.value !== (setup.saved ?? field.default) &&
      (setup.result.state === "refused" || setup.result.state === "failed")
    ) {
      requestSetup(plugin, field, setup.value, "status");
    }
  }
}

/** What can be played beside a picker: the choice it shows, if any. */
function previewOfChoice(
  plugin: PluginInfo,
  field: PluginStaticSelectField | PluginDynamicSelectField,
  choice: { value: string; label: string; playable?: boolean } | undefined,
  preview: PluginPreview,
): PreviewOf | null {
  const source = previewSourceOf(field);
  if (!source || !choice?.playable || plugin.status !== "enabled") return null;
  const { value: entry, label } = choice;
  return { preview, source, place: { group: field.key, entry }, label };
}

/** A setting whose choices the plugin lists, and may also keep itself. */
function DynamicSettingField({
  plugin,
  field,
  value,
  preview,
  onOpenTab,
}: {
  plugin: PluginInfo;
  field: PluginDynamicSelectField;
  value: PluginSettingValue | undefined;
  preview: PluginPreview;
  onOpenTab?: OpenTab;
}) {
  const { t } = useTranslation("plugins");
  const name = pluginDisplayName(plugin);
  const id = useId();
  const { saveCommand, saveArgKey, manageCollectionId } = field;
  const choices = usePluginOptions({
    plugin,
    optionsCommand: field.optionsCommand,
  });
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const [asked, setAsked] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const checking = useLasting(saving, WAIT_SHOWN_AFTER_MS);
  const [refusal, setRefusal] = useState<string | null>(null);

  const kept = saveCommand
    ? (choices.data?.selected ?? undefined)
    : typeof value === "string"
      ? value
      : undefined;
  // What was saved is shown until the plugin has told it back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each answer or new value ends the wait for it
  useEffect(() => {
    if (!saving) setAsked(null);
  }, [choices.data, value]);

  const commit = async (next: string) => {
    setRefusal(null);
    setAsked(next);
    setSaving(true);
    const store = usePluginStore.getState();
    const outcome =
      saveCommand && saveArgKey
        ? await store.runCommand({
            pluginId: plugin.id,
            actionId: saveCommand,
            sessionId: "",
            args: { ...field.saveFixedArgs, [saveArgKey]: next },
          })
        : await store.setSetting(plugin.id, field.key, next);
    setSaving(false);
    if (!outcome.ok) {
      setAsked(null);
      setRefusal(outcome.message ?? t("failure.setting", { name }));
      return;
    }
    if (saveCommand) recheckRefusedSetups(plugin.id, plugin.activationId);
  };

  const collection = plugin.contributions.collections?.find(
    (one) => one.id === manageCollectionId,
  );
  const allowEmpty = field.allowEmpty === true;
  const picker = {
    choices,
    value: asked ?? kept ?? (allowEmpty ? "" : undefined),
    allowEmpty,
    emptyStateText: field.emptyStateText,
  };
  const played = previewOfChoice(
    plugin,
    field,
    choices.data?.options.find((option) => option.value === picker.value),
    preview,
  );
  const noticeId = `${id}-notice`;
  return (
    <SettingsRow
      density="compact"
      label={field.label}
      description={field.description}
      action={({ labelId, descriptionId }) => (
        <div className="flex items-center gap-2">
          {played ? <PluginPreviewButton {...played} size="sm" /> : null}
          <PluginDynamicSelect
            {...picker}
            emptyLabel={field.emptyLabel}
            size="sm"
            className="max-w-72"
            disabled={busy}
            invalid={refusal !== null}
            labelId={labelId}
            describedBy={[descriptionId, noticeId, id]
              .filter(Boolean)
              .join(" ")}
            onChange={(next) => void commit(next)}
          />
        </div>
      )}
      detailsClassName="has-[>:empty]:hidden"
      details={
        <div className="space-y-2">
          {refusal ? (
            <p id={id} role="alert" className="text-xs text-destructive">
              {refusal}
            </p>
          ) : checking ? (
            <p id={id} role="status" className="text-xs text-muted-foreground">
              {t(saveCommand ? "options.saving" : "settingsForm.checking", {
                name,
              })}
            </p>
          ) : null}
          {played ? <PluginPreviewNotice {...played} /> : null}
          <PluginDynamicSelectNotice
            {...picker}
            id={noticeId}
            plugin={plugin}
            manage={
              collection && onOpenTab
                ? {
                    label: t("options.manage", { label: collection.label }),
                    open: () => onOpenTab(collection.id),
                  }
                : undefined
            }
          />
        </div>
      }
    />
  );
}

/**
 * One setting. The plugin may refuse a value before it is saved: the reason
 * is said under the field, which still shows what is kept.
 */
function SettingField({
  plugin,
  field,
  value,
  preview,
  blocked = false,
  className,
}: {
  plugin: PluginInfo;
  field: PluginSettingField;
  value: PluginSettingValue | undefined;
  preview: PluginPreview;
  /** Something is changing the whole group it stands in. */
  blocked?: boolean;
  className?: string;
}) {
  const { t } = useTranslation("plugins");
  const name = pluginDisplayName(plugin);
  const decorates = plugin.permissions.includes("decoration.render");
  const consent =
    decorates &&
    plugin.permissions.includes("decoration.completion") &&
    field.key === "soundEnabled";
  const pending = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const busy = pending || blocked;
  const setSetting = usePluginStore((state) => state.setSetting);
  const [asking, setAsking] = useState(false);
  const checking = useLasting(asking, WAIT_SHOWN_AFTER_MS);
  const [refusal, setRefusal] = useState<string | null>(null);
  const id = useId();
  const noticeId = refusal || checking ? id : undefined;
  const setup = usePluginSetup(plugin, field, value);
  const chosen = setup?.target ?? (typeof value === "string" ? value : "");
  const played =
    field.type === "select"
      ? previewOfChoice(
          plugin,
          field,
          field.options?.find((option) => option.value === chosen),
          preview,
        )
      : null;

  /** Whether the host kept it. */
  const commit = async (next: PluginSettingValue): Promise<boolean> => {
    if (decorates && typeof next === "number") {
      if (field.key === "minMinutes" || field.key === "maxMinutes") {
        if (!Number.isInteger(next) || next < 1 || next > 120) {
          setRefusal(t("decoration.minutes"));
          return false;
        }
        const values = settingValues(plugin);
        const min =
          field.key === "minMinutes" ? next : (values.minMinutes ?? 5);
        const max =
          field.key === "maxMinutes" ? next : (values.maxMinutes ?? 10);
        if (typeof min !== "number" || typeof max !== "number" || min > max) {
          setRefusal(t("decoration.order"));
          return false;
        }
      }
      if (
        (field.key === "intensity" || field.key === "volume") &&
        (next < 0 || next > 1)
      ) {
        setRefusal(t("decoration.unit"));
        return false;
      }
    }
    setRefusal(null);
    setAsking(true);
    const outcome = await setSetting(plugin.id, field.key, next);
    setAsking(false);
    if (!outcome.ok) {
      setRefusal(outcome.message ?? t("failure.setting", { name }));
    }
    return outcome.ok;
  };

  return (
    <SettingsRow
      density="compact"
      className={className}
      label={consent ? t("decoration.sound") : field.label}
      description={consent ? t("decoration.purpose") : field.description}
      detailsClassName="has-[>:empty]:hidden"
      details={
        <div className="space-y-2">
          {setup ? (
            <PluginSetup {...setup} />
          ) : refusal ? (
            <p id={id} role="alert" className="text-xs text-destructive">
              {refusal}
            </p>
          ) : checking ? (
            <p id={id} role="status" className="text-xs text-muted-foreground">
              {t("settingsForm.checking", { name })}
            </p>
          ) : null}
          {played ? <PluginPreviewNotice {...played} /> : null}
        </div>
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
              onCheckedChange={(next) => void commit(next)}
            />
          );
        }
        if (field.type === "select") {
          return (
            <div className="flex items-center gap-2">
              {played ? <PluginPreviewButton {...played} size="sm" /> : null}
              <Select
                value={chosen}
                disabled={busy || setup?.busy}
                onValueChange={
                  setup ? setup.choose : (next) => void commit(next)
                }
              >
                <SelectTrigger
                  ref={setup?.picker}
                  size="sm"
                  aria-labelledby={labelId}
                  aria-describedby={noticeId}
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
            </div>
          );
        }
        const bounds = field.type === "number" ? sliderBounds(field) : null;
        if (field.type === "number" && bounds) {
          return (
            <SliderSettingField
              field={field}
              bounds={bounds}
              value={value}
              // Its own save leaves it on, so that it keeps the focus.
              disabled={busy && !asking}
              labelId={labelId}
              noticeId={noticeId}
              refused={refusal !== null}
              onCommit={commit}
              onEdit={() => setRefusal(null)}
            />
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
            onCommit={(next) => void commit(next)}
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
 * A group that folds away. How many of its switches are on is told also
 * while it is folded.
 */
function FoldedGroup({
  plugin,
  name,
  entries,
  values,
  options,
  preview,
  onOpenTab,
}: {
  plugin: PluginInfo;
  name: string;
  entries: readonly PluginSettingField[];
  values: ReturnType<typeof settingValues>;
  options?: PluginSettingsGroupOptions;
  preview: PluginPreview;
  onOpenTab?: OpenTab;
}) {
  const { t } = useTranslation("plugins");
  const [open, setOpen] = useState(options?.defaultOpen ?? false);
  const [query, setQuery] = useState("");
  const [clearing, setClearing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));

  const switches = entries.filter((field) => field.type === "boolean");
  const onlySwitches = switches.length === entries.length;
  const active = switches.filter((field) => values[field.key] === true);
  const filtered = onlySwitches && entries.length > MANY_SWITCHES;
  const wanted = filtered ? query.trim().toLocaleLowerCase() : "";
  const found = entries.filter(({ label, description }) =>
    [label, description].some((text) =>
      text?.toLocaleLowerCase().includes(wanted),
    ),
  );

  const clearAll = async () => {
    setClearing(true);
    setFailure(null);
    const kept: string[] = [];
    let reason: string | null = null;
    // One by one: the host takes a single change of a plugin at a time.
    for (const field of active) {
      const outcome = await usePluginStore
        .getState()
        .setSetting(plugin.id, field.key, false);
      if (!outcome.ok) {
        kept.push(field.label);
        reason ??= outcome.message;
      }
    }
    setClearing(false);
    if (kept.length > 0) {
      const names = kept.join(", ");
      setFailure(
        [t("settingsForm.clearFailed", { names }), reason]
          .filter(Boolean)
          .join(" "),
      );
    } else if (
      !document.activeElement ||
      document.activeElement === document.body
    ) {
      // The button is gone with the last active switch.
      trigger.current?.focus();
    }
  };

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        data-slot="plugin-settings-group"
        aria-labelledby={titleId}
        className="space-y-3"
      >
        <div className="flex items-center gap-4">
          <h2 className="min-w-0 flex-1">
            <CollapsibleTrigger asChild>
              <Button
                ref={trigger}
                type="button"
                variant="ghost"
                flush
                className="w-full justify-start"
                leftIcon={
                  <ChevronRight
                    className={cn(
                      "transition-transform motion-reduce:transition-none",
                      open && "rotate-90",
                    )}
                  />
                }
              >
                <span
                  id={titleId}
                  className="truncate font-display text-base font-medium tracking-tight text-foreground"
                >
                  {name}
                </span>
                {switches.length > 0 ? (
                  <Badge
                    variant="secondary"
                    className={cn(
                      active.length === 0 && "text-muted-foreground",
                    )}
                  >
                    {options?.summaryLabel
                      ? t("settingsForm.activeSummary", {
                          count: active.length,
                          label: options.summaryLabel,
                        })
                      : t("settingsForm.activeCount", { count: active.length })}
                  </Badge>
                ) : null}
                <span aria-hidden="true" className="ml-auto text-xs">
                  {t(open ? "settingsForm.hide" : "settingsForm.show")}
                </span>
              </Button>
            </CollapsibleTrigger>
          </h2>
          {open && onlySwitches && (active.length > 0 || clearing) ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              flush
              disabled={busy && !clearing}
              feedbackState={clearing ? "loading" : "idle"}
              loadingLabel={t("settingsForm.clearing")}
              aria-label={t("settingsForm.clearAllIn", { name })}
              onClick={() => void clearAll()}
            >
              {t("settingsForm.clearAll")}
            </Button>
          ) : null}
        </div>
        {failure ? (
          <p role="alert" className="text-xs text-destructive">
            {failure}
          </p>
        ) : null}
        <CollapsibleContent className="space-y-3">
          {filtered ? (
            <SearchBar
              value={query}
              onChange={setQuery}
              placeholder={t("settingsForm.filter")}
              aria-label={t("settingsForm.filterIn", { name })}
            />
          ) : null}
          {found.length === 0 ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("settingsForm.noMatch")}
            </p>
          ) : null}
          <div
            className={
              onlySwitches
                ? "grid grid-cols-1 gap-x-8 sm:grid-cols-2"
                : "divide-y divide-border"
            }
          >
            {found.map((field) => (
              <AnySettingField
                key={field.key}
                plugin={plugin}
                field={field}
                value={values[field.key]}
                preview={preview}
                blocked={clearing}
                className={onlySwitches ? "border-b border-border" : undefined}
                onOpenTab={onOpenTab}
              />
            ))}
          </div>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

function AnySettingField({
  onOpenTab,
  ...props
}: Parameters<typeof SettingField>[0] & { onOpenTab?: OpenTab }) {
  const { field } = props;
  return field.type === "select" && field.optionsCommand !== undefined ? (
    <DynamicSettingField
      plugin={props.plugin}
      field={field}
      value={props.value}
      preview={props.preview}
      onOpenTab={onOpenTab}
    />
  ) : (
    <SettingField {...props} />
  );
}

/** The values with each choice that is still being prepared in its place. */
function withPendingSetups(
  plugin: PluginInfo,
  values: ReturnType<typeof settingValues>,
  setups: Readonly<Record<string, Setup>>,
) {
  const effective = { ...values };
  for (const field of plugin.contributions.settings) {
    if (field.type !== "select" || field.setupCommand === undefined) continue;
    const setup = setups[setupKey(plugin, field)];
    if (setup?.key === field.key && currentSetup(setup, plugin)) {
      effective[field.key] = setup.value;
    }
  }
  return effective;
}

/**
 * A plugin's settings under the headings its manifest names, without those
 * that do not apply as the others stand. Each change goes to the host, and
 * the form shows a new value once the host has kept it. A choice that needs
 * a setup first shows at once what depends on it.
 */
export function PluginSettingsForm({
  plugin,
  onOpenTab,
}: {
  plugin: PluginInfo;
  onOpenTab?: OpenTab;
}) {
  const setups = usePluginStore((state) => state.setups);
  const preview = usePluginPreview(plugin, "");
  const values = settingValues(plugin);
  const shown = visibleSettings(
    plugin.contributions.settings,
    withPendingSetups(plugin, values, setups),
  );

  return (
    <SettingsSections data-slot="plugin-settings-form">
      {plugin.permissions.includes("decoration.render") &&
        plugin.status === "enabled" && <DecorationStatus plugin={plugin} />}
      {grouped(shown).map(({ name, entries }) => {
        const options = name
          ? plugin.contributions.settingsGroups?.[name]
          : undefined;
        if (
          name &&
          (options?.collapsible || shouldAutoCollapseGroup(entries, options))
        ) {
          return (
            <FoldedGroup
              key={name}
              plugin={plugin}
              name={name}
              entries={entries}
              values={values}
              options={options}
              preview={preview}
              onOpenTab={onOpenTab}
            />
          );
        }
        return (
          <SettingsSection key={name ?? ""} title={name}>
            {entries.map((field) => (
              <AnySettingField
                key={field.key}
                plugin={plugin}
                field={field}
                value={values[field.key]}
                preview={preview}
                onOpenTab={onOpenTab}
              />
            ))}
          </SettingsSection>
        );
      })}
    </SettingsSections>
  );
}
