import { formatCommandResult, type CommandResultWords } from "./commandForm";

export const MAX_RESULT_ITEMS = 100;
export const MAX_RESULT_ROWS = 100;

const MAX_SUMMARY_CHARS = 240;
const MAX_LABEL_CHARS = 120;
const MAX_STATUS_LABEL_CHARS = 40;
const MAX_DETAIL_CHARS = 240;
const MAX_META_CHARS = 160;
const MAX_VALUE_CHARS = 500;

export type CommandStatusTone =
  | "ready"
  | "warning"
  | "error"
  | "info"
  | "muted";

export type CommandRowTone =
  | "default"
  | "success"
  | "warning"
  | "destructive"
  | "muted";

export interface StructuredStatusListItem {
  label: string;
  status: CommandStatusTone;
  statusLabel: string;
  detail?: string;
  meta?: string;
}

export interface StructuredKeyValueRow {
  label: string;
  value: string;
  tone?: CommandRowTone;
  mono?: boolean;
}

export type StructuredCommandResult =
  | {
      kind: "status-list";
      summary?: string;
      items: StructuredStatusListItem[];
    }
  | {
      kind: "key-value";
      summary?: string;
      rows: StructuredKeyValueRow[];
    };

export type ParsedCommandOutput =
  | { kind: "structured"; data: StructuredCommandResult }
  | { kind: "legacy"; text: string };

const STATUS_TONES = new Set<CommandStatusTone>([
  "ready",
  "warning",
  "error",
  "info",
  "muted",
]);

const ROW_TONES = new Set<CommandRowTone>([
  "default",
  "success",
  "warning",
  "destructive",
  "muted",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Normalizes control characters to spaces, collapses whitespace, and caps length. */
function sanitizeText(value: unknown, limit: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value
    .replace(/[\p{Cc}\p{Cs}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return undefined;
  return Array.from(cleaned).slice(0, limit).join("");
}

function isStatusTone(value: unknown): value is CommandStatusTone {
  return (
    typeof value === "string" && STATUS_TONES.has(value as CommandStatusTone)
  );
}

function isRowTone(value: unknown): value is CommandRowTone {
  return typeof value === "string" && ROW_TONES.has(value as CommandRowTone);
}

/**
 * Parses a command result into a strictly bounded `StructuredCommandResult`,
 * or returns `null` when the payload is unstructured or malformed so callers
 * can fall back cleanly to the legacy formatter.
 */
export function parseStructuredCommandResult(
  result: unknown,
): StructuredCommandResult | null {
  if (!isRecord(result)) return null;

  const summary = sanitizeText(result.summary, MAX_SUMMARY_CHARS);

  if (result.kind === "status-list") {
    if (!Array.isArray(result.items)) return null;
    const items: StructuredStatusListItem[] = [];
    for (const raw of result.items) {
      if (items.length >= MAX_RESULT_ITEMS) break;
      if (!isRecord(raw)) continue;
      const label = sanitizeText(raw.label, MAX_LABEL_CHARS);
      const statusLabel = sanitizeText(raw.statusLabel, MAX_STATUS_LABEL_CHARS);
      if (!label || !statusLabel || !isStatusTone(raw.status)) continue;
      const item: StructuredStatusListItem = {
        label,
        status: raw.status,
        statusLabel,
      };
      const detail = sanitizeText(raw.detail, MAX_DETAIL_CHARS);
      if (detail) item.detail = detail;
      const meta = sanitizeText(raw.meta, MAX_META_CHARS);
      if (meta) item.meta = meta;
      items.push(item);
    }
    if (result.items.length > 0 && items.length === 0) return null;
    return summary
      ? { kind: "status-list", summary, items }
      : { kind: "status-list", items };
  }

  if (result.kind === "key-value") {
    if (!Array.isArray(result.rows)) return null;
    const rows: StructuredKeyValueRow[] = [];
    for (const raw of result.rows) {
      if (rows.length >= MAX_RESULT_ROWS) break;
      if (!isRecord(raw)) continue;
      const label = sanitizeText(raw.label, MAX_LABEL_CHARS);
      const value = sanitizeText(raw.value, MAX_VALUE_CHARS);
      if (!label || !value) continue;
      const row: StructuredKeyValueRow = { label, value };
      if (isRowTone(raw.tone)) row.tone = raw.tone;
      if (raw.mono === true) row.mono = true;
      rows.push(row);
    }
    if (result.rows.length > 0 && rows.length === 0) return null;
    return summary
      ? { kind: "key-value", summary, rows }
      : { kind: "key-value", rows };
  }

  return null;
}

/**
 * Parses a command result as structured output when valid, falling back to
 * sanitized legacy text formatting otherwise.
 */
export function parseCommandOutput(
  result: unknown,
  words: CommandResultWords,
): ParsedCommandOutput | null {
  const structured = parseStructuredCommandResult(result);
  if (structured) return { kind: "structured", data: structured };
  const text = formatCommandResult(result, words);
  if (text === null) return null;
  const sanitized = text.replace(/[\p{Cc}\p{Cs}]/gu, (char) =>
    char === "\n" ? "\n" : " ",
  );
  return { kind: "legacy", text: sanitized };
}
