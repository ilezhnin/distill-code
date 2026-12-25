import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/shared/ui/collapsible";
import { DisclosureButton } from "@/shared/ui/disclosure-button";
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
import {
  usePluginStore,
  type PluginCommandOutcome,
} from "../stores/pluginStore";

/** The words an answer is written with, in the operator's language. */
export interface CommandResultWords {
  yes: string;
  no: string;
  nothing: string;
}

/** `itemId` and `item_id` as "Item id". */
function readableKey(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A value on one line: a list entry, or what stands after a key. */
function resultLine(value: unknown, words: CommandResultWords): string {
  if (value === null || value === undefined) return words.nothing;
  if (typeof value === "boolean") return value ? words.yes : words.no;
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.length === 0
      ? words.nothing
      : value.map((entry) => resultLine(entry, words)).join(", ");
  }
  if (!isRecord(value)) return String(value);
  // A thing with a name is told by its name.
  for (const key of ["name", "label", "title"]) {
    const named = value[key];
    if (typeof named === "string" && named !== "") return named;
  }
  const members = Object.entries(value);
  return members.length === 0
    ? words.nothing
    : members
        .map(
          ([key, member]) =>
            `${readableKey(key)}: ${resultLine(member, words)}`,
        )
        .join(", ");
}

/**
 * What a command answered, as text the operator can read: a line for each
 * member, and a list entry on a line of its own. `null` when it answered
 * nothing.
 */
export function formatCommandResult(
  result: unknown,
  words: CommandResultWords,
): string | null {
  if (result === null || result === undefined) return null;
  if (Array.isArray(result)) {
    return result.length === 0
      ? words.nothing
      : result.map((entry) => `• ${resultLine(entry, words)}`).join("\n");
  }
  if (!isRecord(result)) return resultLine(result, words);
  const members = Object.entries(result);
  if (members.length === 0) return null;
  return members
    .map(([key, member]) => {
      if (Array.isArray(member) && member.length > 0) {
        const entries = member.map(
          (entry) => `  • ${resultLine(entry, words)}`,
        );
        return [`${readableKey(key)}:`, ...entries].join("\n");
      }
      return `${readableKey(key)}: ${resultLine(member, words)}`;
    })
    .join("\n");
}

type FormValues = Record<string, PluginSettingValue | undefined>;

function initialValues(fields: readonly PluginCommandField[]): FormValues {
  const values: FormValues = {};
  for (const field of fields) values[field.key] = field.default;
  return values;
}

/**
 * The `args` of a command out of what the form holds, or the field that
 * stops it: a required one left empty, or a number that is none or out of
 * its range.
 */
export function commandArgs(
  fields: readonly PluginCommandField[],
  values: FormValues,
):
  | { ok: true; args?: Record<string, PluginSettingValue> }
  | { ok: false; field: PluginCommandField; reason: "required" | "number" } {
  const args: Record<string, PluginSettingValue> = {};
  for (const field of fields) {
    const value = values[field.key];
    const empty =
      value === undefined || (typeof value === "string" && value.trim() === "");
    if (empty) {
      if (field.required) return { ok: false, field, reason: "required" };
      continue;
    }
    if (field.type === "number") {
      const number = typeof value === "number" ? value : Number(value);
      const outOfRange =
        (field.min !== undefined && number < field.min) ||
        (field.max !== undefined && number > field.max);
      if (!Number.isFinite(number) || outOfRange) {
        return { ok: false, field, reason: "number" };
      }
      args[field.key] = number;
      continue;
    }
    args[field.key] = value;
  }
  return Object.keys(args).length > 0 ? { ok: true, args } : { ok: true };
}

function CommandField({
  field,
  value,
  disabled,
  invalid,
  onChange,
}: {
  field: PluginCommandField;
  value: PluginSettingValue | undefined;
  disabled: boolean;
  invalid: boolean;
  onChange: (value: PluginSettingValue) => void;
}) {
  const { t } = useTranslation("plugins");
  return (
    <SettingsRow
      density="compact"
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
                size="sm"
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
            className="w-56"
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

type CommandRun =
  | { state: "invalid"; key: string; message: string }
  | { state: "running" }
  | { state: "done"; outcome: PluginCommandOutcome };

/**
 * One command: its button, the form of what it takes, and what it answered.
 * It runs in the chat `sessionId`, and waits for one when there is none,
 * unless it is `chatless`: then it runs on the plugin itself. `fixedArgs` are
 * sent as they are and their fields are not shown.
 */
export function PluginCommandRow({
  plugin,
  command,
  sessionId,
  chatless = false,
  fixedArgs,
  onSucceeded,
}: {
  plugin: PluginInfo;
  command: PluginCommandDescriptor;
  sessionId: string | null;
  chatless?: boolean;
  fixedArgs?: Readonly<Record<string, PluginSettingValue>>;
  onSucceeded?: (result: unknown) => void;
}) {
  const { t } = useTranslation("plugins");
  const fields = (command.fields ?? []).filter(
    (field) => !fixedArgs || !(field.key in fixedArgs),
  );
  const [values, setValues] = useState<FormValues>(() => initialValues(fields));
  const [run, setRun] = useState<CommandRun | null>(null);
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const runCommand = usePluginStore((state) => state.runCommand);
  const label = command.label || command.id;
  const running = run?.state === "running";

  const start = async () => {
    if (!sessionId && !chatless) return;
    const built = commandArgs(fields, values);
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
    setRun({ state: "running" });
    const args = { ...built.args, ...fixedArgs };
    const outcome = await runCommand({
      pluginId: plugin.id,
      actionId: command.id,
      sessionId: sessionId ?? "",
      ...(Object.keys(args).length > 0 ? { args } : {}),
    });
    setRun({ state: "done", outcome });
    if (outcome.ok) onSucceeded?.(outcome.result);
  };

  const outcome = run?.state === "done" ? run.outcome : null;
  const answer = outcome?.ok
    ? formatCommandResult(outcome.result, {
        yes: t("commands.yes"),
        no: t("commands.no"),
        nothing: t("commands.nothing"),
      })
    : null;
  const button = (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy || (!sessionId && !chatless)}
      feedbackState={running ? "loading" : "idle"}
      loadingLabel={t("commands.running")}
      aria-label={fields.length > 0 ? t("commands.run", { label }) : undefined}
      onClick={() => void start()}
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
            <CommandField
              key={field.key}
              field={field}
              value={values[field.key]}
              disabled={running}
              invalid={run?.state === "invalid" && run.key === field.key}
              onChange={(value) => {
                setValues((current) => ({ ...current, [field.key]: value }));
                if (run?.state === "invalid") setRun(null);
              }}
            />
          ))}
          <div className="flex justify-end pt-1">{button}</div>
        </div>
      )}
      {run?.state === "invalid" ? (
        <p role="alert" className="text-xs text-destructive">
          {run.message}
        </p>
      ) : null}
      {outcome && !outcome.ok ? (
        <p role="alert" className="text-xs text-destructive">
          {outcome.message ?? t("commands.failed")}
        </p>
      ) : null}
      {outcome?.ok ? (
        answer === null ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t("commands.emptyResult")}
          </p>
        ) : (
          <p
            role="status"
            aria-label={t("commands.result", { label })}
            className="max-h-48 overflow-auto rounded-sm border bg-muted/40 p-2 text-xs whitespace-pre-wrap"
          >
            {answer}
          </p>
        )
      ) : null}
    </li>
  );
}

/** Commands under the heading each one names. Those without one come first. */
function groupCommands(commands: readonly PluginCommandDescriptor[]) {
  const groups: { name: string | null; commands: PluginCommandDescriptor[] }[] =
    [];
  for (const command of commands) {
    const name = command.group?.trim() || null;
    let group = groups.find((known) => known.name === name);
    if (!group) {
      group = { name, commands: [] };
      if (name === null) groups.unshift(group);
      else groups.push(group);
    }
    group.commands.push(command);
  }
  return groups;
}

function CommandGroups({
  plugin,
  commands,
  sessionId,
}: {
  plugin: PluginInfo;
  commands: readonly PluginCommandDescriptor[];
  sessionId: string | null;
}) {
  return (
    <>
      {groupCommands(commands).map((group) => (
        <div
          key={group.name ?? ""}
          data-slot="plugin-command-group"
          className="mt-2"
        >
          {group.name ? (
            <p className="text-xs font-medium text-muted-foreground">
              {group.name}
            </p>
          ) : null}
          <ul className="mt-1 space-y-2" aria-label={group.name ?? undefined}>
            {group.commands.map((command) => (
              <PluginCommandRow
                key={command.id}
                plugin={plugin}
                command={command}
                sessionId={sessionId}
              />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

/**
 * The commands a plugin declared: a button each, a form for one that takes
 * something, and the rarely needed ones under "More actions".
 */
export function PluginCommands({
  plugin,
  sessionId,
}: {
  plugin: PluginInfo;
  sessionId: string | null;
}) {
  const { t } = useTranslation("plugins");
  const [showingMore, setShowingMore] = useState(false);
  const commands = plugin.contributions.commands;
  if (commands.length === 0) return null;
  const usual = commands.filter((command) => !command.advanced);
  const advanced = commands.filter((command) => command.advanced);
  return (
    <div data-slot="plugin-commands">
      <p className="text-xs text-muted-foreground">
        {t("commands.title")}
        {" · "}
        {t(sessionId ? "commands.inChat" : "commands.noChat")}
      </p>
      <CommandGroups plugin={plugin} commands={usual} sessionId={sessionId} />
      {advanced.length > 0 ? (
        <Collapsible
          className="mt-2"
          open={showingMore}
          onOpenChange={setShowingMore}
        >
          <CollapsibleTrigger asChild>
            <DisclosureButton type="button">
              {t("commands.more")}
            </DisclosureButton>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <CommandGroups
              plugin={plugin}
              commands={advanced}
              sessionId={sessionId}
            />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}
