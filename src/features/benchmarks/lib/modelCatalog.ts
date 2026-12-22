// Effective-dated model facts resolved at measurement time, so a price change
// adds an entry and old boards keep the price that applied when they ran.
import { humanizeRawModelId } from "@/features/providers/lib/humanizeModelId";
import type { CatalogEntry, Configuration } from "../types";

/**
 * The entry that applied at `at`: the latest effective date not after it.
 * Nothing resolves when every matching entry starts later than the
 * measurement; a price recorded afterwards is not evidence about that run.
 */
export function resolveCatalogEntry(
  entries: CatalogEntry[],
  configuration: Pick<Configuration, "providerId" | "modelId">,
  name: string | null | undefined,
  at: number | null | undefined,
): CatalogEntry | null {
  const moment = at ?? Number.POSITIVE_INFINITY;
  // A versioned Claude id identifies the model even without a recorded
  // name. Moving aliases keep the name observed when they ran.
  const { providerId, modelId } = configuration;
  const label =
    providerId === "claude-acp" && modelId.startsWith("claude-")
      ? humanizeRawModelId(modelId)
      : name;
  const haystack = `${label ?? ""} ${modelId}`.toLowerCase();
  let best: CatalogEntry | null = null;
  for (const entry of entries) {
    if (
      entry.kind !== "model" ||
      (entry.providerId && entry.providerId !== providerId) ||
      !haystack.includes(entry.needle.toLowerCase())
    )
      continue;
    if (entry.effectiveFrom > moment) continue;
    if (
      !best ||
      entry.effectiveFrom > best.effectiveFrom ||
      (entry.effectiveFrom === best.effectiveFrom &&
        entry.createdAt > best.createdAt)
    )
      best = entry;
  }
  return best;
}

function money(value: number): string {
  return `$${Number(value.toPrecision(3)).toString()}`;
}

/** Whether an entry prices a model its vendor does not, as a labelled estimate. */
export function isEstimate(entry: Pick<CatalogEntry, "source">): boolean {
  return entry.source.startsWith("estimate:");
}

/**
 * "$4 / $20" for input and output list prices per million tokens; "~$4 / $20"
 * when the entry is an estimate rather than a published price.
 */
export function formatPrice(entry: CatalogEntry | null): string | null {
  if (!entry || entry.inputPerMillion == null || entry.outputPerMillion == null)
    return null;
  const prices = `${money(entry.inputPerMillion)} / ${money(entry.outputPerMillion)}`;
  return isEstimate(entry) ? `~${prices}` : prices;
}

/** "1M", "1.05M", "500K", "200K". */
export function formatContext(
  tokens: number | null | undefined,
): string | null {
  if (tokens == null || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number(millions.toFixed(2)).toString()}M`;
  }
  return `${Math.round(tokens / 1_000)}K`;
}

/**
 * Both windows of an entry: "272K / 1.05M" when the vendor's API offers more
 * than the harness runs the model with, else the one window.
 */
export function formatContextWindows(
  entry: Pick<CatalogEntry, "contextTokens" | "maxContextTokens"> | null,
): string | null {
  if (!entry) return null;
  const run = formatContext(entry.contextTokens);
  const api = formatContext(entry.maxContextTokens);
  if (!api || api === run) return run;
  return `${run ?? "–"} / ${api}`;
}

/** The most recent check date across the catalog, for the summary line. */
export function latestCheckedAt(entries: CatalogEntry[]): number | null {
  return entries.reduce<number | null>(
    (latest, entry) =>
      latest == null || entry.checkedAt > latest ? entry.checkedAt : latest,
    null,
  );
}
