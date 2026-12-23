import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocaleFormatting } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import {
  type chartHistory,
  type estimatePace,
  progress,
} from "../lib/limitHistory";

export function LimitChart({
  charts,
  now,
  trend,
  cycle,
}: {
  charts: ReturnType<typeof chartHistory>;
  now: number;
  trend: ReturnType<typeof estimatePace>;
  cycle: { minutes: number; end: number } | null;
}) {
  const { t } = useTranslation("status");
  const { formatDate, formatNumber } = useLocaleFormatting();
  const id = useId();
  const [cursor, setCursor] = useState<number | null>(null);
  const [axis, ...previous] = charts;
  const span = axis.minutes * 60000;
  const start = axis.end - span;
  const stamp = (at: number) =>
    formatDate(at, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  // Anchor subdivisions to the local clock, including through DST changes.
  const ticks: number[] = [];
  const tick = new Date(start);
  tick.setHours(6 * (1 + Math.floor(tick.getHours() / 6)), 0, 0, 0);
  while (tick.getTime() < axis.end) {
    ticks.push(tick.getTime());
    tick.setHours(tick.getHours() + 6);
  }
  const lastMidnight = new Date(axis.end).setHours(0, 0, 0, 0);
  const measured = axis.curves.flat();
  const latest = measured.at(-1);
  const nearest =
    cursor === null
      ? null
      : measured.reduce<typeof latest>(
          (best, point) =>
            !best || Math.abs(point.x - cursor) < Math.abs(best.x - cursor)
              ? point
              : best,
          undefined,
        );
  const highlight =
    nearest && cursor !== null && Math.abs(nearest.x - cursor) * span < 3600000
      ? nearest
      : null;
  // Between distant readings show both observations, never an interpolated value.
  const curve =
    cursor !== null && !highlight
      ? axis.curves.find(
          (line) => line[0].x < cursor && cursor < line[line.length - 1].x,
        )
      : undefined;
  const next =
    curve && cursor !== null ? curve.findIndex((p) => p.x > cursor) : -1;
  const readings = highlight ? [highlight] : curve?.slice(next - 1, next + 1);
  const pct = (v: number) => `${100 * v}%`;
  const usage = (used: number) =>
    t("roster.percentUsed", { percent: `${formatNumber(used)}%` });
  const x = (time: number) => progress(axis, time);
  const y = (used: number) => 100 - used;
  const targetStart =
    cycle && Math.max(start, cycle.end - cycle.minutes * 60000);
  const targetEnd = cycle && Math.min(cycle.end, axis.end);
  const stop = trend && cycle && Math.min(trend.hit ?? cycle.end, axis.end);
  const lastTime = latest && start + latest.x * span;
  const projection =
    latest && lastTime && stop && trend && stop > lastTime
      ? {
          x: x(stop),
          used: Math.min(
            100,
            latest.used + (trend.rate * (stop - lastTime)) / 3600000,
          ),
        }
      : null;
  const forecastColor = trend?.hit ? "var(--destructive)" : "var(--success)";
  const historyColors = [
    "var(--chart-4)",
    "var(--chart-1)",
    "var(--muted-foreground)",
  ];
  return (
    <div className="space-y-4 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-info" />
            {latest && axis.awaitingUsage
              ? t("roster.usedNow", {
                  percent: `${formatNumber(latest.used)}%`,
                })
              : latest
                ? usage(latest.used)
                : t("pace.actual")}
          </span>
          {projection && (
            <span className="flex items-center gap-1.5">
              <span
                className="w-4 border-t-2 border-dashed"
                style={{ borderColor: forecastColor }}
              />
              {t("pace.forecast")}
            </span>
          )}
          {cycle && (
            <span className="flex items-center gap-1.5">
              <span className="w-4 border-t border-dashed border-current" />
              {t("pace.even", {
                percent: formatNumber(progress(cycle, now), {
                  style: "percent",
                }),
              })}
            </span>
          )}
        </div>

        {previous.length > 0 && (
          <div className="flex basis-full flex-wrap gap-x-3 gap-y-1">
            {previous.map((p, i) => (
              <span key={p.end} className="flex items-center gap-1.5">
                <span
                  className="w-4 border-t-2"
                  style={{ borderColor: historyColors[i] }}
                />
                {stamp(p.end - p.minutes * 60000)}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="relative mr-1 ml-10 h-40">
        {ticks.map((time) => {
          const h = new Date(time).getHours();
          return (
            <span
              key={time}
              className={cn(
                "absolute bottom-0 border-l",
                h === 0
                  ? "h-full border-border"
                  : h === 12
                    ? "h-3 border-muted-foreground/70"
                    : "h-1.5 border-muted-foreground/50",
              )}
              style={{ left: pct(x(time)) }}
            />
          );
        })}
        {[0, 25, 50, 75, 100].map((value) => (
          <div
            key={value}
            className="pointer-events-none absolute inset-x-0 border-t border-border"
            style={{ top: `${y(value)}%` }}
          >
            <span className="absolute right-full -translate-y-1/2 pr-2">
              {value}%
            </span>
          </div>
        ))}
        <svg
          role="img"
          aria-label={t("pace.chart")}
          viewBox="0 0 600 100"
          preserveAspectRatio="none"
          className="absolute h-full w-full overflow-visible"
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setCursor(
              Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
            );
          }}
          onPointerLeave={() => setCursor(null)}
        >
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="var(--info)" stopOpacity=".18" />
              <stop offset="1" stopColor="var(--info)" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {cycle && targetStart !== null && targetEnd !== null && (
            <line
              x1={600 * x(targetStart)}
              x2={600 * x(targetEnd)}
              y1={y(100 * progress(cycle, targetStart))}
              y2={y(100 * progress(cycle, targetEnd))}
              vectorEffect="non-scaling-stroke"
              stroke="currentColor"
              strokeDasharray="3 4"
            />
          )}
          {charts.map((chart, i) =>
            chart.curves.map((segment) => {
              const first = segment[0],
                last = segment[segment.length - 1];
              const points = segment
                .map((p) => `${600 * p.x},${y(p.used)}`)
                .join(" ");
              const color = i === 0 ? "var(--info)" : historyColors[i - 1];
              return (
                <g key={`${chart.end}-${first.x}`} opacity={i ? 0.65 : 1}>
                  {!i && (
                    <polygon
                      points={`${600 * first.x},100 ${points} ${600 * last.x},100`}
                      fill={`url(#${id})`}
                    />
                  )}
                  {segment.length === 1 ? (
                    <circle
                      cx={first.x * 600}
                      cy={y(first.used)}
                      r="1.6"
                      fill={color}
                    />
                  ) : (
                    <polyline
                      points={points}
                      fill="none"
                      vectorEffect="non-scaling-stroke"
                      stroke={color}
                      strokeWidth={i ? 1.5 : 2.5}
                      strokeLinejoin="round"
                    />
                  )}
                </g>
              );
            }),
          )}
          {latest && projection && (
            <line
              x1={600 * latest.x}
              y1={y(latest.used)}
              x2={600 * projection.x}
              y2={y(projection.used)}
              stroke={forecastColor}
              strokeWidth="2"
              strokeDasharray="6 4"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
        {projection && (
          <span
            className="pointer-events-none absolute size-2 -translate-1/2 rounded-full"
            style={{
              left: pct(projection.x),
              top: `${y(projection.used)}%`,
              backgroundColor: forecastColor,
            }}
          />
        )}
        {latest && (
          <span
            className="pointer-events-none absolute size-2.5 -translate-1/2 rounded-full bg-info ring-2 ring-card"
            style={{ left: pct(latest.x), top: `${y(latest.used)}%` }}
          />
        )}
        {cursor !== null && (
          <div className="pointer-events-none absolute inset-0">
            <span
              className="absolute inset-y-0 border-l border-muted-foreground"
              style={{ left: pct(highlight?.x ?? cursor) }}
            />
            <span
              className={cn(
                "absolute w-max max-w-full rounded bg-popover px-2 py-1 text-popover-foreground shadow-sm",
                readings && readings[0].used > 50 ? "bottom-1" : "top-1",
              )}
              style={{
                left: pct(highlight?.x ?? cursor),
                transform: `translateX(-${pct(highlight?.x ?? cursor)})`,
              }}
            >
              {readings
                ? readings.map((point) => (
                    <span key={point.x} className="block">
                      {stamp(start + point.x * span)} · {usage(point.used)}
                    </span>
                  ))
                : stamp(start + cursor * span)}
            </span>
          </div>
        )}
        {!latest && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <span className="bg-card px-2">{t("pace.empty")}</span>
          </div>
        )}
      </div>
      <div className="relative mr-1 ml-10 h-4">
        {[start, ...ticks, axis.end].map((time) => {
          const hour = new Date(time).getHours();
          const edge = time === start || time === axis.end;
          const pos = x(time);
          if (
            !edge &&
            ((hour !== 0 && hour !== 12) ||
              pos < 0.06 ||
              time >= lastMidnight ||
              (hour === 12 && pos > 0.86))
          )
            return null;
          return (
            <span
              key={time}
              className={cn(
                "absolute whitespace-nowrap",
                time === axis.end ? "-translate-x-full" : "-translate-x-1/2",
                !edge &&
                  (hour === 12
                    ? "hidden min-[890px]:block text-muted-foreground/75"
                    : pos < 0.095 || pos > 0.8
                      ? "hidden min-[890px]:block"
                      : "hidden sm:block"),
              )}
              style={{ left: pct(pos) }}
              title={
                time === axis.end && cycle?.end === time
                  ? t("pace.reset", { date: stamp(time) })
                  : stamp(time)
              }
            >
              {time === axis.end
                ? axis.awaitingUsage
                  ? t("pace.now")
                  : stamp(time)
                : formatDate(
                    time,
                    !edge && hour === 12
                      ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }
                      : { month: "short", day: "numeric" },
                  )}
            </span>
          );
        })}
      </div>
    </div>
  );
}
