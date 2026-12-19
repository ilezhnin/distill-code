import { CheckCircle2, ChevronDown, CircleAlert, Clock3 } from "lucide-react";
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
  end,
  stale,
  trend,
}: {
  used: number;
  at: number;
  end: number | null;
  stale: boolean;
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
    : !end
      ? t("pace.unavailable")
      : spent
        ? t("pace.spent")
        : !trend
          ? t("pace.wait")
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
    <section className="space-y-3 rounded-lg border border-border bg-muted/30 p-3 sm:p-4">
      <div
        role="status"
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
        {status}
      </div>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3 text-xs text-muted-foreground">
        <div>
          <dt>{t("pace.remaining")}</dt>
          <dd className="my-1 text-xl sm:text-2xl font-semibold text-foreground">
            {percent(remaining)}
          </dd>
          <dd>{t("roster.percentUsed", { percent: percent(used) })}</dd>
        </div>
        {trend && (
          <div>
            <dt>{t("pace.rate")}</dt>
            <dd className="my-1">
              <span className="text-xl sm:text-2xl font-semibold text-foreground">
                {percent(trend.rate * unit)}
              </span>{" "}
              <span className="ml-1 inline-block">{per}</span>
            </dd>
            <dd>
              {trend.basis === "cycle"
                ? t("pace.average")
                : t("pace.recent", { duration: formatDuration(trend.elapsed) })}
            </dd>
          </div>
        )}
        {budget !== null && !spent && (
          <div>
            <dt>{t("pace.budget")}</dt>
            <dd className="my-1">
              <span className="text-xl sm:text-2xl font-semibold text-foreground">
                {percent(target || budget * unit)}
              </span>{" "}
              <span className="ml-1 inline-block">{per}</span>
            </dd>
            <dd>
              {reduction
                ? t("pace.reduce", { percent: percent(reduction) })
                : t("pace.untilReset")}
            </dd>
          </div>
        )}
      </dl>
      {budget !== null && !spent && (
        <>
          <DisclosureButton
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            rightIcon={<ChevronDown className={cn(open && "rotate-180")} />}
          >
            {t("pace.try")}
          </DisclosureButton>
          {open && (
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
              <span
                aria-live="polite"
                className={cn(
                  !valid || scenario?.hit
                    ? "text-destructive"
                    : "text-foreground",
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
        </>
      )}
    </section>
  );
}
