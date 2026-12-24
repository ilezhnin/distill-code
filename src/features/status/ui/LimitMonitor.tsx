import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import { accountStatusIsStale } from "@/features/providers/lib/providerAccountStatus";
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
import { accountUsageFor, isMeasured } from "../lib/accountUsage";
import {
  seriesKey,
  appendReading,
  chartHistory,
  isWeeklyQuota,
  longestGap,
  monitorSections,
  estimatePace,
  weeklyAxis,
} from "../lib/limitHistory";
import {
  getUsageSections,
  getTightestUsageSection,
} from "../lib/rateLimitWindows";
import { formatUsedPercent } from "../lib/rateLimitFormatters";
import {
  restoreLimitHistory,
  useLimitHistory,
} from "../stores/limitHistoryStore";
import { LimitPlan } from "./LimitPlan";
import { LimitDay } from "./LimitDay";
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
  const status = accountId ? statuses[accountId] : undefined;
  const at = status?.lastUpdatedAt ?? 0;
  // A status notification can arrive between status bar clock ticks.
  if (at > now && at - now <= 30000) now = at;
  const sections = provider ? monitorSections(provider, at) : [];
  const tightest = provider && getTightestUsageSection(provider);
  const section =
    sections.find((s) => s.key === windowKey) ??
    sections.find(
      (s) =>
        (s.key === "weekly" ||
          (s.awaitingUsage &&
            s.label === "weekly" &&
            tightest?.window.usedPercent === 0)) &&
        weeklyAxis(sections, s, now),
    ) ??
    sections.find((s) => s.key === tightest?.key) ??
    sections[0] ??
    null;
  const [depth, setDepth] = useState(0);
  const rows = useActiveSessions({
    accountId: accountId ?? "",
    provider: provider?.provider ?? "",
  });
  const end = section?.window.resetsAt;
  const key =
    provider && accountId && section
      ? seriesKey(provider.provider, accountId, section)
      : "";
  const saved = history[key] ?? [];
  // A read that failed or was put off does not undo the last good one: it
  // stands until its window ends or it is too old to forecast from. A limited
  // account's status may carry a refused turn's time, so its reading counts
  // once it is charted.
  const stale =
    !provider ||
    !section ||
    (!isMeasured(provider) && saved[0]?.samples.at(-1)?.[0] !== at) ||
    (!!end && end <= now) ||
    at > now ||
    now - at > longestGap(section.window.windowMinutes);
  const cachedAt = at && accountStatusIsStale(status, now) ? at : null;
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
  const cycle = section?.awaitingUsage ? null : valid;
  const netUsage = provider?.provider === "antigravity-acp";
  const trend =
    cycle &&
    !stale &&
    cycle.samples.at(-1)?.[0] === at &&
    cycle.samples.at(-1)?.[1] === section?.window.usedPercent
      ? estimatePace(cycle, now, netUsage)
      : null;

  const week = weeklyAxis(sections, section, now);
  const weekly =
    !!week &&
    (range ? range === "week" : section?.window.windowMinutes === week.minutes);
  const visible = valid ? periods : periods.filter((p) => p.end <= now);
  const charts = chartHistory(visible, now, weekly ? week : null, netUsage);
  const count = Math.min(depth, charts.length - 1);
  const dayDetail =
    !weekly &&
    !!week &&
    !!section &&
    isWeeklyQuota(section.window.windowMinutes) &&
    !section.awaitingUsage;
  const displayed = charts.slice(0, count + 1);
  const currentTurn = provider?.provider === "codex-acp";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        size="2xl"
        surface="solid"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus();
        }}
        className="rounded-xl border border-border bg-card text-foreground tabular-nums outline-none [&_[data-slot=dialog-close]]:top-6"
      >
        <DialogHeader className="group-has-data-[slot=dialog-body]/dialog:pt-4">
          <DialogTitle className="sr-only">{t("pace.title")}</DialogTitle>
          <DialogDescription className="sr-only">
            {t("pace.description")}
          </DialogDescription>
          {choices.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pr-8">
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
                    <SelectValue>
                      {section.modelId && `${section.modelId} · `}
                      {t(`roster.${section.label}`)}
                    </SelectValue>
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
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {charts.length > 1 && (
                  <Select
                    value={String(count)}
                    onValueChange={(value) => setDepth(Number(value))}
                  >
                    <SelectTrigger
                      size="sm"
                      className="px-2 text-xs"
                      aria-label={t("pace.compare")}
                    >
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
                {week && (
                  <ToggleGroup
                    type="single"
                    value={weekly ? "week" : "day"}
                    onValueChange={(value) => {
                      if (value === "day" || value === "week") {
                        useLimitHistory.setState({ range: value });
                        setDepth(0);
                      }
                    }}
                    variant="outline"
                    size="sm"
                    aria-label={t("pace.range")}
                  >
                    <ToggleGroupItem value="day" className="px-3">
                      {t("pace.day")}
                    </ToggleGroupItem>
                    <ToggleGroupItem value="week" className="px-3">
                      {t("pace.week")}
                    </ToggleGroupItem>
                  </ToggleGroup>
                )}
              </div>
            </div>
          )}
        </DialogHeader>
        <DialogBody className="space-y-4 overflow-x-hidden">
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
              {!dayDetail && (
                <LimitPlan
                  key={`${key}-${end}`}
                  used={section.window.usedPercent}
                  now={now}
                  at={at}
                  end={cycle?.end ?? null}
                  awaitingUsage={!!section.awaitingUsage}
                  stale={stale}
                  cachedAt={cachedAt}
                  trend={trend}
                />
              )}
              {weekly ? (
                <LimitChart
                  key={key}
                  charts={displayed}
                  now={now}
                  trend={trend}
                  cycle={cycle}
                />
              ) : (
                <LimitDay
                  key={key}
                  periods={visible}
                  netUsage={netUsage}
                  charts={displayed}
                  cycle={cycle}
                  now={now}
                  stale={stale}
                  cachedAt={cachedAt}
                  detail={dayDetail}
                />
              )}
              {rows.length > 0 && (
                <div className="space-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-medium text-foreground">
                      {t("pace.active", { count: rows.length })}
                    </h3>
                    <span title={t("pace.attribution")}>
                      {t(currentTurn ? "pace.turnTokens" : "pace.tokens")}
                    </span>
                  </div>
                  <ul className="max-h-36 overflow-y-auto">
                    {rows.map((row) => {
                      const tokens =
                        row.total === null ? "—" : formatUsageTokens(row.total);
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
                </div>
              )}
            </>
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
