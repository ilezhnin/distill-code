import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocaleFormatting } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import { formatUsageTokens } from "@/features/stats/lib/usageFormatters";
import {
  aboveBudget,
  type chartHistory,
  progress,
  type estimatePace,
} from "../lib/limitHistory";
import type { RateLimitWindow } from "../lib/rateLimitTypes";
import { formatDuration } from "../lib/rateLimitWindows";

const colors = ["#389cff", "#a637ff", "#00b991", "#ec2494", "#2bbd63"];

type Row = {
  id: string;
  title: string;
  started: number;
  total: number | null;
  output?: number;
  cache?: number;
};

export function LimitChart({
  limit,
  charts,
  weekly,
  now,
  trend,
  currentTurn,
  stale,
  rows,
}: {
  limit: RateLimitWindow | null;
  charts: ReturnType<typeof chartHistory>;
  weekly: boolean;
  now: number;
  trend: ReturnType<typeof estimatePace>;
  currentTurn: boolean;
  stale: boolean;
  rows: Row[];
}) {
  const { t } = useTranslation("status");
  const { formatDate, formatNumber } = useLocaleFormatting();
  const id = useId();
  const [hover, setHover] = useState<string | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const focus = rows.findIndex((r) => r.id === hover);
  const accent = focus < 0 ? "#00b997" : colors[focus % colors.length];
  const current = limit && charts[0];
  const previous = charts.slice(1);
  const span = (current?.minutes ?? 0) * 60000;
  const start = (current?.end ?? now) - span;
  const divisions = weekly ? 7 : 8;
  const ticks = Array.from({ length: divisions + 1 }, (_, i) => {
    if (weekly || !current) return i / divisions;
    const tick = new Date(start);
    return progress(current, tick.setHours(tick.getHours() + 3 * i));
  });
  const nowX = current ? progress(current, now) : 1;
  const time = (at: number) =>
    formatDate(at, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const tick = (x: number) =>
    weekly
      ? formatDate(start + x * span, { month: "short", day: "numeric" })
      : time(start + x * span);
  const stamp = (at: number) =>
    weekly ? `${tick((at - start) / span)} ${time(at)}` : time(at);
  const fmt = (rate: number) =>
    formatNumber(rate, { maximumFractionDigits: rate < 1 ? 2 : 1 });
  const curves = charts.map((p) => p.curves);
  const measured = curves[0].flat();
  const peak = measured.reduce<(typeof measured)[number] | undefined>(
    // For a single measured interval the peak is known at its end.
    (best, s) => (!best || s.rate >= best.rate ? s : best),
    undefined,
  );
  const target = limit ? 6000 / limit.windowMinutes : 1;
  let maximum = Math.max(target, trend?.rate ?? 0);
  for (const series of curves) {
    for (const segment of series) {
      for (const point of segment) maximum = Math.max(maximum, point.rate);
    }
  }
  const ceiling = 1.3 * maximum;
  const y = (rate: number) => 156 * (1 - rate / ceiling);
  const bands = aboveBudget(curves[0], target);
  const hit = !!trend?.hit && !!current && trend.hit <= current.end;
  const stop =
    current && limit?.resetsAt
      ? progress(current, trend?.hit ?? limit.resetsAt)
      : 1;
  const waiting =
    !limit?.resetsAt || limit.resetsAt <= now
      ? t("pace.unavailable")
      : stale
        ? t("pace.stale")
        : limit.usedPercent >= 100
          ? t("pace.spent")
          : t("pace.wait");
  const emptyPlot = !peak && previous.length === 0;
  const highlight =
    cursor === null
      ? peak
      : measured.reduce<typeof peak>(
          (best, s) =>
            !best || Math.abs(s.x - cursor) < Math.abs(best.x - cursor)
              ? s
              : best,
          undefined,
        );
  const detail = cursor !== null;
  const show = highlight && (!detail || Math.abs(highlight.x - cursor) < 0.05);
  const pct = (v: number) => `${100 * v}%`;
  const rowStart = (r: Row) =>
    current && Number.isFinite(r.started)
      ? Math.min(nowX, progress(current, r.started))
      : nowX;
  const pos = (v: number) => ({ left: pct(v) });
  const tip = focus >= 0 ? rows[focus] : null;
  const striped =
    "repeating-linear-gradient(135deg,transparent 0 4px,rgba(239,68,68,.30) 4px 5px)";
  return (
    <div className="text-[14px] text-muted-foreground tabular-nums [--labels:clamp(128px,25%,212px)]">
      {current && (
        <div className="relative mt-8 ml-[var(--labels)] h-[188px]">
          {(y(target * 0.8) - y(target) > 17 ? [1, 0.8] : [1]).map((k) => (
            <div
              key={k}
              className={`absolute inset-x-0 border-t border-dashed ${k === 1 ? "border-destructive/60 text-destructive" : "border-muted-foreground/35 text-muted-foreground"}`}
              style={{ top: y(k * target) }}
            >
              <span className="absolute right-full -translate-y-1/2 pr-3 whitespace-nowrap">
                {fmt(k * target)}
              </span>
            </div>
          ))}
          <div className="absolute -top-6 -left-14 text-xs text-muted-foreground">
            {t("pace.unit")}
          </div>
          <svg
            role="img"
            aria-label={t("pace.chart")}
            viewBox="0 0 600 156"
            preserveAspectRatio="none"
            className="absolute h-[156px] w-full overflow-visible"
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setCursor((e.clientX - rect.left) / rect.width);
            }}
            onPointerLeave={() => setCursor(null)}
          >
            <defs>
              <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <stop stopColor={accent} stopOpacity=".14" />
                <stop offset="1" stopColor={accent} stopOpacity="0" />
              </linearGradient>
              <clipPath id={`${id}-over`}>
                <rect width="600" height={y(target)} />
              </clipPath>
              <pattern
                id={`${id}-stripe`}
                width="7"
                height="7"
                patternUnits="userSpaceOnUse"
              >
                <path d="M0 7L7 0" stroke="#ef4444" opacity=".45" />
              </pattern>
            </defs>
            {curves.map((series, i) =>
              series.map((segment) => {
                const first = segment[0],
                  last = segment[segment.length - 1];
                const line = segment
                  .map((s) => `${600 * s.x},${y(s.rate)}`)
                  .join(" ");
                const fill = `${600 * first.x},156 ${line} ${600 * last.x},156`;
                return (
                  <g
                    key={`${i === 0 ? current.end : previous[i - 1].end}-${first.x}`}
                  >
                    {i === 0 && <polygon points={fill} fill={`url(#${id})`} />}
                    <polyline
                      points={line}
                      fill="none"
                      stroke={
                        i === 0
                          ? accent
                          : ["", "currentColor", colors[1], colors[0]][i]
                      }
                      opacity={i === 0 ? 1 : 0.48}
                      strokeDasharray={i === 0 ? undefined : "5 4"}
                      strokeWidth="1.6"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {i === 0 && (
                      <g clipPath={`url(#${id}-over)`}>
                        <polygon points={fill} fill={`url(#${id}-stripe)`} />
                        <polyline
                          points={line}
                          fill="none"
                          stroke="#ef4444"
                          strokeWidth="2"
                        />
                      </g>
                    )}
                  </g>
                );
              }),
            )}
            {trend && (
              <line
                x1={600 * nowX}
                x2={600 * stop}
                y1={y(trend.rate)}
                y2={y(trend.rate)}
                stroke={hit ? "#ef4444" : accent}
                strokeWidth="1.6"
                strokeDasharray="3 4"
              />
            )}
          </svg>
          {bands.map((b) => (
            <span
              key={b.start}
              className="absolute pointer-events-none top-0 h-[156px] opacity-60"
              style={{
                ...pos(b.start),
                width: pct(b.end - b.start),
                backgroundImage: striped,
              }}
            />
          ))}
          {hit && (
            <div
              className="pointer-events-none absolute top-0 h-[156px] border-l border-dashed border-destructive"
              style={{
                ...pos(stop),
                width: pct(1 - stop),
              }}
            />
          )}
          <div
            className="pointer-events-none absolute top-0 h-[156px] border-l border-current"
            style={pos(nowX)}
          />
          <span
            className="absolute -top-7 whitespace-nowrap"
            style={{ left: `clamp(0px,${pct(nowX)} - 36px,100% - 78px)` }}
          >
            {t("pace.now")} {time(now)}
          </span>
          {show && highlight && (
            <>
              <span
                className="pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 bg-card"
                style={{
                  ...pos(highlight.x),
                  top: y(highlight.rate),
                  borderColor: highlight.rate > target ? "#ef4444" : accent,
                }}
              />
              <span
                className={`pointer-events-none absolute z-10 -translate-y-full whitespace-nowrap rounded-md px-2 py-0.5 font-medium ${highlight.rate > target ? "bg-card text-destructive ring-1 ring-destructive/25" : "bg-muted text-foreground"}`}
                style={{
                  left: `clamp(-24px,${pct(highlight.x)} - 68px,100% - 156px)`,
                  top: y(highlight.rate) - 9,
                }}
              >
                {!detail && t("pace.peak")} {fmt(highlight.rate)} ·{" "}
                {stamp(start + span * highlight.x)}
              </span>
            </>
          )}
          {emptyPlot && (
            <span className="pointer-events-none absolute inset-x-0 top-1/2 text-center">
              <span className="rounded bg-card px-2 py-1">
                {trend ? t("pace.first") : waiting}
              </span>
            </span>
          )}
          {ticks.map((x, i) => (
            <span
              key={x}
              className={cn(
                "absolute bottom-1 whitespace-nowrap text-[13px]",
                i === divisions && "-translate-x-full",
                i > 0 && i < divisions && "-translate-x-1/2",
                i < divisions &&
                  (i % 2 === 1 || i === divisions - 1) &&
                  "hidden md:block",
              )}
              style={pos(x)}
            >
              {tick(x)}
            </span>
          ))}
        </div>
      )}
      <div className="relative">
        {rows.map((row, i) => {
          const color = colors[i % colors.length];
          const from = rowStart(row);
          const outside =
            nowX < 0.82 &&
            (nowX - from < 0.14 || bands.some((b) => b.end > nowX - 0.11));
          const tokens =
            row.total === null ? "—" : formatUsageTokens(row.total);
          return (
            <div
              key={row.id}
              onPointerEnter={() => setHover(row.id)}
              onPointerLeave={() => setHover(null)}
              title={
                row.total === null
                  ? `${row.title} · ${t("pace.pending")}`
                  : t(currentTurn ? "pace.turnInfo" : "pace.sessionInfo", {
                      name: row.title,
                      total: tokens,
                      cache: formatUsageTokens(row.cache ?? 0),
                      output:
                        row.output == null
                          ? "—"
                          : formatUsageTokens(row.output),
                    })
              }
              className="flex h-10 items-center"
              style={{
                backgroundColor: focus === i ? `${color}0c` : undefined,
              }}
            >
              <div className="flex w-[var(--labels)] shrink-0 items-center gap-2.5 pr-3">
                <svg
                  aria-hidden="true"
                  width="16"
                  height="14"
                  className="shrink-0"
                  fill={color}
                >
                  {[0, 1, 2, 3, 4, 5].map((n) => (
                    <rect
                      key={n}
                      x={(n % 3) * 5.5}
                      y={Math.floor(n / 3) * 5 + 2}
                      width="4"
                      height="3.5"
                      rx=".7"
                      opacity={(n + i) % 4 === 0 ? 0.2 : 1}
                    />
                  ))}
                </svg>
                <span className="min-w-0 flex-1 truncate text-[16px] text-foreground">
                  {row.title || t("roster.session")}
                </span>
                <span
                  className="hidden sm:inline"
                  style={{ color: focus === i ? color : undefined }}
                >
                  {Number.isFinite(row.started) ? time(row.started) : "—"}
                </span>
              </div>
              <div className="relative flex h-full flex-1 items-center">
                {current &&
                  ticks
                    .slice(1, -1)
                    .map((x) => (
                      <span
                        key={x}
                        className="absolute inset-y-0 border-l border-muted-foreground/15"
                        style={pos(x)}
                      />
                    ))}
                {current && (
                  <span
                    className="absolute inset-y-0 z-10 border-l border-current"
                    style={pos(nowX)}
                  />
                )}
                {current && (
                  <div
                    className="absolute h-5 min-w-px rounded-md border overflow-hidden"
                    style={{
                      ...pos(from),
                      width: pct(nowX - from),
                      backgroundColor: `${color}17`,
                      borderColor: `${color}50`,
                    }}
                  >
                    {bands
                      .filter(
                        (b) => b.end > from && b.start < nowX && nowX > from,
                      )
                      .map((b) => (
                        <span
                          key={b.start}
                          className="absolute inset-y-0"
                          style={{
                            ...pos((b.start - from) / (nowX - from)),
                            width: pct((b.end - b.start) / (nowX - from)),
                            backgroundImage: striped,
                          }}
                        />
                      ))}
                  </div>
                )}
                <span
                  className="absolute whitespace-nowrap px-1.5 text-xs font-medium text-foreground"
                  style={{
                    left: pct(nowX),
                    transform: outside ? "none" : "translateX(-100%)",
                    color: `color-mix(in srgb, ${color} 70%, var(--foreground))`,
                  }}
                >
                  {tokens}
                </span>
              </div>
            </div>
          );
        })}
        {!rows.length && <p className="py-4">{t("pace.idle")}</p>}
      </div>
      {!!rows.length && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t(currentTurn ? "pace.turnTokens" : "pace.tokens")}
        </p>
      )}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>
          {tip
            ? tip.total === null
              ? t("pace.pending")
              : t("pace.rowDetail", {
                  cache: formatUsageTokens(tip.cache ?? 0),
                  total: formatUsageTokens(tip.total),
                  output:
                    tip.output === undefined
                      ? "—"
                      : formatUsageTokens(tip.output),
                })
            : trend
              ? t(trend.basis === "cycle" ? "pace.cycleRate" : "pace.rate", {
                  rate: fmt(trend.rate),
                  duration: formatDuration(trend.elapsed),
                  budget: fmt(target),
                })
              : waiting}
        </span>
        {previous.map((p, i) => (
          <span key={p.end} className="flex items-center gap-1 text-xs">
            <span
              className="w-4 border-t border-dashed"
              style={{ borderColor: ["currentColor", colors[1], colors[0]][i] }}
            />
            {formatDate(p.end - p.minutes * 60000, {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            })}
          </span>
        ))}
      </div>
    </div>
  );
}
