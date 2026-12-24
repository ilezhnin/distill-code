import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocaleFormatting } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import {
  type chartHistory,
  dayUsage,
  type Period,
  progress,
} from "../lib/limitHistory";

const hour = 3600000;
const colors = [
  "var(--info)",
  "var(--chart-4)",
  "var(--chart-1)",
  "var(--muted-foreground)",
];

export function LimitDay({
  periods,
  netUsage,
  charts,
  cycle,
  now,
  stale,
  cachedAt,
  detail,
}: {
  periods: Period[];
  netUsage?: boolean;
  charts: ReturnType<typeof chartHistory>;
  cycle: Period | null;
  now: number;
  stale: boolean;
  /** When the last reading was taken, while newer ones are missing. */
  cachedAt: number | null;
  detail: boolean;
}) {
  const { t } = useTranslation("status");
  const { formatNumber, formatDate } = useLocaleFormatting();
  const [hover, setHover] = useState<number | null>(null);
  const axis = charts[0];
  const days = charts.map((chart, i) =>
    dayUsage(
      i === 0 && detail && cycle ? [cycle] : periods,
      chart,
      now,
      netUsage,
    ),
  );
  const [today] = days;
  const { first, start, total, hours, unassigned } = today;
  const idleReading = periods[0]?.awaitingUsage
    ? periods[0].samples.at(-1)?.[0]
    : undefined;
  const budget = cycle && total !== null && !stale ? today.budget : null;
  const left =
    budget !== null && total !== null
      ? Number((budget - total).toFixed(2))
      : null;
  const percent = (n: number) =>
    `${formatNumber(n, { maximumFractionDigits: 2 })}%`;
  const time = (at: number) =>
    formatDate(at, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const interval = (index: number) =>
    `${time(start + index * hour)}–${time(start + (index + 1) * hour)}`;
  const peak = Math.max(0, ...hours.map((n) => n ?? 0));
  const peakHour = hours.indexOf(peak);
  const maximum = Math.max(
    1,
    ...days.flatMap((d) => d.hours.map((n) => n ?? 0)),
  );
  const ceiling =
    maximum <= 2 ? Math.ceil(maximum) : Math.ceil(maximum / 2) * 2;
  const position = (at: number) => `${100 * progress(axis, at)}%`;
  // Match clock hours on comparison days even when DST changes the day length.
  const values = hours.map((_, i) => {
    const clock = new Date(start + i * hour).getHours();
    return days.map((day) => {
      const index =
        day.hours.length === hours.length
          ? i
          : day.hours.findIndex(
              (_, j) => new Date(day.start + j * hour).getHours() === clock,
            );
      return day.hours[index] ?? null;
    });
  });
  const peakText =
    peak > 0
      ? t("pace.peak", { time: interval(peakHour), percent: percent(peak) })
      : null;

  return (
    <div className="space-y-4 text-xs text-muted-foreground">
      {detail && (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
          <div>
            <dt>
              {first !== null
                ? t("pace.since", { time: time(first) })
                : t("pace.daySpent")}
            </dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
              <span className="text-2xl font-semibold text-foreground">
                {total !== null ? percent(total) : "—"}
              </span>
              {budget !== null && (
                <span>{t("pace.ofBudget", { percent: percent(budget) })}</span>
              )}
            </dd>
          </div>
          {left !== null && (
            <div>
              <dt>{t(left < 0 ? "pace.overBudget" : "pace.leftToday")}</dt>
              <dd
                className={cn(
                  "mt-1 text-2xl font-semibold",
                  left < 0
                    ? "text-[color-mix(in_srgb,var(--destructive)_70%,var(--foreground))]"
                    : "text-foreground",
                )}
              >
                {percent(Math.abs(left))}
              </dd>
            </div>
          )}
          {peak > 0 && (
            <div>
              <dt>{t("pace.peakHour")}</dt>
              <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className="text-2xl font-semibold text-foreground">
                  {percent(peak)}
                </span>
                {interval(peakHour)}
              </dd>
            </div>
          )}
        </dl>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {days.map((day, i) => (
          <span key={day.start} className="flex items-center gap-1.5">
            <span
              className="size-2 rounded-xs"
              style={{ backgroundColor: colors[i] }}
            />
            {i === 0
              ? t("pace.hourly")
              : formatDate(day.start, { month: "short", day: "numeric" })}
          </span>
        ))}
        {!detail && peakText && <span>{peakText}</span>}
        {unassigned > 0 && (
          <span>{t("pace.unassigned", { percent: percent(unassigned) })}</span>
        )}
        {detail && stale && <span role="status">{t("pace.stale")}</span>}
        {detail && !stale && cycle?.samples.at(-1)?.[1] === 100 && (
          <span role="status">{t("pace.spent")}</span>
        )}
        {detail && cachedAt !== null && (
          <span>
            {t("pace.updated", {
              date: formatDate(cachedAt, {
                month: "short",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23",
              }),
            })}
          </span>
        )}
      </div>
      <div
        role="img"
        aria-label={t("pace.hourlyChart")}
        className="relative ml-12 mr-1 h-40"
        onPointerLeave={() => setHover(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((fraction) => (
          <div
            key={fraction}
            className="pointer-events-none absolute inset-x-0 border-t border-border"
            style={{ bottom: `${fraction * 100}%` }}
          >
            <span className="absolute right-full -translate-y-1/2 pr-2">
              {percent(fraction * ceiling)}
            </span>
          </div>
        ))}
        <div className="absolute inset-0 flex">
          {hours.map((_, i) => {
            const at = start + i * hour;
            return (
              <div
                key={at}
                className={cn(
                  "relative flex flex-1 items-end justify-center gap-px px-px sm:px-1",
                  hover === i && "bg-muted/60",
                )}
                onPointerEnter={() => setHover(i)}
              >
                {days.map((day, n) => {
                  const value = values[i][n];
                  return (
                    <span
                      key={day.start}
                      className="flex-1 rounded-t-xs"
                      style={
                        value == null
                          ? undefined
                          : {
                              height: `${(value / ceiling) * 100}%`,
                              minHeight: 2,
                              backgroundColor: colors[n],
                              opacity: value === 0 ? 0.4 : 1,
                            }
                      }
                    />
                  );
                })}
                <span className="absolute top-full left-0 h-1.5 border-l border-muted-foreground/50" />
              </div>
            );
          })}
        </div>
        <span
          className="pointer-events-none absolute inset-y-0 border-l border-dashed border-muted-foreground"
          style={{ left: position(now) }}
        />
        {cycle && cycle.end <= axis.end && (
          <span
            className="absolute inset-y-0 border-l border-info"
            title={t("pace.reset", { date: time(cycle.end) })}
            style={{ left: position(cycle.end) }}
          />
        )}
        {idleReading !== undefined &&
          idleReading >= start &&
          idleReading <= now && (
            <span
              className="pointer-events-none absolute bottom-0 size-2.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-info ring-2 ring-card"
              style={{ left: position(idleReading) }}
              title={t("roster.percentUsed", { percent: percent(0) })}
            />
          )}
        {total === null && days.length === 1 && idleReading === undefined && (
          <span className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="bg-card px-2">{t("pace.dayWait")}</span>
          </span>
        )}
        {hover !== null &&
          !!values[hover] &&
          (days.length > 1 ||
            (start + hover * hour <= now && total !== null)) && (
            <span
              className={cn(
                "pointer-events-none absolute w-max max-w-full rounded bg-popover px-2 py-1 text-popover-foreground shadow-sm",
                (hours[hover] ?? 0) > ceiling / 2 ? "bottom-2" : "top-2",
              )}
              style={{
                left: `${(100 * (hover + 0.5)) / hours.length}%`,
                transform: `translateX(-${(100 * (hover + 0.5)) / hours.length}%)`,
              }}
            >
              {interval(hover)}
              {values[hover].map((value, n) => (
                <span
                  key={days[n].start}
                  className="ml-2 inline-flex items-center gap-1"
                >
                  {days.length > 1 && (
                    <span
                      className="size-2 rounded-xs"
                      style={{ backgroundColor: colors[n] }}
                    />
                  )}
                  {value === null
                    ? days.length > 1
                      ? "—"
                      : t("pace.emptyHour")
                    : percent(value)}
                </span>
              ))}
            </span>
          )}
      </div>
      <div className="relative mr-1 ml-12 h-4">
        {Array.from({ length: 9 }, (_, i) => {
          const d = new Date(start);
          const at = d.setHours(d.getHours() + 3 * i);
          return (
            <span
              key={at}
              className={cn(
                "absolute whitespace-nowrap",
                i === 8 ? "-translate-x-full" : i > 0 && "-translate-x-1/2",
                i % 2 === 1 && "hidden sm:block",
              )}
              style={{ left: position(at) }}
            >
              {time(at)}
            </span>
          );
        })}
      </div>
    </div>
  );
}
