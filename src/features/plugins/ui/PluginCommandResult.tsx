import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/shared/lib/cn";
import { Badge } from "@/shared/ui/badge";
import { Button, type ButtonFeedbackState } from "@/shared/ui/button";
import type { PluginBadgeTone } from "../api/plugins";
import {
  parseCommandOutput,
  type CommandRowTone,
  type CommandStatusTone,
  type StructuredCommandResult,
} from "../lib/commandResult";

const COPY_TOLD_MS = 2000;

const BADGE_TONES: Record<PluginBadgeTone, string> = {
  default: "",
  success: "border-transparent bg-success/10 text-success",
  warning: "border-transparent bg-warning/10 text-warning",
  destructive: "border-transparent bg-destructive/10 text-destructive",
  info: "border-transparent bg-info/10 text-info",
  muted: "text-muted-foreground",
};

const STATUS_BADGES: Record<CommandStatusTone, PluginBadgeTone> = {
  ready: "success",
  warning: "warning",
  error: "destructive",
  info: "info",
  muted: "muted",
};

const ROW_TONES: Record<CommandRowTone, string> = {
  default: "text-foreground",
  success: "text-success",
  warning: "text-warning",
  destructive: "text-destructive",
  muted: "text-muted-foreground",
};

/** A pill whose words a plugin chose, in the color of the state it names. */
export function PluginBadge({
  label,
  tone = "default",
  dot = false,
}: {
  label: string;
  tone?: PluginBadgeTone;
  dot?: boolean;
}) {
  return (
    <Badge variant="secondary" data-tone={tone} className={BADGE_TONES[tone]}>
      {dot ? (
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full bg-current"
        />
      ) : null}
      {label}
    </Badge>
  );
}

function CopyOutput({ text }: { text: string }) {
  const { t } = useTranslation("plugins");
  const [state, setState] = useState<ButtonFeedbackState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    clearTimeout(timer.current);
    let told: ButtonFeedbackState = "success";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      told = "error";
    }
    setState(told);
    timer.current = setTimeout(() => setState("idle"), COPY_TOLD_MS);
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      feedbackState={state}
      successLabel={t("result.copied")}
      errorLabel={t("result.copyFailed")}
      onClick={() => void copy()}
    >
      {t("result.copy")}
    </Button>
  );
}

function StructuredRows({ data }: { data: StructuredCommandResult }) {
  if (data.kind === "status-list") {
    return (
      <ul className="divide-y divide-border">
        {data.items.map((item, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: an answer is drawn once and never reordered
            key={index}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5"
          >
            <span className="min-w-32 text-sm text-foreground">
              {item.label}
            </span>
            <PluginBadge
              dot
              label={item.statusLabel}
              tone={STATUS_BADGES[item.status]}
            />
            {item.detail || item.meta ? (
              <span className="min-w-0 flex-1 basis-48 text-xs text-muted-foreground">
                {item.detail}
                {item.meta ? (
                  <span className="block font-mono text-[11px]">
                    {item.meta}
                  </span>
                ) : null}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <dl className="divide-y divide-border">
      {data.rows.map((row, index) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: an answer is drawn once and never reordered
          key={index}
          className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2.5"
        >
          <dt className="min-w-32 text-xs text-muted-foreground">
            {row.label}
          </dt>
          <dd
            className={cn(
              "min-w-0 flex-1 basis-48 wrap-anywhere",
              row.mono ? "font-mono text-xs" : "text-sm",
              ROW_TONES[row.tone ?? "default"],
            )}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * What a command answered: rows when the plugin described them, otherwise
 * plain readable text. All of it is text, whatever a plugin puts in it.
 */
export function PluginCommandResult({
  label,
  result,
}: {
  label: string;
  result: unknown;
}) {
  const { t } = useTranslation("plugins");
  const output = parseCommandOutput(result, {
    yes: t("commands.yes"),
    no: t("commands.no"),
    nothing: t("commands.nothing"),
  });
  if (!output) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t("commands.emptyResult")}
      </p>
    );
  }
  const name = t("commands.result", { label });
  const box =
    "max-h-72 overflow-y-auto rounded-md border border-border bg-card select-text";
  if (output.kind === "legacy") {
    return (
      <div data-slot="plugin-command-result" className="space-y-1">
        <p
          role="status"
          aria-label={name}
          className={cn(
            box,
            "px-3 py-2.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere",
          )}
        >
          {output.text}
        </p>
        <div className="flex justify-end">
          <CopyOutput text={output.text} />
        </div>
      </div>
    );
  }
  const { data } = output;
  const empty =
    data.kind === "status-list" ? !data.items.length : !data.rows.length;
  return (
    <div
      data-slot="plugin-command-result"
      role="status"
      aria-label={name}
      className={cn(box, "divide-y divide-border")}
    >
      {data.summary ? (
        <p className="px-3 py-2.5 text-sm font-medium">{data.summary}</p>
      ) : null}
      {empty ? (
        data.summary ? null : (
          <p className="px-3 py-2.5 text-sm text-muted-foreground">
            {t("commands.nothing")}
          </p>
        )
      ) : (
        <StructuredRows data={data} />
      )}
    </div>
  );
}
