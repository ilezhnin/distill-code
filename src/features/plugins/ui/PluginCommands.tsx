import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import type { PluginCommandDescriptor, PluginInfo } from "../api/plugins";
import {
  usePluginStore,
  type PluginCommandOutcome,
} from "../stores/pluginStore";

/**
 * The `args` the operator typed: nothing, or a JSON object. Anything else is
 * refused before the host is asked.
 */
export function parseCommandArgs(
  text: string,
): { ok: true; args?: Record<string, unknown> } | { ok: false } {
  if (text.trim() === "") return { ok: true };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false };
  }
  return { ok: true, args: parsed as Record<string, unknown> };
}

/** What a command answered, as text the operator can read. */
export function formatCommandResult(result: unknown): string | null {
  if (result === null || result === undefined) return null;
  return typeof result === "string" ? result : JSON.stringify(result, null, 2);
}

type CommandRun =
  | { state: "invalid" }
  | { state: "running" }
  | { state: "done"; outcome: PluginCommandOutcome };

function PluginCommandRow({
  plugin,
  command,
  sessionId,
}: {
  plugin: PluginInfo;
  command: PluginCommandDescriptor;
  sessionId: string | null;
}) {
  const { t } = useTranslation("plugins");
  const [args, setArgs] = useState("");
  const [run, setRun] = useState<CommandRun | null>(null);
  const busy = usePluginStore((state) => Boolean(state.pending[plugin.id]));
  const runCommand = usePluginStore((state) => state.runCommand);
  const label = command.label || command.id;

  const start = async () => {
    const parsed = parseCommandArgs(args);
    if (!parsed.ok) {
      setRun({ state: "invalid" });
      return;
    }
    setRun({ state: "running" });
    const outcome = await runCommand({
      pluginId: plugin.id,
      actionId: command.id,
      sessionId: sessionId ?? "",
      ...(parsed.args ? { args: parsed.args } : {}),
    });
    setRun({ state: "done", outcome });
  };

  const outcome = run?.state === "done" ? run.outcome : null;
  const answer = outcome?.ok ? formatCommandResult(outcome.result) : null;

  return (
    <li data-slot="plugin-command" className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 text-xs">
          <span className="font-medium">{label}</span>
          {command.description ? (
            <span className="text-muted-foreground">
              {" "}
              {command.description}
            </span>
          ) : null}
        </span>
        <Input
          className="h-8 min-w-40 flex-1 font-mono text-xs"
          aria-label={t("commands.args", { label })}
          aria-invalid={run?.state === "invalid" ? true : undefined}
          placeholder="{}"
          value={args}
          disabled={run?.state === "running"}
          onChange={(event) => setArgs(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") void start();
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          feedbackState={run?.state === "running" ? "loading" : "idle"}
          loadingLabel={t("commands.running")}
          onClick={() => void start()}
        >
          {t("commands.run")}
        </Button>
      </div>
      {run?.state === "invalid" ? (
        <p role="alert" className="text-xs text-destructive">
          {t("commands.invalidArgs")}
        </p>
      ) : null}
      {outcome && !outcome.ok ? (
        <p role="alert" className="text-xs text-destructive">
          {t("commands.failed")}
          {outcome.message ? ` ${outcome.message}` : null}
        </p>
      ) : null}
      {outcome?.ok ? (
        answer === null ? (
          <p role="status" className="text-xs text-muted-foreground">
            {t("commands.emptyResult")}
          </p>
        ) : (
          <pre
            role="status"
            aria-label={t("commands.result", { label })}
            className="max-h-48 overflow-auto rounded-sm border bg-muted/40 p-2 font-mono text-xs whitespace-pre-wrap"
          >
            {answer}
          </pre>
        )
      ) : null}
    </li>
  );
}

/** The commands a plugin declared, each run on request with its answer. */
export function PluginCommands({
  plugin,
  sessionId,
}: {
  plugin: PluginInfo;
  sessionId: string | null;
}) {
  const { t } = useTranslation("plugins");
  const commands = plugin.contributions.commands;
  if (commands.length === 0) return null;
  return (
    <div data-slot="plugin-commands">
      <p className="text-xs text-muted-foreground">
        {t("commands.title")}
        {" · "}
        {t(sessionId ? "commands.inChat" : "commands.noChat")}
      </p>
      <ul className="mt-1 space-y-2">
        {commands.map((command) => (
          <PluginCommandRow
            key={command.id}
            plugin={plugin}
            command={command}
            sessionId={sessionId}
          />
        ))}
      </ul>
    </div>
  );
}
