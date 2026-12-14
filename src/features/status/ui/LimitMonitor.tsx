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
import { accountUsageFor } from "../lib/accountUsage";
import { seriesKey, appendReading } from "../lib/limitHistory";
import {
  getUsageSections,
  getTightestUsageSection,
} from "../lib/rateLimitWindows";
import { formatUsedPercent } from "../lib/rateLimitFormatters";
import { useLimitHistory } from "../stores/limitHistoryStore";
import { LimitChart } from "./LimitChart";

function ActiveSessions({
  accountId,
  provider,
}: {
  accountId: string;
  provider: string;
}) {
  const { t } = useTranslation("status");
  const chats = useChatSessionStore(
    useShallow((state) =>
      state.sessions.filter((s) => s.accountId === accountId),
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
  const peak = rows[0]?.total || 1;
  return (
    <section className="space-y-2 border-t pt-4 text-xs">
      <h3 className="font-semibold text-sm">
        {t("pace.active", { count: rows.length })}
      </h3>
      {rows.length ? (
        <>
          <p className="text-muted-foreground">{t("pace.tokens")}</p>
          <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_4rem_4rem] gap-2 text-right text-muted-foreground">
            <span className="text-left">{t("roster.session")}</span>
            <span />
            <span>{t("pace.output")}</span>
            <span>{t("pace.total")}</span>
          </div>
          <div className="max-h-48 overflow-y-auto">
            {rows.map(({ chat, slice, total }, i) => (
              <div
                key={chat.id}
                className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_4rem_4rem] items-center gap-2 py-1.5 text-right tabular-nums"
              >
                <div className="truncate text-left" title={chat.title}>
                  {chat.title || t("roster.session")}
                </div>
                <div className="rounded-sm bg-muted">
                  <div
                    className="h-2 rounded-sm"
                    style={{
                      width: `${(total / peak) * 100}%`,
                      backgroundColor: `var(--chart-${(i % 5) + 1})`,
                    }}
                  />
                </div>
                <span>
                  {slice ? formatUsageTokens(slice.outputTokens) : "—"}
                </span>
                <strong>{slice ? formatUsageTokens(total) : "—"}</strong>
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="text-muted-foreground">{t("pace.idle")}</p>
      )}
    </section>
  );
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
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>{t("pace.title")}</DialogTitle>
          <DialogDescription>{t("pace.description")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4">
          {failed && (
            <p role="alert" className="text-destructive text-xs">
              {t("pace.failed")}
            </p>
          )}
          {choices.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Select
                value={accountId ?? ""}
                onValueChange={(value) => {
                  setSelected(value);
                  setWindowKey("");
                }}
              >
                <SelectTrigger
                  className="min-w-0 flex-1"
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
          {section &&
          end &&
          end > now &&
          current &&
          Math.abs(current.end - end) <= 60000 ? (
            <LimitChart
              key={key}
              current={current}
              previous={periods.slice(1)}
              now={now}
              stale={stale}
            />
          ) : (
            <p className="text-xs text-muted-foreground">
              {section ? t("pace.unavailable") : t("roster.limitsUnavailable")}
            </p>
          )}
          {provider && accountId && (
            <ActiveSessions
              provider={provider.provider}
              accountId={accountId}
            />
          )}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
