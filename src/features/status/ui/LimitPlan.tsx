import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock3,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocaleFormatting } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import { DisclosureButton } from "@/shared/ui/disclosure-button";
import { Input } from "@/shared/ui/input";
import { type estimatePace, projectUsage } from "../lib/limitHistory";
import { formatDuration } from "../lib/rateLimitWindows";

export function LimitPlan({
  used,
  at,
  now,
  end,
  stale,
  cachedAt,
  awaitingUsage,
  trend,
}: {
  used: number;
  at: number;
  now: number;
  end: number | null;
  stale: boolean;
  /** When the reading was taken, while newer ones are missing. */
  cachedAt: number | null;
  awaitingUsage: boolean;
  trend: ReturnType<typeof estimatePace>;
}) {
  const { t } = useTranslation("status");
  const { formatNumber, formatDate } = useLocaleFormatting();
  const [open, setOpen] = useState(false);
  const [scenarioInput, setScenarioInput] = useState({ value: "", unit: 1 });
  const remaining = 100 - used;
  const spent = remaining <= 0;
  // Use the same baseline as the forecast. Clock ticks between provider
  // readings must not silently increase the budget.
  const hours = end && !stale ? (end - at) / 3600000 : 0;
  const unit = hours >= 24 ? 24 : 1;
  const per = t(unit === 24 ? "pace.perDay" : "pace.perHour");
  const budget = hours > 0 ? remaining / hours : null;
  const target =
    budget === null ? 0 : Math.floor(budget * unit * 100 + 1e-9) / 100;
  const percent = (value: number) =>
    value > 0 && value < 0.01
      ? `<${formatNumber(0.01)}%`
      : `${formatNumber(value, { maximumFractionDigits: 2 })}%`;
  const date = (time: number) =>
    formatDate(time, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  const verdict = ({ hit, atReset }: ReturnType<typeof projectUsage>) =>
    hit && end
      ? t("pace.exhaust", {
          date: date(hit),
          duration: formatDuration(end - hit),
        })
      : t("pace.projected", { percent: percent(100 - atReset) });
  const status = stale
    ? t("pace.stale")
    : awaitingUsage
      ? t("pace.firstUse")
      : !end
        ? t("pace.unavailable")
        : spent
          ? t("pace.spent")
          : !trend
            ? t(cachedAt === null ? "pace.wait" : "pace.stale")
            : trend.rate === 0
              ? t("pace.flat", { duration: formatDuration(trend.elapsed) })
              : verdict(trend);
  const risk = !stale && end && (spent || trend?.hit);
  const Icon = risk ? CircleAlert : trend?.rate ? CheckCircle2 : Clock3;
  const reduction =
    trend?.hit && budget !== null
      ? Math.ceil(100 * (1 - budget / trend.rate) - 1e-9)
      : null;
  const input = scenarioInput.unit === unit ? scenarioInput.value : "";
  const rate = Number(input.replace(",", "."));
  const valid = /^\d*([.,]\d+)?$/.test(input) && Number.isFinite(rate);
  const scenario =
    end && valid && input ? projectUsage(used, at, end, rate / unit) : null;
  return (
    <section className="space-y-3 border-b border-border pb-3">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-3 text-xs text-muted-foreground">
        <div>
          <dt>{t("pace.remaining")}</dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-2">
            <span className="text-2xl font-semibold text-foreground">
              {percent(remaining)}
            </span>
            {end && !stale && (
              <span>
                {t("pace.forDuration", { duration: formatDuration(end - now) })}
              </span>
            )}
          </dd>
        </div>
        {trend && (
          <div
            title={
              trend.basis === "recent"
                ? t("pace.recent", { duration: formatDuration(trend.elapsed) })
                : undefined
            }
          >
            <dt>
              {trend.basis === "cycle" ? t("pace.average") : t("pace.rate")}
            </dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-1">
              <span className="text-2xl font-semibold text-foreground">
                {percent(trend.rate * unit)}
              </span>
              <span>{per}</span>
            </dd>
          </div>
        )}
        {budget !== null && !spent && (
          <div>
            <dt className="flex flex-wrap items-center gap-x-2">
              {t("pace.budget")}
              {!!reduction && (
                <span
                  className="text-foreground"
                  title={t("pace.reduce", { percent: percent(reduction) })}
                >
                  ↓ {percent(reduction)}
                </span>
              )}
            </dt>
            <dd className="mt-1 flex flex-wrap items-baseline gap-x-1">
              <span className="text-2xl font-semibold text-foreground">
                {percent(target || budget * unit)}
              </span>
              <span>{per}</span>
            </dd>
          </div>
        )}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div
          role="status"
          title={at ? t("pace.updated", { date: date(at) }) : undefined}
          className={cn(
            "flex items-center gap-2 text-sm font-medium",
            risk
              ? "text-[color-mix(in_srgb,var(--destructive)_70%,var(--foreground))]"
              : trend?.rate
                ? "text-[color-mix(in_srgb,var(--success)_75%,var(--foreground))]"
                : "text-muted-foreground",
          )}
        >
          <Icon aria-hidden="true" className="size-4 shrink-0" />
          <span className="flex flex-wrap items-baseline gap-x-2">
            {status}
            {cachedAt !== null && (
              <span className="text-xs font-normal text-muted-foreground">
                {t("pace.updated", { date: date(cachedAt) })}
              </span>
            )}
          </span>
        </div>

        {budget !== null && !spent && (
          <DisclosureButton
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            rightIcon={<ChevronDown className={cn(open && "rotate-180")} />}
          >
            {t("pace.try")}
          </DisclosureButton>
        )}
      </div>
      {budget !== null && !spent && open && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <div className="flex items-center gap-2">
            <Input
              inputMode="decimal"
              className="h-8 w-24"
              value={input}
              aria-label={t("pace.scenario", { per })}
              aria-invalid={!valid}
              placeholder={formatNumber(target, {
                maximumFractionDigits: 2,
              })}
              onChange={(event) =>
                setScenarioInput({ value: event.target.value, unit })
              }
            />
            % {per}
          </div>
          {scenario && (
            <ArrowRight
              aria-hidden="true"
              className="size-4 text-muted-foreground"
            />
          )}
          <span
            aria-live="polite"
            className={cn(
              !valid || scenario?.hit ? "text-destructive" : "text-foreground",
            )}
          >
            {!valid
              ? t("pace.invalid")
              : scenario
                ? verdict(scenario)
                : t("pace.simulation")}
          </span>
        </div>
      )}
    </section>
  );
}
