import { useTranslation } from "react-i18next";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { Spinner } from "@/shared/ui/spinner";
import type { PluginDynamicOption, PluginInfo } from "../api/plugins";
import { pluginDisplayName, usePluginStore } from "../stores/pluginStore";
import { PluginBadge } from "./PluginCommandResult";
import type { PluginOptions } from "./usePluginOptions";

/**
 * Stands for "no choice" in the list, where Radix allows no empty value. No
 * option can hold it: a value with a control character is refused.
 */
const EMPTY_CHOICE = "\u0001";

/** What a picker can say of its value: nothing is ever told by a raw value. */
function choiceOf(
  choices: PluginOptions,
  value: string | undefined,
  allowEmpty: boolean,
): { option?: PluginDynamicOption; state: "chosen" | "empty" | "gone" | "" } {
  if (!value) return { state: value === "" && allowEmpty ? "empty" : "" };
  if (!choices.data) return { state: "" };
  const option = choices.data.options.find((one) => one.value === value);
  if (option) return { option, state: "chosen" };
  // A list from before the last change may not have the newest entry yet.
  return { state: choices.fresh ? "gone" : "" };
}

interface Picker {
  choices: PluginOptions;
  /** The stored choice. `""` is the empty one, `undefined` is none yet. */
  value: string | undefined;
  /** Offers to leave the choice empty. */
  allowEmpty?: boolean;
  emptyStateText?: string;
}

/** A list whose entries the plugin supplies while it is on screen. */
export function PluginDynamicSelect({
  choices,
  value,
  allowEmpty = false,
  emptyLabel,
  emptyStateText,
  disabled = false,
  invalid = false,
  size = "default",
  className,
  labelId,
  describedBy,
  onChange,
}: Picker & {
  emptyLabel?: string;
  disabled?: boolean;
  invalid?: boolean;
  size?: "sm" | "default";
  className?: string;
  labelId?: string;
  describedBy?: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation("plugins");
  const { data, slow } = choices;
  const options = data?.options ?? [];
  const { option, state } = choiceOf(choices, value, allowEmpty);
  const none = emptyLabel ?? t("options.none");

  let placeholder = data && !value ? t("options.choose") : "";
  if (slow) placeholder = t("options.loading");
  else if (state === "gone") placeholder = t("options.unavailable");
  else if (data && options.length === 0) {
    placeholder = emptyStateText ?? t("options.empty");
  }
  // An entry is shown only when the list has it.
  let shown = "";
  if (data && state === "chosen" && value) shown = value;
  if (data && state === "empty") shown = EMPTY_CHOICE;

  return (
    <Select
      value={shown}
      disabled={disabled || !data || (options.length === 0 && !allowEmpty)}
      onValueChange={(next) => {
        // Inside a form Radix reports "" when the entries change under it.
        if (next !== "") onChange(next === EMPTY_CHOICE ? "" : next);
      }}
    >
      <SelectTrigger
        size={size}
        className={cn(
          "min-w-36 max-w-full",
          state === "gone" && "data-[placeholder]:text-warning",
          className,
        )}
        aria-labelledby={labelId}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        aria-busy={choices.loading || undefined}
      >
        <SelectValue
          placeholder={
            slow ? (
              <>
                <Spinner decorative className="size-3.5" />
                {placeholder}
              </>
            ) : (
              placeholder
            )
          }
        >
          {option ? (
            <>
              <span className="truncate">{option.label}</span>
              {option.badge ? <PluginBadge {...option.badge} /> : null}
            </>
          ) : (
            none
          )}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {allowEmpty ? (
          <SelectItem value={EMPTY_CHOICE}>{none}</SelectItem>
        ) : null}
        {options.map((one) => (
          <SelectItem
            key={one.value}
            value={one.value}
            textValue={one.label}
            disabled={one.disabled}
          >
            <span className="flex min-w-0 flex-col items-start gap-0.5">
              <span className="flex items-center gap-2">
                {one.label}
                {one.badge ? <PluginBadge {...one.badge} /> : null}
              </span>
              {one.description ? (
                <span className="text-xs text-muted-foreground">
                  {one.description}
                </span>
              ) : null}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** What stands in the way of a choice, each with its way out. */
export function PluginDynamicSelectNotice({
  id,
  plugin,
  choices,
  value,
  allowEmpty = false,
  emptyStateText,
  manage,
}: Picker & {
  id?: string;
  plugin: PluginInfo;
  /** Opens where the entries are made and edited. */
  manage?: { label: string; open: () => void };
}) {
  const { t } = useTranslation("plugins");
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const setEnabled = usePluginStore((state) => state.setEnabled);
  const { option, state } = choiceOf(choices, value, allowEmpty);

  if (plugin.status !== "enabled") {
    return (
      <div
        id={id}
        role="status"
        className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"
      >
        {t("options.off", { name: pluginDisplayName(plugin) })}
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy}
          onClick={() => void setEnabled(plugin.id, true)}
        >
          {t("detail.turnOn")}
        </Button>
      </div>
    );
  }

  const isEmpty = choices.data?.options.length === 0;
  const troubled =
    option?.badge?.tone === "warning" || option?.badge?.tone === "destructive";
  let warning: string | null = null;
  if (state === "gone") warning = t("options.gone");
  else if (troubled) {
    warning = option?.description ?? option?.badge?.label ?? null;
  }
  // The list itself says that it is empty, unless it offers the empty choice.
  const note =
    isEmpty && allowEmpty && state !== "gone"
      ? (emptyStateText ?? t("options.empty"))
      : null;
  if (!choices.error && !warning && !note && !manage) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
      {choices.error || warning || note ? (
        <div id={id} className="space-y-1">
          {choices.error ? (
            <p role="alert" className="text-destructive">
              {choices.error}
            </p>
          ) : null}
          {warning ? (
            <p role="status" className="text-warning">
              {warning}
            </p>
          ) : null}
          {note ? <p className="text-muted-foreground">{note}</p> : null}
        </div>
      ) : null}
      {choices.error ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={choices.retry}
        >
          {t("page.retry")}
        </Button>
      ) : null}
      {manage ? (
        <Button
          type="button"
          variant={isEmpty || warning ? "outline" : "ghost"}
          flush={!isEmpty && !warning}
          size="xs"
          onClick={manage.open}
        >
          {manage.label}
        </Button>
      ) : null}
    </div>
  );
}
