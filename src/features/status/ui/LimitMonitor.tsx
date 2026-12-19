import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import { useProviderAccountsStore } from "@/features/providers/stores/providerAccountsStore";
import { providerDisplayName } from "@/features/providers/providerCatalog";
import { formatUsageTokens } from "@/features/stats/lib/usageFormatters";
import { useUsageLedger } from "@/features/stats/lib/usageLedger";
import {
  Dialog,
  DialogBody,
  DialogHeader,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/shared/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "@/shared/ui/select";
import { getProviderIcon } from "@/shared/ui/icons/ProviderIcons";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";
import { accountUsageFor } from "../lib/accountUsage";
import {
  seriesKey,
  appendReading,
  chartHistory,
  estimatePace,
  weeklyAxis,
} from "../lib/limitHistory";
import {
  formatDuration,
  getUsageSections,
  getTightestUsageSection,
} from "../lib/rateLimitWindows";
import { formatUsedPercent } from "../lib/rateLimitFormatters";
import {
  restoreLimitHistory,
  useLimitHistory,
} from "../stores/limitHistoryStore";
import { useLocaleFormatting } from "@/shared/i18n";
import { LimitPlan } from "./LimitPlan";
import { LimitChart } from "./LimitChart";

function useActiveSessions({
  accountId,
  provider,
}: {
  accountId: string;
  provider: string;
}) {
  const chats = useChatSessionStore(
    useShallow((state) =>
      state.sessions.filter((s) => !!accountId && s.accountId === accountId),
    ),
  );
  const active = useChatStore(
    useShallow((state) =>
      chats.filter((chat) => {
        const runtime = state.sessionStateById[chat.id];
        return runtime
          ? isSessionRunning(runtime.chatState) || !!runtime.activeRunId
          : !!chat.activeRunId;
      }),
    ),
  );
  const turns = useChatStore(
    useShallow((state) =>
      active.map((chat) => {
        const runtime = state.sessionStateById[chat.id];
        const turn = runtime?.tokenState?.turnUsage;
        // The session list may still name a settled run when a new one starts.
        return turn && turn.runId === runtime.activeRunId ? turn : undefined;
      }),
    ),
  );
  const ledger = useUsageLedger();
  const rows = active
    .map((chat, index) => {
      const record = ledger.sessions[chat.id];
      const slice =
        provider === "codex-acp"
          ? turns[index]
          : record?.byProvider
            ? record.byProvider[provider]
            : record?.providerId === provider
              ? record
              : undefined;
      return {
        chat,
        slice,
        total: slice ? slice.inputTokens + slice.outputTokens : 0,
      };
    })
    .sort((a, b) => b.total - a.total);

  return rows.map(({ chat, slice, total }) => ({
    id: chat.id,
    title: chat.title,
    total: total > 0 ? total : null,
    cache: slice?.cacheTokens,
    output: slice?.outputTokens,
  }));
}

export function LimitMonitor({
  initialAccount,
  now,
  onClose,
}: {
  initialAccount: string;
  now: number;
  onClose: () => void;
}) {
  const { t } = useTranslation("status");
  const accounts = useProviderAccountsStore((state) => state.accounts);
  const statuses = useProviderAccountsStore((state) => state.statuses);
  const { history, failed, range, recovery } = useLimitHistory();
  const weekHint = useId();
  const choices = accounts
    .filter((a) => a.enabled)
    .map((a) => ({ ...accountUsageFor(a, statuses[a.id]), accountId: a.id }))
    .filter((p) => getUsageSections(p).length);
  const [selected, setSelected] = useState(initialAccount);
  const [windowKey, setWindowKey] = useState("");
  const provider =
    choices.find((p) => p.accountId === selected) ??
    (selected ? undefined : choices[0]);
  const accountId = provider?.accountId;
  useEffect(() => {
    if (accountId) void restoreLimitHistory(accountId);
  }, [accountId]);
  const restoring = accountId && recovery[accountId];
  const sections = provider ? getUsageSections(provider) : [];
  const section =
    sections.find((s) => s.key === windowKey) ??
    sections.find((s) => s.key === "weekly" && weeklyAxis(sections, s, now)) ??
    (provider ? getTightestUsageSection(provider) : null) ??
    sections[0] ??
    null;
  const [depth, setDepth] = useState(0);
  const { formatDate } = useLocaleFormatting();
  const rows = useActiveSessions({
    accountId: accountId ?? "",
    provider: provider?.provider ?? "",
  });
  const end = section?.window.resetsAt;
  const status = accountId ? statuses[accountId] : undefined;
  const at = status?.lastUpdatedAt ?? 0;
  // A status notification can arrive between status bar clock ticks.
  if (at > now && at - now <= 30000) now = at;
  const stale =
    provider?.status !== "ok" ||
    !!status?.usageRetryAt ||
    !!status?.refused ||
    at > now ||
    now - at > 15 * 60000;
  const key =
    provider && accountId && section
      ? seriesKey(provider.provider, accountId, section)
      : "";
  const saved = history[key] ?? [];
  const periods = section && !stale ? appendReading(saved, section, at) : saved;
  const current = periods[0];

  const valid =
    section &&
    end &&
    end > now &&
    current &&
    current.minutes === section.window.windowMinutes &&
    at >= end - current.minutes * 60000 &&
    Math.abs(current.end - end) <= 60000
      ? current
      : null;
  const trend =
    valid &&
    !stale &&
    valid.samples.at(-1)?.[0] === at &&
    valid.samples.at(-1)?.[1] === section?.window.usedPercent
      ? estimatePace(valid, now)
      : null;

  const week = weeklyAxis(sections, section, now);
  const weekly =
    !!week &&
    (range ? range === "week" : section?.window.windowMinutes === week.minutes);
  const visible = valid ? periods : periods.filter((p) => p.end <= now);
  const charts = chartHistory(visible, now, weekly ? week : null);
  const count = Math.min(depth, charts.length - 1);
  const axis = charts[0];
  const date = (time: number) =>
    formatDate(time, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  const currentTurn = provider?.provider === "codex-acp";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        size="xl"
        surface="solid"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        className="rounded-xl border border-border bg-card text-foreground tabular-nums outline-none"
      >
        <DialogHeader>
          <DialogTitle className="pr-6 text-left text-lg">
            {t("pace.title")}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t("pace.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3 overflow-x-hidden">
          {choices.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={accountId ?? ""}
                onValueChange={(value) => {
                  setSelected(value);
                  setWindowKey("");
                  setDepth(0);
                }}
              >
                <SelectTrigger
                  className="min-w-0 max-w-full sm:max-w-64"
                  size="sm"
                  aria-label={t("pace.account")}
                >
                  <SelectValue placeholder={t("pace.account")} />
                </SelectTrigger>
                <SelectContent>
                  {choices.map((p) => (
                    <SelectItem key={p.accountId} value={p.accountId}>
                      {getProviderIcon(p.provider, "size-4")}
                      {providerDisplayName(p.provider)} · {p.accountLabel}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {section && (
                <Select
                  value={section.key}
                  onValueChange={(key) => {
                    setWindowKey(key);
                    setDepth(0);
                  }}
                >
                  <SelectTrigger
                    className="min-w-0 max-w-full sm:max-w-56"
                    size="sm"
                    aria-label={t("pace.period")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {sections.map((s) => (
                      <SelectItem key={s.key} value={s.key}>
                        {s.modelId && `${s.modelId} · `}
                        {t(`roster.${s.label}`)} ·{" "}
                        {t("roster.percentUsed", {
                          percent: formatUsedPercent(s.window.usedPercent),
                        })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}

          {restoring === "loading" && (
            <p className="text-sm text-muted-foreground">
              {t("pace.restoring")}
            </p>
          )}
          {restoring === "failed" && (
            <p role="alert" className="text-sm text-destructive">
              {t("pace.recoveryFailed")}
            </p>
          )}
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t("pace.failed")}
            </p>
          )}

          {!section ? (
            <p role="status" className="text-sm text-muted-foreground">
              {t("pace.unavailable")}
            </p>
          ) : (
            <>
              <LimitPlan
                key={`${key}-${end}`}
                used={section.window.usedPercent}
                at={at}
                end={valid?.end ?? null}
                stale={stale}
                trend={trend}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                {end && end > now && (
                  <span>
                    {t("pace.reset", {
                      date: date(end),
                      duration: formatDuration(end - now),
                    })}
                  </span>
                )}
                {!!at && <span>{t("pace.updated", { date: date(at) })}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
                <h3 className="mr-auto text-sm font-medium">
                  {t("pace.history")}
                </h3>
                {charts.length > 1 && (
                  <Select
                    value={String(count)}
                    onValueChange={(value) => setDepth(Number(value))}
                  >
                    <SelectTrigger size="sm" aria-label={t("pace.compare")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {charts.map((chart, n) => (
                        <SelectItem key={chart.end} value={String(n)}>
                          {n
                            ? t("pace.overlay", { count: n })
                            : t(count ? "pace.current" : "pace.compare")}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <ToggleGroup
                  type="single"
                  value={weekly ? "week" : "day"}
                  onValueChange={(value) => {
                    if (value === "day" || value === "week")
                      useLimitHistory.setState({ range: value });
                  }}
                  variant="outline"
                  size="sm"
                  aria-label={t("pace.range")}
                  aria-describedby={!week ? weekHint : undefined}
                >
                  <ToggleGroupItem value="day" className="px-3">
                    {t("pace.day")}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="week"
                    className="px-3"
                    disabled={!week}
                  >
                    {t("pace.week")}
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
              {!week && (
                <p id={weekHint} className="text-xs text-muted-foreground">
                  {t("pace.noWeek")}
                </p>
              )}
              <LimitChart
                key={`${key}-${axis.end}-${weekly}`}
                charts={charts.slice(0, count + 1)}
                weekly={weekly}
                now={now}
                trend={trend}
                cycle={valid}
              />
              <div className="space-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
                {rows.length ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-medium text-foreground">
                        {t("pace.active", { count: rows.length })}
                      </h3>
                      <span>
                        {t(currentTurn ? "pace.turnTokens" : "pace.tokens")}
                      </span>
                    </div>
                    <ul className="max-h-36 overflow-y-auto">
                      {rows.map((row) => {
                        const tokens =
                          row.total === null
                            ? "—"
                            : formatUsageTokens(row.total);
                        return (
                          <li
                            key={row.id}
                            className="flex justify-between gap-4 py-1 text-sm text-foreground"
                            title={
                              row.total === null
                                ? `${row.title} · ${t("pace.pending")}`
                                : t(
                                    currentTurn
                                      ? "pace.turnInfo"
                                      : "pace.sessionInfo",
                                    {
                                      name: row.title,
                                      total: tokens,
                                      cache: formatUsageTokens(row.cache ?? 0),
                                      output:
                                        row.output == null
                                          ? "—"
                                          : formatUsageTokens(row.output),
                                    },
                                  )
                            }
                          >
                            <span className="truncate">{row.title}</span>
                            <span>{tokens}</span>
                          </li>
                        );
                      })}
                    </ul>
                    <p>{t("pace.attribution")}</p>
                  </>
                ) : (
                  <p>{t("pace.idle")}</p>
                )}
              </div>
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
