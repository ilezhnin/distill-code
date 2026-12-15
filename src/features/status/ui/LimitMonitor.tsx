import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import { useProviderAccountsStore } from "@/features/providers/stores/providerAccountsStore";
import { providerDisplayName } from "@/features/providers/providerCatalog";
import { useUsageLedger } from "@/features/stats/lib/usageLedger";
import {
  Dialog,
  DialogBody,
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
  isWeeklyQuota,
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
import { useLocaleFormatting } from "@/shared/i18n";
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
    started: Date.parse(chat.createdAt),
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
    (provider ? getTightestUsageSection(provider) : null) ??
    sections[0] ??
    null;
  const [depth, setDepth] = useState(1);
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
    Math.abs(current.end - end) <= 60000
      ? current
      : null;
  const trend = valid && !stale ? estimatePace(valid, now) : null;
  const used = section?.window.usedPercent ?? 0;
  const statusText = stale
    ? t("pace.stale")
    : used >= 100
      ? t("pace.spent")
      : trend?.hit
        ? t("pace.exhaust", {
            date: formatDate(trend.hit, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
          })
        : trend
          ? t("pace.projected", { percent: formatUsedPercent(trend.atReset) })
          : t("roster.percentUsed", { percent: formatUsedPercent(used) });
  const tone =
    !stale && (trend?.hit || used >= 100)
      ? "var(--destructive)"
      : stale || !trend
        ? null
        : trend.atReset >= 80
          ? "var(--warning)"
          : "var(--success)";
  const week = weeklyAxis(sections, section, now);
  const weekly = range === "week" && !!week;
  const visible = valid ? periods : periods.filter((p) => p.end <= now);
  const charts = chartHistory(visible, now, weekly ? week : null);
  const count = Math.min(depth, charts.length - 1);
  const axis = charts[0];
  const start = axis.end - axis.minutes * 60000;
  let first = Infinity;
  let readings = 0;
  for (const p of visible) {
    if (
      p.end <= start ||
      (weekly && isWeeklyQuota(p.minutes) && Math.abs(p.end - axis.end) > 60000)
    )
      continue;
    for (const [t] of p.samples)
      if (t >= start && t <= now && t < axis.end) {
        first = Math.min(first, t);
        readings++;
      }
  }
  const boundary = (time: number) =>
    formatDate(time, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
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
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
        className="focus-override outline-none focus-visible:ring-0! focus-visible:ring-offset-0! tracking-normal w-full max-w-[900px] gap-0 rounded-xl border border-border bg-card p-5! font-[family-name:system-ui] text-foreground shadow-sm [&_[data-slot=dialog-close]]:top-6 [--input:color-mix(in_srgb,currentColor_12%,transparent)]"
      >
        <div className="flex flex-wrap items-start justify-between gap-2 pr-7">
          <div>
            <DialogTitle className="text-lg font-medium tracking-normal">
              {t("pace.title")}
            </DialogTitle>
            <DialogDescription className="mt-1 text-sm text-muted-foreground">
              {t("roster.percentUsed", { percent: formatUsedPercent(used) })} ·{" "}
              {t("pace.active", { count: rows.length })}
              {readings > 0 && (
                <>
                  {" "}
                  ·{" "}
                  {t("pace.readings", {
                    count: readings,
                    date: boundary(first),
                  })}
                </>
              )}
            </DialogDescription>
          </div>
          {section && (
            <span
              role="status"
              className="rounded-lg bg-muted px-2 py-1 text-sm font-medium"
              style={
                tone
                  ? {
                      backgroundColor: `color-mix(in srgb, ${tone} 10%, var(--card))`,
                      color: `color-mix(in srgb, ${tone} 65%, var(--foreground))`,
                    }
                  : undefined
              }
            >
              {trend?.basis === "cycle" && <>{t("pace.average")} · </>}
              {statusText}
            </span>
          )}
        </div>
        <DialogBody className="space-y-0 overflow-x-hidden px-0 pt-3 pb-0">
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
          <div className="flex flex-wrap items-center gap-3">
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
              aria-describedby={section && !week ? weekHint : undefined}
            >
              <ToggleGroupItem value="day" className="px-3">
                {t("pace.day")}
              </ToggleGroupItem>
              <ToggleGroupItem value="week" className="px-3" disabled={!week}>
                {t("pace.week")}
              </ToggleGroupItem>
            </ToggleGroup>
            <span className="mr-auto text-sm text-muted-foreground tabular-nums">
              {boundary(axis.end - axis.minutes * 60000)} – {boundary(axis.end)}
            </span>
            <Select
              value={String(count)}
              onValueChange={(value) => setDepth(Number(value))}
            >
              <SelectTrigger size="sm" aria-label={t("pace.compare")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[0, 1, 2, 3].map((n) => (
                  <SelectItem
                    key={n}
                    value={String(n)}
                    disabled={n >= charts.length}
                  >
                    {n ? t("pace.overlay", { count: n }) : t("pace.current")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {section && !week && (
            <p id={weekHint} className="mt-1 text-xs text-muted-foreground">
              {t("pace.noWeek")}
            </p>
          )}
          <LimitChart
            key={`${key}-${axis.end}-${weekly}`}
            limit={section?.window ?? null}
            charts={charts.slice(0, count + 1)}
            weekly={weekly}
            now={now}
            trend={trend}
            currentTurn={provider?.provider === "codex-acp"}
            stale={stale}
            rows={rows}
          />
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            {choices.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={accountId ?? ""}
                  onValueChange={(value) => {
                    setSelected(value);
                    setWindowKey("");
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
                  <Select value={section.key} onValueChange={setWindowKey}>
                    <SelectTrigger size="sm" aria-label={t("pace.period")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {sections.map((s) => (
                        <SelectItem key={s.key} value={s.key}>
                          {s.modelId && `${s.modelId} · `}
                          {t(`roster.${s.label}`)} ·{" "}
                          {formatUsedPercent(s.window.usedPercent)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            <span className="text-xs text-muted-foreground">
              {end && end > now
                ? t("pace.reset", {
                    date: formatDate(end, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    }),
                  })
                : t("pace.tokens")}
            </span>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
