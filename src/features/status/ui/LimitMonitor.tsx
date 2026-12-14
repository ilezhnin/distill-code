import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { isSessionRunning } from "@/features/chat/lib/sessionActivity";
import { useProviderAccountsStore } from "@/features/providers/stores/providerAccountsStore";
import { providerDisplayName } from "@/features/providers/providerCatalog";
import { useUsageLedger } from "@/features/stats/lib/usageLedger";
import { formatUsageTokens } from "@/features/stats/lib/usageFormatters";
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
import { accountUsageFor } from "../lib/accountUsage";
import { seriesKey, appendReading, forecast } from "../lib/limitHistory";
import {
  getUsageSections,
  getTightestUsageSection,
} from "../lib/rateLimitWindows";
import { formatUsedPercent } from "../lib/rateLimitFormatters";
import { useLimitHistory } from "../stores/limitHistoryStore";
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
  const ledger = useUsageLedger();
  const rows = active
    .map((chat) => {
      const record = ledger.sessions[chat.id];
      const slice = record?.byProvider
        ? record.byProvider[provider]
        : record?.providerId === provider
          ? record
          : undefined;
      return { chat, slice, total: slice?.totalTokens ?? 0 };
    })
    .sort((a, b) => b.total - a.total);

  return rows.map(({ chat, slice, total }) => ({
    id: chat.id,
    title: chat.title,
    started: Date.parse(chat.createdAt),
    total: slice ? total : null,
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
  const { history, failed } = useLimitHistory();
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
  const sections = provider ? getUsageSections(provider) : [];
  const section =
    sections.find((s) => s.key === windowKey) ??
    (provider ? getTightestUsageSection(provider) : null);
  const [depth, setDepth] = useState(1);
  const { formatDate } = useLocaleFormatting();
  const rows = useActiveSessions({
    accountId: accountId ?? "",
    provider: provider?.provider ?? "",
  });
  const end = section?.window.resetsAt;
  const status = accountId ? statuses[accountId] : undefined;
  const at = status?.lastUpdatedAt ?? 0;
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
  const trend = valid && !stale ? forecast(valid, now) : null;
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
  const count = Math.min(depth, Math.max(0, periods.length - 1));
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
        className="focus-override outline-none focus-visible:ring-0! focus-visible:ring-offset-0! tracking-normal w-full max-w-[900px] gap-0 rounded-xl border border-black/10 bg-white p-5! font-[family-name:system-ui] text-zinc-950 shadow-sm dark:border-white/10 dark:bg-[#18181b] dark:text-zinc-100 [&_[data-slot=dialog-close]]:top-6 [--input:color-mix(in_srgb,currentColor_12%,transparent)]"
      >
        <div className="flex flex-wrap items-start justify-between gap-2 pr-7">
          <div>
            <DialogTitle className="text-lg font-medium tracking-normal">
              {t("pace.title")}
            </DialogTitle>
            <DialogDescription className="mt-1 text-sm text-[#737373] dark:text-zinc-400">
              {t("pace.active", { count: rows.length })} ·{" "}
              {t("pace.volume", {
                tokens: rows.every((r) => r.total !== null)
                  ? formatUsageTokens(
                      rows.reduce((sum, r) => sum + (r.total ?? 0), 0),
                    )
                  : "—",
              })}{" "}
              · {formatUsedPercent(used)}
            </DialogDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {section && (
              <span
                role="status"
                className={`rounded-lg px-2 py-1 text-sm font-medium ${!stale && (trend?.hit || used >= 100) ? "bg-red-500/10 text-red-700 dark:text-red-400" : stale || !trend ? "bg-zinc-400/10" : trend.atReset >= 80 ? "bg-[#ffa331]/10 text-[#a74b0a] dark:text-[#ffb366]" : "bg-[#00b991]/10 text-[#047857] dark:text-[#6ee7b7]"}`}
              >
                {statusText}
              </span>
            )}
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
                    disabled={n > 0 && n >= periods.length}
                  >
                    {n ? t("pace.overlay", { count: n }) : t("pace.current")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogBody className="space-y-0 overflow-x-hidden px-0 pt-3 pb-0">
          {failed && (
            <p role="alert" className="text-sm text-destructive">
              {t("pace.failed")}
            </p>
          )}
          <LimitChart
            current={valid}
            previous={periods.slice(1, count + 1)}
            now={now}
            trend={trend}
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

            <span className="text-xs text-[#737373] dark:text-zinc-400">
              {valid
                ? t("pace.reset", {
                    date: formatDate(valid.end, {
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
