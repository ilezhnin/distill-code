import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocaleFormatting } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";
import { getProviderIcon } from "@/shared/ui/icons/ProviderIcons";
import {
  formatLocalDay,
  formatUsageTokens,
} from "@/features/stats/lib/usageFormatters";
import {
  buildUsageHistory,
  periodDetails,
  type HistoryMode,
} from "@/features/stats/lib/usageHistory";
import { providerDisplayName } from "@/features/stats/lib/usageProvider";
import type {
  UsageLedger,
  UsageOverviewDailyPoint,
} from "@/features/stats/lib/usageTypes";

const colors = [
  "bg-muted-foreground/10",
  "bg-chart-2/25 dark:bg-chart-2/30",
  "bg-[color-mix(in_srgb,var(--color-blue-500)_44%,transparent)] dark:bg-chart-2/55",
  "bg-[color-mix(in_srgb,var(--color-blue-500)_70%,transparent)] dark:bg-chart-2/80",
  "bg-[color-mix(in_srgb,var(--color-blue-500)_60%,var(--info))] dark:bg-info",
  "bg-info dark:bg-[color-mix(in_srgb,var(--info)_62%,white)]",
];
const modes = ["daily", "weekly", "cumulative"] as const;

export function UsageHistory({
  daily,
  records,
  providerFilter,
}: {
  daily: UsageOverviewDailyPoint[];
  records: UsageLedger["daily"];
  providerFilter: string | null;
}) {
  const { t } = useTranslation("settings");
  const { formatDate, formatNumber } = useLocaleFormatting();
  const [mode, setMode] = useState<HistoryMode>("daily");
  const [yearsBack, setYearsBack] = useState(0);
  const [pinned, setPinned] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const today = formatLocalDay(new Date());
  const history = useMemo(
    () => buildUsageHistory(daily, mode, yearsBack, today),
    [daily, mode, yearsBack, today],
  );
  const { start, end, periods, months, total, peak, offset, intensity } =
    history;
  const calendar = mode === "daily";
  const last = periods.length - 1;
  const latest = periods.findLastIndex((p) => p.tokens > 0);
  const index = Math.min(last, hover ?? pinned ?? (latest < 0 ? last : latest));
  const point = periods[index];
  const {
    providers,
    missing,
    input,
    output,
    cache,
    total: allTokens,
    providerOverlap,
    mixMismatch,
  } = useMemo(() => periodDetails(records, point), [records, point]);
  const weekCount = Math.ceil((offset + periods.length) / 7);
  const columns = calendar ? weekCount : periods.length;
  const date = (d: Date) => formatDate(d, { day: "numeric", month: "short" });
  const range = (a: Date, b: Date) =>
    a.getTime() === b.getTime() ? date(a) : `${date(a)} – ${date(b)}`;
  const label = (d: Date) => formatDate(d, { month: "short", year: "numeric" });
  const valueText = t("stats.segmentAria", {
    label: range(point.start, point.end),
    tokens: formatNumber(point.tokens),
  });
  const select = (next: number | null) => {
    setHover(null);
    setPinned(next);
  };
  const max = periods[peak].tokens || 1;
  const gradient = useId();
  const line = useMemo(
    () =>
      mode === "cumulative"
        ? periods
            .map(
              (p, i) =>
                `${(100 * (i + 0.5)) / periods.length},${100 - (100 * p.tokens) / max}`,
            )
            .join(" ")
        : "",
    [periods, mode, max],
  );

  return (
    <section className="@container rounded-lg border border-border/70 p-4 text-xs text-muted-foreground tabular-nums">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-foreground">
          {t("stats.history.title")}
        </h4>
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={mode}
          aria-label={t("stats.history.title")}
          onValueChange={(v) => {
            if (v) {
              setMode(v as HistoryMode);
              select(null);
            }
          }}
        >
          {modes.map((m) => (
            <ToggleGroupItem
              value={m}
              key={m}
              className="flex-none px-2.5 text-xs"
            >
              {t(`stats.history.${m}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </header>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex items-baseline gap-2">
          <strong
            className="text-2xl font-semibold text-foreground"
            title={formatNumber(total)}
          >
            {formatUsageTokens(total)}
          </strong>
          {t("stats.tokens")}
          <span className="text-muted-foreground/60">·</span>
          {t("stats.history.days", { count: history.activeDays })}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t("stats.history.previous")}
            disabled={!history.hasEarlier}
            onClick={() => {
              setYearsBack((y) => y + 1);
              select(null);
            }}
          >
            <ChevronLeft />
          </Button>
          <span>
            {label(start)} – {label(end)}
          </span>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t("stats.history.next")}
            disabled={!yearsBack}
            onClick={() => {
              setYearsBack((y) => y - 1);
              select(null);
            }}
          >
            <ChevronRight />
          </Button>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <div
          aria-hidden
          className={cn(
            "hidden w-10 shrink-0 self-start text-[11px] @sm:grid",
            calendar ? "grid-rows-7" : "h-36",
          )}
        >
          {calendar ? (
            [1, 3, 5, 7].map((day) => (
              <span
                key={day}
                className="flex h-[clamp(7px,1.85cqw,24px)] items-center"
                style={{ gridRow: day }}
              >
                {formatDate(
                  new Date(start.getFullYear(), start.getMonth(), day - offset),
                  { weekday: "short" },
                )}
              </span>
            ))
          ) : (
            <div className="flex flex-col justify-between">
              {[max, max / 2, 0].map((n) => (
                <span key={n}>{formatUsageTokens(Math.round(n))}</span>
              ))}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div
            role="slider"
            tabIndex={0}
            aria-label={t(`stats.history.${mode}`)}
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={index}
            aria-valuetext={valueText}
            className={cn(
              "relative grid cursor-crosshair rounded-sm outline-offset-4 focus-visible:outline-2 focus-visible:outline-ring",
              calendar ? "grid-flow-col grid-rows-7" : "h-36",
            )}
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0,1fr))` }}
            onPointerLeave={() => setHover(null)}
            onPointerMove={(e) => {
              const i = (e.target as HTMLElement).dataset.index;
              if (i != null) setHover(Number(i));
            }}
            onClick={(e) => {
              const i = (e.target as HTMLElement).dataset.index;
              if (i != null) select(Number(i));
            }}
            onKeyDown={(e) => {
              const step = calendar ? 7 : 1;
              const actions: Record<string, number | null> = {
                Home: 0,
                End: last,
                ArrowLeft: index - step,
                ArrowRight: index + step,
                ArrowUp: index + (calendar ? -1 : 1),
                ArrowDown: index + (calendar ? 1 : -1),
                Escape: null,
              };
              if (!Object.hasOwn(actions, e.key)) return;
              e.preventDefault();
              const next = actions[e.key];
              select(next === null ? null : Math.max(0, Math.min(last, next)));
            }}
          >
            {!calendar && (
              <>
                {[0, 50, 100].map((y) => (
                  <span
                    key={y}
                    className="pointer-events-none absolute inset-x-0 border-t border-dashed border-border/70"
                    style={{ top: `${y}%` }}
                  />
                ))}
                {mode === "cumulative" && (
                  <svg
                    aria-hidden
                    className="pointer-events-none absolute inset-0 h-full w-full overflow-visible text-chart-2"
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                  >
                    <title>{t("stats.history.cumulative")}</title>
                    <defs>
                      <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                        <stop stopColor="currentColor" stopOpacity=".4" />
                        <stop
                          offset="1"
                          stopColor="currentColor"
                          stopOpacity=".03"
                        />
                      </linearGradient>
                    </defs>
                    <polygon
                      points={`0,100 ${line} 100,100`}
                      fill={`url(#${gradient})`}
                    />
                    <polyline
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      vectorEffect="non-scaling-stroke"
                      points={line}
                    />
                  </svg>
                )}
              </>
            )}
            {periods.map((p, i) =>
              calendar ? (
                <span
                  key={p.end.getTime()}
                  data-index={i}
                  className="flex h-[clamp(7px,1.85cqw,24px)] p-px @2xl:p-[1.5px]"
                  style={i === 0 ? { gridRow: offset + 1 } : undefined}
                >
                  <span
                    className={cn(
                      "pointer-events-none w-full rounded-[2px] @2xl:rounded-[4px]",
                      colors[intensity[i]],
                      index === i &&
                        "relative z-10 ring-2 ring-foreground ring-offset-1 ring-offset-card",
                    )}
                  />
                </span>
              ) : (
                <span
                  data-index={i}
                  key={p.end.getTime()}
                  className="relative flex items-end justify-center"
                >
                  {mode === "weekly" ? (
                    <span
                      className={cn(
                        "pointer-events-none w-4/5 rounded-t-[3px]",
                        index === i ? "bg-info" : "bg-chart-2/70",
                      )}
                      style={{
                        height: p.tokens
                          ? `max(2px,${(p.tokens / max) * 100}%)`
                          : "0",
                      }}
                    />
                  ) : null}
                  {index === i && (
                    <span className="pointer-events-none absolute inset-y-0 w-px bg-foreground/50">
                      <span
                        className="absolute size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-info ring-2 ring-card"
                        style={{ bottom: `${(p.tokens / max) * 100}%` }}
                      />
                    </span>
                  )}
                </span>
              ),
            )}
          </div>
          <div aria-hidden className="relative mt-2 h-4 text-[11px]">
            {months.map(({ date: d, index: i }, j) => (
              <span
                key={d.getTime()}
                className={cn("absolute", j % 2 !== 0 && "hidden @xl:block")}
                style={{
                  left: `min(${(100 * (calendar ? Math.floor((i + offset) / 7) : i)) / columns}%, 100% - 1.6rem)`,
                }}
              >
                {formatDate(d, { month: "short" })}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {total > 0 && mode !== "cumulative" ? (
          <Button
            type="button"
            variant="ghost"
            flush
            size="xs"
            onClick={() => select(peak)}
          >
            {t("stats.history.peak", {
              date: range(periods[peak].start, periods[peak].end),
              tokens: formatUsageTokens(max),
            })}
          </Button>
        ) : (
          <span>
            {total === 0
              ? t("stats.history.noTokens")
              : t("stats.history.since", { date: date(start) })}
          </span>
        )}
        {calendar && (
          <div className="flex items-center gap-1">
            {t("stats.less")}
            {colors.map((color) => (
              <span
                aria-hidden
                key={color}
                className={cn("size-2.5 rounded-[2px]", color)}
              />
            ))}
            {t("stats.more")}
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border/60 pt-3">
        <span className="font-medium text-foreground">{valueText}</span>
        {providerFilter && !providerOverlap && allTokens > 0 && (
          <span>
            {t("stats.history.share", {
              share: formatNumber(point.tokens / allTokens, {
                style: "percent",
                maximumFractionDigits: 1,
              }),
            })}
          </span>
        )}
        {!providerFilter && input + output + cache > 0 && (
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {(
              [
                ["newInput", input],
                ["output", output],
                ["cache", cache],
              ] as const
            ).map(([key, n]) => (
              <span key={key} title={formatNumber(n)}>
                {t(`stats.${key}`)}{" "}
                <span className="text-foreground">{formatUsageTokens(n)}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      {!providerFilter && (
        <div className="mt-2 flex min-h-4 flex-wrap gap-x-4 gap-y-1">
          {providers.map(([id, n]) => (
            <span
              key={id}
              className="inline-flex items-center gap-1.5"
              title={formatNumber(n)}
            >
              {getProviderIcon(id, "size-3.5")}
              {providerDisplayName(id)}{" "}
              <span className="text-foreground">{formatUsageTokens(n)}</span>
            </span>
          ))}
          {missing > 0 && (
            <span title={formatNumber(missing)}>
              {t("stats.history.unassigned")} {formatUsageTokens(missing)}
            </span>
          )}
        </div>
      )}
      {(providerOverlap || (!providerFilter && mixMismatch)) && (
        <p className="mt-2">{t("stats.history.mismatch")}</p>
      )}
    </section>
  );
}
