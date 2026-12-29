import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  IconBell,
  IconBolt,
  IconBraces,
  IconBug,
  IconCode,
  IconCoin,
  IconEyeCheck,
  IconFilter,
  IconLayout,
  IconLayoutGrid,
  IconMessage,
  IconNotebook,
  IconPalette,
  IconPencil,
  IconRoute,
  IconShieldCheck,
  IconSitemap,
  IconSparkles,
  IconTestPipe,
  IconTool,
  IconTrophy,
} from "@tabler/icons-react";
import { useLocaleFormatting } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Badge } from "@/shared/ui/badge";
import { Checkbox } from "@/shared/ui/checkbox";
import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Label } from "@/shared/ui/label";
import { Spinner } from "@/shared/ui/spinner";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/shared/ui/hover-card";
import { getProviderIcon } from "@/shared/ui/icons/ProviderIcons";
import { Tabs, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { TOOLTIP_DELAY } from "@/shared/ui/tooltip-delay";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/shared/ui/select";
import { explicitEffort } from "../lib/benchmarkEffort";
import {
  attentionLabel,
  shortId,
  stateLabel,
  stateTone,
} from "../lib/benchmarkLabels";
import { runWindowCloses } from "../lib/benchmarkPlan";
import type { BoardRow, Configuration, RunSummary } from "../types";
import { cellProgress } from "../lib/benchmarkActivity";
import { boardShares, type Board } from "../lib/benchmarkBoards";

export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
}

/** Label plus one control; the render prop receives the generated id. */
export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function DeclaredJudges({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { t } = useTranslation("benchmarks");
  const hint = useId();
  return (
    <div className="space-y-1">
      <Label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={checked}
          disabled={disabled}
          aria-describedby={hint}
          onCheckedChange={(value) => onChange(value === true)}
        />
        {t("run.declaredJudges")}
      </Label>
      <p id={hint} className="text-xs text-muted-foreground">
        {t("run.declaredJudgesHint")}
      </p>
    </div>
  );
}

export function SelectField({
  id,
  value,
  onChange,
  options,
  disabled = false,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  disabled?: boolean;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Quiet single-value filter: a ghost button that opens a radio menu. */
export function FilterMenu({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  const current = options.find((option) => option.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          leftIcon={<IconFilter />}
          className="min-w-0"
          aria-label={label}
        >
          <span className="truncate">{current?.label ?? label}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              indicatorSide="end"
              disabled={option.disabled}
            >
              <span className="truncate">{option.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * A section's first row: its own controls on the left, then its trailing
 * controls and the page actions on the right. The row owns the actions, so
 * it wraps only when everything in it overflows, and the right-hand group
 * stays on the right when it does.
 */
export function BenchmarkToolbar({
  children,
  trailing,
  actions,
}: {
  children?: ReactNode;
  trailing?: ReactNode;
  actions?: ReactNode;
}) {
  if (!children && !trailing && !actions) return null;
  return (
    <div
      data-testid="benchmark-toolbar"
      className="flex flex-wrap items-center justify-between gap-3"
    >
      {children}
      {trailing || actions ? (
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          {trailing}
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/**
 * What is shown was counted before, and the current count is on its way.
 * `className` puts the line into a gap of its positioned parent, so nothing
 * moves when it goes.
 */
export function UpdatingNotice({ className }: { className: string }) {
  const { t } = useTranslation("benchmarks");
  return (
    <p
      role="status"
      className={cn(
        "absolute right-0 flex items-center gap-2 text-xs text-muted-foreground",
        className,
      )}
    >
      <Spinner decorative className="size-3.5" />
      {t("updating")}
    </p>
  );
}

/**
 * A benchmark message block. An error is something that failed; a warning
 * is a state the operator should know about that nothing broke: a refused
 * admission, a run that cannot go on, a measurement already complete.
 */
export function BenchmarkAlert({
  children,
  tone = "error",
}: {
  children: ReactNode;
  tone?: "error" | "warning";
}) {
  return (
    <Alert variant={tone === "warning" ? "warning" : "destructive"}>
      <AlertDescription className="whitespace-pre-wrap">
        {children}
      </AlertDescription>
    </Alert>
  );
}

/** Centered quiet block for empty and loading states. */
export function BenchmarkEmpty({
  title,
  description,
  action,
  compact = false,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex flex-col items-center gap-2 text-center",
        compact ? "py-8" : "py-16",
      )}
    >
      <p className="text-sm text-foreground">{title}</p>
      {description ? (
        <p className="max-w-md text-xs text-muted-foreground">{description}</p>
      ) : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}

export function BenchmarkPager({
  page,
  pageSize,
  count,
  busy = false,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  count: number;
  busy?: boolean;
  onPageChange: (page: number) => void;
}) {
  const { t } = useTranslation("benchmarks");
  if (page === 0 && count < pageSize) return null;
  return (
    <div className="flex items-center gap-1">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={busy || page === 0}
        onClick={() => onPageChange(page - 1)}
      >
        {t("actions.previous")}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={busy || count < pageSize}
        onClick={() => onPageChange(page + 1)}
      >
        {t("actions.next")}
      </Button>
    </div>
  );
}

export function StateBadge({ state }: { state: string | null | undefined }) {
  const { t } = useTranslation("benchmarks");
  const tone = stateTone(state);
  return (
    <Badge
      variant={
        tone === "negative"
          ? "destructive"
          : tone === "positive"
            ? "secondary"
            : "outline"
      }
    >
      {stateLabel(t, state)}
    </Badge>
  );
}

/** Section heading inside the editor and dialogs; matches settings sections. */
export function SectionHeading({
  title,
  description,
  id,
}: {
  title: string;
  description?: string;
  id?: string;
}) {
  return (
    <div className="space-y-1">
      <h2
        id={id}
        className="font-display text-base font-medium tracking-tight text-foreground"
      >
        {title}
      </h2>
      {description ? (
        <p className="text-xs text-muted-foreground">{description}</p>
      ) : null}
    </div>
  );
}

/** Tiny bars, one per board; hovering lists every board with its points. */
export function AxisBars({
  items,
  muted = false,
  activeId,
}: {
  items: { id: string; label: string; points: number | null }[];
  muted?: boolean;
  /** The board on screen: its bar carries the accent. */
  activeId?: string;
}) {
  return (
    <HoverCard openDelay={150} closeDelay={80}>
      <HoverCardTrigger asChild>
        <div
          className="flex h-5 w-fit cursor-default items-end gap-0.5"
          role="img"
          aria-label={items
            .map((item) => `${item.label}: ${item.points ?? "–"}`)
            .join(", ")}
        >
          {items.map((item) => (
            <span
              key={item.id}
              className={cn(
                "w-1.5 rounded-xs",
                item.points == null
                  ? "bg-muted"
                  : item.id === activeId
                    ? "bg-chart-1"
                    : muted
                      ? "bg-foreground/20"
                      : "bg-foreground/50",
              )}
              style={{
                height:
                  item.points == null
                    ? "100%"
                    : `${Math.max(8, item.points / 10)}%`,
              }}
            />
          ))}
        </div>
      </HoverCardTrigger>
      <HoverCardContent align="end" className="w-56 p-3">
        <dl className="space-y-1 text-xs">
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-baseline justify-between gap-3"
            >
              <dt
                className={cn(
                  "text-muted-foreground",
                  item.id === activeId && "text-chart-1",
                )}
              >
                {item.label}
              </dt>
              <dd
                className={cn(
                  "text-right font-semibold tabular-nums",
                  item.id === activeId && "text-chart-1",
                )}
              >
                {item.points ?? "–"}
              </dd>
            </div>
          ))}
        </dl>
      </HoverCardContent>
    </HoverCard>
  );
}

/** Label over value, for the summary grid at the top of a report dialog. */
const BOARD_ICONS: Record<string, typeof IconTrophy> = {
  all: IconLayoutGrid,
  overall: IconTrophy,
  "code-implement": IconCode,
  algorithms: IconBraces,
  debug: IconBug,
  "code-review": IconEyeCheck,
  security: IconShieldCheck,
  testing: IconTestPipe,
  architecture: IconSitemap,
  planning: IconRoute,
  "frontend-ui": IconLayout,
  creative: IconPalette,
  writing: IconPencil,
  "research-data": IconNotebook,
  ops: IconTool,
  general: IconMessage,
};

/** Every rating explains the measured sample without adding visible labels. */
export function RatingValue({
  points,
  row,
  board,
  className,
}: {
  points: number | null;
  row: BoardRow;
  board: Pick<Board, "workClass">;
  className?: string;
}) {
  const { t } = useTranslation("benchmarks");
  const shares = boardShares(row, board);
  const value = <span className={className}>{points ?? "–"}</span>;
  if (points == null) return value;
  return (
    <Tooltip delayDuration={TOOLTIP_DELAY.held}>
      <TooltipTrigger asChild>{value}</TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-72">
        {t("leaderboard.ratingBasis", {
          points,
          scored: shares.scored,
          total: shares.planned,
          untested: shares.planned - shares.scored,
        })}{" "}
        {t(
          board.workClass
            ? "leaderboard.ratingCalculation.class"
            : "leaderboard.ratingCalculation.overall",
        )}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Coverage uses the eligible pool, so one measured test cannot look complete.
 * Speed and cost describe solved tests relative to their best measurements.
 * Each mark explains itself on a held hover.
 */
export function ShareMarks({
  shares,
  className,
}: {
  shares: {
    passed: number;
    scored: number;
    planned: number;
    speed: number | null;
    cost: number | null;
  };
  className?: string;
}) {
  const { t } = useTranslation("benchmarks");
  if (shares.planned === 0) return null;
  const percent = (share: number | null) =>
    share == null ? "–" : `${Math.round(share * 100)}%`;
  const marks: {
    id: string;
    icon: typeof IconTrophy;
    value: string;
    hint: string;
  }[] = [
    {
      id: "coverage",
      icon: IconShieldCheck,
      value: `${shares.scored}/${shares.planned}`,
      hint: t("leaderboard.shares.coverage", {
        scored: shares.scored,
        total: shares.planned,
        passed: shares.passed,
        notPassed: shares.scored - shares.passed,
        untested: shares.planned - shares.scored,
      }),
    },
    {
      id: "speed",
      icon: IconBolt,
      value: percent(shares.speed),
      hint: `${t("leaderboard.shares.speedValue", { value: percent(shares.speed) })}. ${t("leaderboard.shares.speed")}`,
    },
    {
      id: "cost",
      icon: IconCoin,
      value: percent(shares.cost),
      hint: `${t("leaderboard.shares.costValue", { value: percent(shares.cost) })}. ${t("leaderboard.shares.cost")}`,
    },
  ];
  const renderMark = (mark: (typeof marks)[number]) => (
    <Tooltip key={mark.id} delayDuration={TOOLTIP_DELAY.held}>
      <TooltipTrigger asChild>
        <span className="inline-flex cursor-default items-center gap-1">
          <mark.icon className="size-3.5" aria-hidden />
          <span>{mark.value}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-64">
        {mark.hint}
      </TooltipContent>
    </Tooltip>
  );
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground",
        className,
      )}
    >
      {renderMark(marks[0])}
      {shares.scored > 0 ? marks.slice(1).map(renderMark) : null}
    </div>
  );
}

/**
 * A red bell on the row whose run stopped and waits for the operator: the
 * warning belongs to the model, not to every page. It opens the newest such
 * run; a held hover lists them.
 */
export function AttentionMark({
  runs,
  onOpen,
}: {
  runs: RunSummary[];
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation("benchmarks");
  const { formatDate } = useLocaleFormatting();
  return (
    <Tooltip delayDuration={TOOLTIP_DELAY.held}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={t("activity.attention", { count: runs.length })}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-destructive text-destructive-foreground transition-opacity hover:opacity-80"
          onClick={(event) => {
            event.stopPropagation();
            onOpen(runs[0].id);
          }}
        >
          <IconBell className="size-3" aria-hidden />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-80">
        <ul className="space-y-1">
          {runs.map((run) => (
            <li key={run.id}>
              <span className="tabular-nums text-muted-foreground">
                {formatDate(run.createdAt, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
                {" · "}
                {t("activity.progress", cellProgress(run))}
              </span>
              <br />
              {attentionLabel(
                t,
                run,
                formatDate(runWindowCloses(run), {
                  dateStyle: "short",
                  timeStyle: "short",
                }),
              )}
            </li>
          ))}
        </ul>
      </TooltipContent>
    </Tooltip>
  );
}

/** The glyph a board goes by wherever it is named: a work class or the overall board. */
export function BoardIcon({
  board,
  className,
}: {
  board: { id: string; workClass: string | null };
  className?: string;
}) {
  const Icon = BOARD_ICONS[board.workClass ?? board.id] ?? IconSparkles;
  return <Icon className={className} aria-hidden />;
}

/** Shared category navigation for the leaderboard and benchmark authoring. */
export function BenchmarkClassTabs({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: {
    id: string;
    workClass: string | null;
    label: string;
    description?: string;
  }[];
}) {
  return (
    <Tabs value={value} onValueChange={onChange}>
      <TabsList variant="buttons" className="flex-wrap justify-start">
        {options.map((entry) => (
          <Tooltip key={entry.id} delayDuration={TOOLTIP_DELAY.held}>
            <TooltipTrigger asChild>
              <TabsTrigger
                value={entry.id}
                variant="buttons"
                className="size-8 flex-none px-0 aria-selected:bg-chart-1/15 aria-selected:text-chart-1"
                aria-label={entry.label}
              >
                <BoardIcon board={entry} className="size-4" />
              </TabsTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom" className="max-w-64">
              <p className="font-medium">{entry.label}</p>
              {entry.description ? (
                <p className="opacity-80">{entry.description}</p>
              ) : null}
            </TooltipContent>
          </Tooltip>
        ))}
      </TabsList>
    </Tabs>
  );
}

export function Metric({
  label,
  value,
  icon,
}: {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="space-y-0.5">
      <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
      </dt>
      <dd className="font-display text-base tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * A model the way the reference names one: vendor icon beside both lines,
 * display name with its effort level and fast mode as chips, and the vendor
 * underneath. A model without an effort control shows no effort chip, and
 * the CLI's "default" is never named as one: it is no level, and a row
 * measured at it is left out of every board.
 */
export function ModelIdentity({
  configuration,
  name,
  vendor,
  showRuntime = false,
  wrap = true,
  mark,
  children,
}: {
  configuration: Configuration;
  name: string;
  vendor: string;
  showRuntime?: boolean;
  /** Tables can keep the name and configuration together and scroll instead. */
  wrap?: boolean;
  /** A warning beside the name, such as a run of this model that stopped. */
  mark?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation("benchmarks");
  const effort = explicitEffort(configuration.effort);
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="shrink-0">
        {getProviderIcon(configuration.providerId, "size-6")}
      </span>
      <div className="min-w-0">
        <div
          className={cn(
            "flex min-w-0 items-center gap-x-2 gap-y-1",
            wrap ? "flex-wrap" : "whitespace-nowrap",
          )}
        >
          <span className="font-medium">{name}</span>
          {mark}
          {effort ? <Badge variant="outline">{effort}</Badge> : null}
          {configuration.fastMode ? (
            <Badge variant="outline">{t("fastMode")}</Badge>
          ) : null}
          {showRuntime && configuration.inventoryRevision ? (
            <Badge variant="outline" className="text-muted-foreground">
              {t("leaderboard.runtime", {
                id: shortId(configuration.inventoryRevision),
              })}
            </Badge>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">{vendor}</p>
        {children}
      </div>
    </div>
  );
}
