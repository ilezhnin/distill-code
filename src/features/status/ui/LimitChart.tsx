import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocaleFormatting } from "@/shared/i18n";
import { Button } from "@/shared/ui/button";
import { forecast, progress, type Period } from "../lib/limitHistory";
import { formatDuration } from "../lib/rateLimitWindows";
import { formatUsedPercent } from "../lib/rateLimitFormatters";

const colors = [
  "var(--chart-2)",
  "var(--chart-4)",
  "var(--chart-1)",
  "var(--chart-5)",
];
const x = (fraction: number) => 40 + 548 * fraction;
const y = (used: number) => 166 - 1.36 * used;

export function LimitChart({
  current,
  previous,
  now,
  stale,
}: {
  current: Period;
  previous: Period[];
  now: number;
  stale: boolean;
}) {
  const { t } = useTranslation("status");
  const { formatDate, formatNumber } = useLocaleFormatting();
  const id = useId();
  const [depth, setDepth] = useState(1);
  const [cursor, setCursor] = useState<number | null>(null);
  const series = [current, ...previous.slice(0, depth)];
  const last = current.samples.at(-1);
  const trend = stale ? null : forecast(current, now);
  const span = current.minutes * 60000;
  const start = current.end - span;
  const stamp = (at: number) =>
    formatDate(at, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  const tick = (at: number) =>
    formatDate(
      at,
      current.minutes < 1440
        ? { hour: "numeric", minute: "2-digit" }
        : { month: "short", day: "numeric" },
    );
  const marker = x(progress(current, now));
  const hit = trend?.hit;
  const projected = hit ? x(progress(current, hit)) : x(1);
  const risk = !!hit || (last?.[1] ?? 0) >= 100;
  const probe = cursor === null ? null : Math.min(1, Math.max(0, cursor));
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <strong className="text-2xl tabular-nums">
            {last ? formatUsedPercent(last[1]) : "—"}
          </strong>
          <span className="text-xs text-muted-foreground">
            {t("pace.reset", { date: stamp(current.end) })}
          </span>
        </div>
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          {t("pace.compare")}
          {[0, 1, 2, 3].map((n) => (
            <Button
              type="button"
              size="xs"
              variant={
                n === Math.min(depth, previous.length) ? "subtle" : "ghost"
              }
              key={n}
              aria-pressed={n === Math.min(depth, previous.length)}
              disabled={n > previous.length}
              onClick={() => setDepth(n)}
            >
              {n}
            </Button>
          ))}
        </div>
      </div>
      <div className="relative">
        <svg
          viewBox="0 0 600 194"
          className="w-full text-[11px] text-muted-foreground tabular-nums"
          role="img"
          aria-label={t("pace.chart")}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setCursor(
              (((e.clientX - rect.left) * 600) / rect.width - 40) / 548,
            );
          }}
          onPointerLeave={() => setCursor(null)}
        >
          <defs>
            <pattern id={id} width="6" height="6" patternUnits="userSpaceOnUse">
              <path d="M0 6L6 0" stroke="var(--destructive)" opacity=".35" />
            </pattern>
            <linearGradient id={`${id}fill`} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor={colors[0]} stopOpacity=".26" />
              <stop offset="1" stopColor={colors[0]} stopOpacity=".02" />
            </linearGradient>
          </defs>
          {hit && (
            <rect
              x={projected}
              y={y(100)}
              width={x(1) - projected}
              height="136"
              fill={`url(#${id})`}
            />
          )}
          {[0, 25, 50, 75, 100].map((n) => (
            <g key={n}>
              <text x="34" y={y(n) + 4} textAnchor="end" fill="currentColor">
                {n}%
              </text>
              <line
                x1={x(0)}
                x2={x(1)}
                y1={y(n)}
                y2={y(n)}
                stroke={n === 100 ? "var(--destructive)" : "var(--border)"}
                strokeDasharray={n === 100 ? "4 4" : undefined}
              />
              <text
                x={x(n / 100)}
                y="185"
                fill="currentColor"
                textAnchor={n === 0 ? "start" : n === 100 ? "end" : "middle"}
              >
                {tick(start + (n * span) / 100)}
              </text>
            </g>
          ))}
          {series.map((p, i) => {
            const points = p.samples.map(([at, used]) => [
              x(progress(p, at)),
              y(used),
            ]);
            if (!points.length) return null;
            const line = points.map(([a, b]) => `${a},${b}`).join(" ");
            const tail = points[points.length - 1];
            return (
              <g key={p.end} opacity={i ? 0.78 : 1}>
                {!i && (
                  <polygon
                    points={`${points[0][0]},166 ${line} ${tail[0]},166`}
                    fill={`url(#${id}fill)`}
                  />
                )}
                <polyline
                  points={line}
                  fill="none"
                  stroke={colors[i]}
                  strokeWidth={i ? 1.6 : 2.5}
                  strokeLinejoin="round"
                />
                <circle
                  cx={tail[0]}
                  cy={tail[1]}
                  r={i ? 2 : 4}
                  fill={colors[i]}
                />
              </g>
            );
          })}
          {last && trend && (
            <line
              x1={x(progress(current, last[0]))}
              y1={y(last[1])}
              x2={projected}
              y2={y(trend.atReset)}
              stroke={risk ? "var(--destructive)" : colors[0]}
              strokeWidth="2"
              strokeDasharray="5 4"
            />
          )}
          <line
            x1={marker}
            x2={marker}
            y1="18"
            y2="166"
            stroke="currentColor"
            opacity=".7"
          />
          <text
            x={Math.max(62, Math.min(565, marker))}
            y="12"
            textAnchor="middle"
            fill="currentColor"
          >
            {t("pace.now")}
          </text>
          {probe !== null && (
            <line
              x1={x(probe)}
              x2={x(probe)}
              y1="30"
              y2="166"
              stroke="currentColor"
              strokeDasharray="2 3"
            />
          )}
        </svg>
        {probe !== null && (
          <div
            className="pointer-events-none absolute top-6 rounded-md border bg-popover p-2 text-xs text-popover-foreground shadow-md empty:hidden"
            style={probe > 0.5 ? { right: "52%" } : { left: "52%" }}
          >
            {series.map((p, i) => {
              const nearest = p.samples.reduce<[number, number] | null>(
                (best, s) =>
                  !best ||
                  Math.abs(progress(p, s[0]) - probe) <
                    Math.abs(progress(p, best[0]) - probe)
                    ? s
                    : best,
                null,
              );
              if (!nearest || Math.abs(progress(p, nearest[0]) - probe) > 0.05)
                return null;
              return (
                <div key={p.end} className="flex items-center gap-2">
                  <span
                    style={{ background: colors[i] }}
                    className="size-2 rounded-full"
                  />
                  {stamp(nearest[0])}
                  <b>{formatUsedPercent(nearest[1])}</b>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {series.map((p, i) => (
          <span key={p.end} className="flex items-center gap-1.5">
            <span className="h-0.5 w-4" style={{ background: colors[i] }} />
            {i ? stamp(p.end - p.minutes * 60000) : t("pace.current")}
          </span>
        ))}
        {trend && (
          <span className="flex items-center gap-1.5">
            <span
              className="w-4 border-t-2 border-dashed"
              style={{ borderColor: risk ? "var(--destructive)" : colors[0] }}
            />
            {t("pace.forecast")}
          </span>
        )}
      </div>
      <div
        className="flex flex-wrap items-center justify-between gap-1 rounded-md bg-muted/60 px-3 py-2 text-xs"
        role="status"
      >
        <strong className={risk ? "text-destructive" : "text-foreground"}>
          {stale
            ? t("pace.stale")
            : risk
              ? hit
                ? t("pace.exhaust", { date: stamp(hit) })
                : t("pace.spent")
              : trend
                ? t("pace.projected", {
                    percent: formatUsedPercent(trend.atReset),
                  })
                : t("pace.wait")}
        </strong>
        {trend && (
          <span className="text-muted-foreground">
            {t("pace.rate", {
              rate: formatNumber(trend.rate, { maximumFractionDigits: 2 }),
              duration: formatDuration(trend.elapsed),
            })}
          </span>
        )}
      </div>
      {!previous.length && (
        <p className="text-xs text-muted-foreground">{t("pace.first")}</p>
      )}
    </div>
  );
}
