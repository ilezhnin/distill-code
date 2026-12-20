import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconArrowLeft, IconClock, IconCoin } from "@tabler/icons-react";
import { useLocaleFormatting } from "@/shared/i18n";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { SearchBar } from "@/shared/ui/SearchBar";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";
import {
  modelNameKey,
  useModelCatalog,
  useModelNames,
} from "../hooks/useBenchmarks";
import {
  formatElapsed,
  formatSpend,
  modelDisplayName,
  providerVendor,
} from "../lib/benchmarkLabels";
import { renderable } from "../lib/benchmarkPreview";
import { explicitEffort } from "../lib/benchmarkEffort";
import { resolveCatalogEntry } from "../lib/modelCatalog";
import type { DesignEntry } from "../types";
import {
  BenchmarkEmpty,
  BenchmarkToolbar,
  ModelIdentity,
  SectionHeading,
  StateBadge,
} from "./BenchmarkPrimitives";
import { DesignDetailDialog } from "./DesignDetailDialog";
import { DesignRendering } from "./DesignRendering";

interface BriefVersion {
  entries: DesignEntry[];
  best: DesignEntry;
  cover?: DesignEntry;
}

// The widest grid fits four cards. Later rows load as they approach the viewport.
const FIRST_ROW = 4;

interface Identity {
  name: string;
  vendor: string;
}

const points = (score: number | null) =>
  score == null ? null : Math.round(score * 1000);

const recency = (entry: DesignEntry) => entry.finishedAt ?? entry.runCreatedAt;

/** Scored designs first, highest score first, the newest among equals. */
export function byScore(a: DesignEntry, b: DesignEntry): number {
  if (a.score != null || b.score != null) {
    if (a.score == null) return 1;
    if (b.score == null) return -1;
    if (a.score !== b.score) return b.score - a.score;
  }
  return recency(b) - recency(a);
}

/** Publication order chooses the version. Scores only order designs inside it. */
function gallery(entries: DesignEntry[]) {
  const briefs = new Map<string, Map<string, DesignEntry[]>>();
  for (const entry of entries) {
    let versions = briefs.get(entry.definitionId);
    if (!versions) {
      versions = new Map();
      briefs.set(entry.definitionId, versions);
    }
    const designs = versions.get(entry.versionId);
    if (designs) designs.push(entry);
    else versions.set(entry.versionId, [entry]);
  }
  return [...briefs]
    .map(([definitionId, groups]) => {
      const versions = [...groups.values()]
        .map((designs): BriefVersion => {
          designs.sort(byScore);
          return {
            entries: designs,
            best: designs[0],
            cover: designs.find(
              (entry) =>
                entry.rendering || renderable(entry.output, entry.outputFormat),
            ),
          };
        })
        .sort(
          (a, b) =>
            b.best.publishedAt - a.best.publishedAt ||
            b.best.versionId.localeCompare(a.best.versionId),
        );
      // A revision with only failed measurements remains accessible, without
      // replacing an existing preview with an empty failure card.
      const initial =
        versions.find((version) => (version.cover?.score ?? 0) > 0) ??
        versions.find((version) => version.cover) ??
        versions[0];
      return { definitionId, versions, initial };
    })
    .sort((a, b) => a.initial.best.name.localeCompare(b.initial.best.name));
}

/**
 * The design gallery: one card per brief with its best rendering as the
 * cover; a brief opens its models' designs by score, and a design opens
 * every scored rendering behind it.
 */
export function DesignBenchView({
  entries,
  loading,
  onEvidence,
  actions,
}: {
  entries: DesignEntry[];
  loading: boolean;
  onEvidence: (id: string) => void;
  /** The page actions, last in the toolbar row. */
  actions?: ReactNode;
}) {
  const { t } = useTranslation("benchmarks");
  const { formatDate } = useLocaleFormatting();
  const names = useModelNames();
  const catalog = useModelCatalog();
  const [openVersion, setOpenVersion] = useState<string | null>(null);
  const [openDesign, setOpenDesign] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const briefs = useMemo(() => gallery(entries), [entries]);
  const identity = (entry: DesignEntry): Identity => {
    const modelName =
      entry.configuration.modelName ??
      names.get(modelNameKey(entry.configuration));
    const fact = resolveCatalogEntry(
      catalog,
      entry.configuration,
      modelName,
      entry.finishedAt ?? entry.runCreatedAt,
    );
    return {
      name:
        fact?.displayName ?? modelDisplayName(entry.configuration, modelName),
      vendor: fact?.vendor ?? providerVendor(entry.configuration.providerId),
    };
  };
  const versions = briefs.find((group) =>
    group.versions.some((version) => version.best.versionId === openVersion),
  )?.versions;
  const brief = versions?.find(
    (version) => version.best.versionId === openVersion,
  );
  const design =
    brief?.entries.find((entry) => entry.attemptId === openDesign) ?? null;
  const close = () => {
    setOpenVersion(null);
    setOpenDesign(null);
    setFilter("");
  };
  if (loading || !brief || !versions) {
    return (
      <section className="space-y-6">
        <BenchmarkToolbar actions={actions} />
        {loading ? (
          <BenchmarkEmpty title={t("loading")} compact />
        ) : entries.length === 0 ? (
          <BenchmarkEmpty
            title={t("design.empty")}
            description={t("design.emptyHint")}
          />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {briefs.map((group, index) => (
              <BriefCard
                key={group.definitionId}
                brief={group.initial}
                versions={group.versions.length}
                eager={index < FIRST_ROW}
                onOpen={() => setOpenVersion(group.initial.best.versionId)}
              />
            ))}
          </ul>
        )}
      </section>
    );
  }
  const query = filter.trim().toLowerCase();
  const shown = brief.entries
    .map((entry) => ({ entry, identity: identity(entry) }))
    .filter(
      ({ entry, identity }) =>
        !query ||
        identity.name.toLowerCase().includes(query) ||
        entry.configuration.modelId.toLowerCase().includes(query),
    );
  const best = points(brief.best.score);
  // Only measured versions are present, so numbering them could turn v3 into v2.
  const dates = versions.map(({ best }) =>
    formatDate(best.publishedAt, { dateStyle: "medium" }),
  );
  const labels =
    new Set(dates).size === dates.length
      ? dates
      : versions.map(({ best }) =>
          formatDate(best.publishedAt, {
            dateStyle: "medium",
            timeStyle: "medium",
          }),
        );
  // Two updates can be published in the same second. Show their positions
  // in the visible list without inventing version numbers.
  const showPosition = new Set(labels).size < labels.length;
  return (
    <section className="space-y-6">
      <BenchmarkToolbar actions={actions}>
        <nav className="flex min-w-0 items-center gap-2 text-sm">
          <Button
            type="button"
            variant="ghost"
            flush
            leftIcon={<IconArrowLeft />}
            onClick={close}
          >
            {t("design.gallery")}
          </Button>
          <span aria-hidden className="text-muted-foreground">
            /
          </span>
          <span className="truncate">{brief.best.name}</span>
        </nav>
      </BenchmarkToolbar>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeading
          title={brief.best.name}
          description={
            best == null
              ? t("design.designs", { count: brief.entries.length })
              : t("design.summary", { count: brief.entries.length, best })
          }
        />
        {versions.length > 1 ? (
          <div className="max-w-full space-y-1">
            <p className="text-xs text-muted-foreground">
              {t("editor.versions")}
            </p>
            <ToggleGroup
              type="single"
              size="sm"
              variant="outline"
              aria-label={t("detail.versions")}
              className="max-w-full flex-wrap justify-start gap-1.5"
              value={brief.best.versionId}
              onValueChange={(id) => {
                if (!id) return;
                setOpenVersion(id);
                setOpenDesign(null);
                setFilter("");
              }}
            >
              {versions.map(({ best: version }, index) => (
                <ToggleGroupItem
                  key={version.versionId}
                  value={version.versionId}
                  title={formatDate(version.publishedAt, {
                    dateStyle: "full",
                    timeStyle: "medium",
                  })}
                  className="flex-none rounded-md px-2.5 tabular-nums data-[variant=outline]:border-l"
                >
                  {labels[index]}
                  {showPosition ? ` · ${index + 1}/${labels.length}` : null}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        ) : null}
        <SearchBar
          size="small"
          className="sm:w-64"
          value={filter}
          onChange={setFilter}
          placeholder={t("design.filter")}
          aria-label={t("design.filter")}
        />
      </div>
      {shown.length === 0 ? (
        <BenchmarkEmpty title={t("design.noMatch")} compact />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map(({ entry, identity }, index) => (
            <DesignCard
              key={entry.attemptId}
              entry={entry}
              eager={index < FIRST_ROW}
              name={identity.name}
              vendor={identity.vendor}
              onOpen={() => setOpenDesign(entry.attemptId)}
            />
          ))}
        </ul>
      )}
      {design ? (
        <DesignDetailDialog
          entry={design}
          {...identity(design)}
          onClose={() => setOpenDesign(null)}
          onEvidence={(id) => {
            setOpenDesign(null);
            onEvidence(id);
          }}
        />
      ) : null}
    </section>
  );
}

function BriefCard({
  brief,
  versions,
  eager,
  onOpen,
}: {
  brief: BriefVersion;
  versions: number;
  eager: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation("benchmarks");
  const designs = t("design.designs", { count: brief.entries.length });
  const count =
    versions > 1 ? t("design.versions", { designs, count: versions }) : designs;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={t("design.openBrief", { name: brief.best.name, count })}
        className="group w-full overflow-hidden rounded-lg border border-border bg-card text-left transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-white">
          <DesignImage entry={brief.cover ?? brief.best} eager={eager} />
        </div>
        <div className="space-y-0.5 p-3">
          <div className="truncate font-medium">{brief.best.name}</div>
          <div className="text-xs text-muted-foreground tabular-nums">
            {count}
          </div>
        </div>
      </button>
    </li>
  );
}

function DesignCard({
  entry,
  eager,
  name,
  vendor,
  onOpen,
}: {
  entry: DesignEntry;
  eager: boolean;
  name: string;
  vendor: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation("benchmarks");
  const score = points(entry.score);
  // Only a rendering a panel still owes a verdict is waiting for one.
  const state =
    entry.phase === "terminal"
      ? (entry.outcome ?? "pending_review")
      : entry.phase;
  const awaitingPanel =
    entry.phase === "awaiting_judges" ||
    (entry.phase === "terminal"
      ? state === "pending_review"
      : entry.outcome === "pending_review");
  const effort = explicitEffort(entry.configuration.effort);
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-label={t("design.open", {
          model: effort ? `${name} · ${effort}` : name,
        })}
        className="group w-full overflow-hidden rounded-lg border border-border bg-card text-left transition-colors hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-white">
          <DesignImage entry={entry} eager={eager} />
        </div>
        <div className="flex items-center justify-between gap-3 p-3">
          <ModelIdentity
            configuration={entry.configuration}
            name={name}
            vendor={vendor}
          >
            {awaitingPanel ? (
              <p className="text-xs text-muted-foreground">
                {t("design.awaitingReview")}
              </p>
            ) : null}
          </ModelIdentity>
          <div className="shrink-0 text-right">
            <div
              className={cn(
                "font-display text-xl font-semibold tabular-nums",
                score == null && "text-muted-foreground",
              )}
            >
              {score ?? "–"}
            </div>
            {entry.judges.length > 0 ? (
              <div className="text-xs text-muted-foreground">
                {t("design.judges", { count: entry.judges.length })}
              </div>
            ) : null}
          </div>
        </div>
        <dl className="flex items-center gap-4 px-3 pb-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-1">
            <dt>
              <IconCoin className="size-3.5" aria-label={t("fields.cost")} />
            </dt>
            <dd className="tabular-nums">
              {formatSpend(t, entry.cost, entry.outputTokens)}
            </dd>
          </div>
          <div className="flex items-center gap-1">
            <dt>
              <IconClock
                className="size-3.5"
                aria-label={t("fields.elapsed")}
              />
            </dt>
            <dd className="tabular-nums">
              {formatElapsed(t, entry.durationMs)}
            </dd>
          </div>
        </dl>
      </button>
    </li>
  );
}

/** A design's card image: what the judges saw, else its own markup. */
function DesignImage({ entry, eager }: { entry: DesignEntry; eager: boolean }) {
  const state =
    entry.phase === "terminal"
      ? (entry.outcome ?? "pending_review")
      : entry.phase;
  return (
    <DesignRendering
      eager={eager}
      rendering={entry.rendering ?? null}
      markup={() => renderable(entry.output, entry.outputFormat)}
      fallback={
        <div className="flex h-full items-center justify-center bg-muted">
          <StateBadge state={state} />
        </div>
      }
    />
  );
}
