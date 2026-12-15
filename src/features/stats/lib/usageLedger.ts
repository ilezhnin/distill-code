import { useSyncExternalStore } from "react";
import type { ChatState } from "@/shared/types/chat";
import { formatLocalDay, parseTimestamp } from "./usageFormatters";
import { resolveUsageModel } from "./usagePricing";
import type {
  HostSessionUsageRecord,
  UsageArchivedRecord,
  UsageDailyRecord,
  UsageLedger,
  UsageModelSlice,
  UsageProviderSlice,
  UsageSessionRecord,
  UsageSessionSource,
  UsageSummary,
  UsageTokenSnapshot,
} from "./usageTypes";
import {
  USAGE_LEDGER_CHANGED_EVENT,
  USAGE_LEDGER_STORAGE_KEY,
  USAGE_LEDGER_VERSION,
} from "./usageTypes";
import { DEFAULT_HARNESS_ID } from "@/features/providers/curatedProviders";
import {
  type FlockDocumentChange,
  isDesktopRuntime,
  readFlockDocument,
  writeFlockDocument,
} from "@/shared/api/flockStore";
import { flockDocument } from "@/shared/lib/flockDocument";

const WORKING_CHAT_STATES: ReadonlySet<ChatState> = new Set([
  "thinking",
  "streaming",
  "waiting",
  "compacting",
]);

const EMPTY_LEDGER: UsageLedger = {
  version: USAGE_LEDGER_VERSION,
  firstEventAt: null,
  lastUpdatedAt: null,
  sessions: {},
  daily: {},
};

const LEDGER_WRITE_DEBOUNCE_MS = 1_000;
const LARGE_LEDGER_SESSION_THRESHOLD = 2_000;
const LARGE_LEDGER_WRITE_DEBOUNCE_MS = 10_000;

const workStartedAtBySession = new Map<string, number>();
const listeners = new Set<() => void>();

let cachedLedger: UsageLedger | null = null;
let cachedLedgerObserved = false;
let cachedSessionCount = 0;
let cachedSerialized: string | null = null;
let removeWindowListener: (() => void) | undefined;
let pendingWrite: "local" | "merge" | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;
let removeFlushListeners: (() => void) | undefined;
let storageWriteWarned = false;
let nativeReady = false;
let nativeWritesStarted = 0;
let nativeWritesCompleted = 0;
let lastLocalWrite = 0;
const LEDGER_PATH = "state/usage-ledger.json";
let savedRows: {
  rows: UsageLedger["sessions"];
  count: number;
  digest: string;
} | null = null;

// Flushed rows are immutable (draftLedger copies on the next mutation).
// Send only replaced session records for a large snapshot. The host
// verifies the exact base before reusing any of its rows.
async function writeUsageLedger(ledger: UsageLedger, writerId?: string) {
  const rows = ledger.sessions;
  let digest: string | null = null;
  let count = 0;
  if (savedRows) {
    const sessions: UsageLedger["sessions"] = Object.create(null);
    let retained = 0;
    for (const id in rows) {
      count++;
      if (Object.hasOwn(savedRows.rows, id)) retained++;
      if (rows[id] !== savedRows.rows[id]) sessions[id] = rows[id];
    }
    if (retained === savedRows.count) {
      digest = await writeFlockDocument(
        LEDGER_PATH,
        JSON.stringify({ ...ledger, sessions }),
        writerId,
        savedRows.digest,
      );
    }
  } else {
    count = Object.keys(rows).length;
  }
  // A deletion, another writer, or a missing file needs the full snapshot.
  if (!digest) {
    digest = await writeFlockDocument(
      LEDGER_PATH,
      JSON.stringify(ledger),
      writerId,
    );
  }
  savedRows =
    digest && count > LARGE_LEDGER_SESSION_THRESHOLD
      ? { rows, count, digest }
      : null;
}

const ledgerDocument = flockDocument<UsageLedger>({
  path: LEDGER_PATH,
  writeDesktop: writeUsageLedger,
  legacyStorageKey: USAGE_LEDGER_STORAGE_KEY,
  parse: (value) => parseLedger(value) ?? cloneLedger(EMPTY_LEDGER),
  serialize: (value) => value,
  onWriteError: (error) => {
    pendingWrite = "local";
    warnAboutStorageFailureOnce(error);
  },
  recognizeOwnWrites: true,
});

const USAGE_ARCHIVE_DOCUMENT_PATH = "imports/usage-archive-v2.json";

export async function initializeUsageLedger(): Promise<void> {
  if (!isDesktopRuntime() || nativeReady) return;
  let digest: string | undefined;
  cachedLedger =
    (await ledgerDocument.read((hash) => {
      digest = hash;
    })) ?? cloneLedger(EMPTY_LEDGER);
  cachedSessionCount = Object.keys(cachedLedger.sessions).length;
  // Pin the hydrated rows before archive reconciliation or the first event
  // can mutate their map. The first save then costs the same as later ones.
  savedRows =
    digest && cachedSessionCount > LARGE_LEDGER_SESSION_THRESHOLD
      ? { rows: cachedLedger.sessions, count: cachedSessionCount, digest }
      : null;
  cachedLedgerObserved = savedRows !== null;
  cachedSerialized = null;
  nativeReady = true;
  try {
    const rawArchive = await readFlockDocument(USAGE_ARCHIVE_DOCUMENT_PATH);
    if (rawArchive) {
      const parsedArchive = parseLedger(JSON.parse(rawArchive) as unknown);
      if (parsedArchive) {
        adoptUsageArchive(parsedArchive);
      }
    }
  } catch (error) {
    console.warn("Failed to read historical usage archive:", error);
  }
  const { listen } = await import("@tauri-apps/api/event");
  let readsStarted = 0;
  let lastAppliedRead = 0;
  await listen<FlockDocumentChange>("flock-document-changed", (event) => {
    if (!ledgerDocument.isExternalChange(event.payload)) return;
    const read = ++readsStarted;
    const completedBeforeRead = nativeWritesCompleted;
    void ledgerDocument
      .read()
      .then((stored) => {
        if (read < lastAppliedRead) return;
        lastAppliedRead = read;
        // A flush clears pendingWrite before IPC returns. Protect a local
        // edit that overlapped this read. If only a merge overlapped, reply
        // again only when the two ledgers still have activity to combine.
        if (
          !pendingWrite &&
          completedBeforeRead < nativeWritesStarted &&
          (completedBeforeRead < lastLocalWrite ||
            !stored ||
            !cachedLedger ||
            !sameLedgerActivity(stored, cachedLedger))
        ) {
          pendingWrite = "merge";
        }
        applyStoredLedger(stored);
      })
      .catch(warnAboutStorageFailureOnce);
  });
}

function emptySessionRecord(): UsageSessionRecord {
  return {
    providerId: DEFAULT_HARNESS_ID,
    modelId: null,
    modelName: null,
    createdAt: 0,
    lastActivityAt: 0,
    messageCount: 0,
    started: false,
    inputTokens: 0,
    outputTokens: 0,
    cacheTokens: 0,
    totalTokens: 0,
    costUsd: null,
    costCurrency: null,
    turns: 0,
    workedMs: 0,
  };
}

function emptyDailyRecord(): UsageDailyRecord {
  return {
    totalTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheTokens: 0,
    byProvider: {},
  };
}

function cloneModelSlices(
  byModel: Record<string, UsageModelSlice> | undefined,
): Record<string, UsageModelSlice> | undefined {
  if (!byModel) return undefined;
  return Object.fromEntries(
    Object.entries(byModel).map(([key, slice]) => [key, { ...slice }]),
  );
}

function cloneProviderSlices(
  byProvider: Record<string, UsageProviderSlice> | undefined,
): Record<string, UsageProviderSlice> | undefined {
  if (!byProvider) return undefined;
  return Object.fromEntries(
    Object.entries(byProvider).map(([providerId, slice]) => [
      providerId,
      {
        ...slice,
        ...(slice.byModel ? { byModel: cloneModelSlices(slice.byModel) } : {}),
      },
    ]),
  );
}

function cloneLedger(ledger: UsageLedger): UsageLedger {
  return {
    version: USAGE_LEDGER_VERSION,
    firstEventAt: ledger.firstEventAt,
    lastUpdatedAt: ledger.lastUpdatedAt,
    sessions: Object.fromEntries(
      Object.entries(ledger.sessions).map(([id, session]) => [
        id,
        {
          ...session,
          ...(session.byModel
            ? { byModel: cloneModelSlices(session.byModel) }
            : {}),
          ...(session.byProvider
            ? { byProvider: cloneProviderSlices(session.byProvider) }
            : {}),
        },
      ]),
    ),
    daily: Object.fromEntries(
      Object.entries(ledger.daily).map(([day, record]) => [
        day,
        { ...record, byProvider: { ...record.byProvider } },
      ]),
    ),
    ...(ledger.archived
      ? {
          archived: Object.fromEntries(
            Object.entries(ledger.archived).map(([providerId, record]) => [
              providerId,
              { ...record },
            ]),
          ),
        }
      : {}),
  };
}

/**
 * A reported currency, trimmed and upper-cased so "usd" and "USD" are one
 * currency. `null` means the source did not say, which every consumer reads as
 * USD — that is what the "$" figures on the stats page have always assumed.
 */
export function normalizeCostCurrency(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.toUpperCase() : null;
}

/**
 * Currency for comparability checks: unspecified (`null`) and explicit `"USD"`
 * are the same currency, whereas non-USD units (`"EUR"`, `"CREDITS"`) stay
 * distinct so they are never mixed into a single dollar figure.
 */
export function effectiveCostCurrency(value: unknown): string {
  return normalizeCostCurrency(value) ?? "USD";
}

/** A reported effort, or undefined when there is none to record. */
function normalizeEffort(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.trim() || undefined;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function asNonNegativeInt(value: unknown): number | null {
  if (!isFiniteNumber(value) || value < 0) return null;
  return Math.floor(value);
}

function parseModelSlice(value: unknown): UsageModelSlice | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<UsageModelSlice>;
  const cacheWriteTokens = asNonNegativeInt(raw.cacheWriteTokens);
  return {
    modelId: typeof raw.modelId === "string" ? raw.modelId : null,
    modelName: typeof raw.modelName === "string" ? raw.modelName : null,
    inputTokens: asNonNegativeInt(raw.inputTokens) ?? 0,
    outputTokens: asNonNegativeInt(raw.outputTokens) ?? 0,
    cacheTokens: asNonNegativeInt(raw.cacheTokens) ?? 0,
    ...(cacheWriteTokens != null && cacheWriteTokens > 0
      ? { cacheWriteTokens }
      : {}),
    totalTokens: asNonNegativeInt(raw.totalTokens) ?? 0,
    costUsd: isFiniteNumber(raw.costUsd) ? raw.costUsd : null,
    costCurrency: normalizeCostCurrency(raw.costCurrency),
    turns: asNonNegativeInt(raw.turns) ?? 0,
  };
}

function parseModelSliceMap(
  rawMap: unknown,
): Record<string, UsageModelSlice> | undefined {
  if (!rawMap || typeof rawMap !== "object") return undefined;
  const entries: [string, UsageModelSlice][] = [];
  for (const [key, slice] of Object.entries(rawMap)) {
    if (!key) continue;
    const parsed = parseModelSlice(slice);
    if (parsed) entries.push([key, parsed]);
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function parseProviderSlice(value: unknown): UsageProviderSlice | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<UsageProviderSlice>;
  const cacheWriteTokens = asNonNegativeInt(raw.cacheWriteTokens);
  const byModel = parseModelSliceMap(raw.byModel);
  return {
    modelId: typeof raw.modelId === "string" ? raw.modelId : null,
    modelName: typeof raw.modelName === "string" ? raw.modelName : null,
    inputTokens: asNonNegativeInt(raw.inputTokens) ?? 0,
    outputTokens: asNonNegativeInt(raw.outputTokens) ?? 0,
    cacheTokens: asNonNegativeInt(raw.cacheTokens) ?? 0,
    ...(cacheWriteTokens != null && cacheWriteTokens > 0
      ? { cacheWriteTokens }
      : {}),
    totalTokens: asNonNegativeInt(raw.totalTokens) ?? 0,
    costUsd: isFiniteNumber(raw.costUsd) ? raw.costUsd : null,
    costCurrency: normalizeCostCurrency(raw.costCurrency),
    turns: asNonNegativeInt(raw.turns) ?? 0,
    ...(byModel ? { byModel } : {}),
  };
}

function parseSessionRecord(value: unknown): UsageSessionRecord | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<UsageSessionRecord>;
  if (typeof raw.providerId !== "string" || !raw.providerId) return null;
  const createdAt = asNonNegativeInt(raw.createdAt) ?? 0;
  const lastActivityAt = asNonNegativeInt(raw.lastActivityAt) ?? createdAt;
  const effort = normalizeEffort(raw.effort);
  const cacheWriteTokens = asNonNegativeInt(raw.cacheWriteTokens);
  const byModel = parseModelSliceMap(raw.byModel);
  const byProviderEntries: [string, UsageProviderSlice][] = [];
  if (raw.byProvider && typeof raw.byProvider === "object") {
    for (const [providerId, slice] of Object.entries(raw.byProvider)) {
      if (!providerId) continue;
      const parsedSlice = parseProviderSlice(slice);
      if (parsedSlice) byProviderEntries.push([providerId, parsedSlice]);
    }
  }
  const reconciledActivityAt = asNonNegativeInt(raw.reconciledActivityAt);
  return {
    providerId: raw.providerId,
    ...(raw.origin === "benchmark" || raw.origin === "subagent"
      ? { origin: raw.origin }
      : {}),
    modelId: typeof raw.modelId === "string" ? raw.modelId : null,
    modelName: typeof raw.modelName === "string" ? raw.modelName : null,
    ...(effort ? { effort } : {}),
    createdAt,
    lastActivityAt,
    messageCount: asNonNegativeInt(raw.messageCount) ?? 0,
    started: raw.started === true,
    inputTokens: asNonNegativeInt(raw.inputTokens) ?? 0,
    outputTokens: asNonNegativeInt(raw.outputTokens) ?? 0,
    cacheTokens: asNonNegativeInt(raw.cacheTokens) ?? 0,
    ...(cacheWriteTokens != null && cacheWriteTokens > 0
      ? { cacheWriteTokens }
      : {}),
    totalTokens: asNonNegativeInt(raw.totalTokens) ?? 0,
    costUsd: isFiniteNumber(raw.costUsd) ? raw.costUsd : null,
    costCurrency: normalizeCostCurrency(raw.costCurrency),
    turns: asNonNegativeInt(raw.turns) ?? 0,
    workedMs: asNonNegativeInt(raw.workedMs) ?? 0,
    ...(byModel ? { byModel } : {}),
    ...(byProviderEntries.length > 0
      ? { byProvider: Object.fromEntries(byProviderEntries) }
      : {}),
    ...(reconciledActivityAt != null ? { reconciledActivityAt } : {}),
  };
}

function parseDailyRecord(value: unknown): UsageDailyRecord | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<UsageDailyRecord>;
  const byProvider: Record<string, number> = {};
  if (raw.byProvider && typeof raw.byProvider === "object") {
    for (const [providerId, tokens] of Object.entries(raw.byProvider)) {
      const amount = asNonNegativeInt(tokens);
      if (amount != null) byProvider[providerId] = amount;
    }
  }
  return {
    totalTokens: asNonNegativeInt(raw.totalTokens) ?? 0,
    inputTokens: asNonNegativeInt(raw.inputTokens) ?? 0,
    outputTokens: asNonNegativeInt(raw.outputTokens) ?? 0,
    cacheTokens: asNonNegativeInt(raw.cacheTokens) ?? 0,
    byProvider,
  };
}

function parseArchivedRecord(value: unknown): UsageArchivedRecord | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<UsageArchivedRecord>;
  return {
    sessions: asNonNegativeInt(raw.sessions) ?? 0,
    chatsStarted: asNonNegativeInt(raw.chatsStarted) ?? 0,
    messageCount: asNonNegativeInt(raw.messageCount) ?? 0,
    turns: asNonNegativeInt(raw.turns) ?? 0,
    inputTokens: asNonNegativeInt(raw.inputTokens) ?? 0,
    outputTokens: asNonNegativeInt(raw.outputTokens) ?? 0,
    cacheTokens: asNonNegativeInt(raw.cacheTokens) ?? 0,
    totalTokens: asNonNegativeInt(raw.totalTokens) ?? 0,
    costUsd: isFiniteNumber(raw.costUsd) ? raw.costUsd : null,
    costCurrency: normalizeCostCurrency(raw.costCurrency),
    ...(raw.hasMissingCost === true ? { hasMissingCost: true } : {}),
    workedMs: asNonNegativeInt(raw.workedMs) ?? 0,
    activeDays: asNonNegativeInt(raw.activeDays) ?? 0,
  };
}

/**
 * Earlier builds pruned zero-token historical chats into `archived` after 90
 * days, and later session syncs re-added every one of those chats from
 * `agent-host.db`. Drop a legacy archived aggregate that carries no token,
 * turn, cost, or worked-time data once its provider already holds at least
 * that many zero-token non-benchmark sessions in `sessions`.
 */
function filterDuplicateEmptyArchived(
  sessions: Record<string, UsageSessionRecord>,
  archivedEntries: [string, UsageArchivedRecord][],
): [string, UsageArchivedRecord][] {
  if (archivedEntries.length === 0) return archivedEntries;
  const zeroTokenSessionsByProvider = new Map<string, number>();
  for (const session of Object.values(sessions)) {
    if (session.origin === "benchmark" || session.totalTokens > 0) continue;
    zeroTokenSessionsByProvider.set(
      session.providerId,
      (zeroTokenSessionsByProvider.get(session.providerId) ?? 0) + 1,
    );
  }
  return archivedEntries.filter(([providerId, record]) => {
    const isEmptyMetadataOnly =
      record.totalTokens === 0 &&
      record.turns === 0 &&
      record.costUsd == null &&
      record.workedMs === 0;
    if (!isEmptyMetadataOnly || record.sessions <= 0) return true;
    return (zeroTokenSessionsByProvider.get(providerId) ?? 0) < record.sessions;
  });
}

function parseLedger(raw: unknown): UsageLedger | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<UsageLedger> & { version?: number };
  if (parsed.version !== USAGE_LEDGER_VERSION) return null;

  const sessions: Record<string, UsageSessionRecord> = {};
  if (parsed.sessions && typeof parsed.sessions === "object") {
    for (const [id, record] of Object.entries(parsed.sessions)) {
      const session = parseSessionRecord(record);
      if (session) sessions[id] = session;
    }
  }

  const daily: Record<string, UsageDailyRecord> = {};
  if (parsed.daily && typeof parsed.daily === "object") {
    for (const [day, record] of Object.entries(parsed.daily)) {
      const dailyRecord = parseDailyRecord(record);
      if (dailyRecord) daily[day] = dailyRecord;
    }
  }

  const rawArchivedEntries: [string, UsageArchivedRecord][] = [];
  if (parsed.archived && typeof parsed.archived === "object") {
    for (const [providerId, record] of Object.entries(parsed.archived)) {
      const archivedRecord = parseArchivedRecord(record);
      if (archivedRecord) rawArchivedEntries.push([providerId, archivedRecord]);
    }
  }
  const archivedEntries = filterDuplicateEmptyArchived(
    sessions,
    rawArchivedEntries,
  );

  return {
    version: USAGE_LEDGER_VERSION,
    firstEventAt: asNonNegativeInt(parsed.firstEventAt),
    lastUpdatedAt: asNonNegativeInt(parsed.lastUpdatedAt),
    sessions,
    daily,
    ...(archivedEntries.length > 0
      ? { archived: Object.fromEntries(archivedEntries) }
      : {}),
  };
}

function readLedger(): UsageLedger {
  if (nativeReady) return cachedLedger ?? EMPTY_LEDGER;
  if (typeof window === "undefined") {
    return cloneLedger(EMPTY_LEDGER);
  }
  // A debounced write is still pending, so the in-memory ledger is newer than
  // whatever localStorage holds.
  if (pendingWrite && cachedLedger) {
    return cachedLedger;
  }
  try {
    const stored = window.localStorage.getItem(USAGE_LEDGER_STORAGE_KEY);
    if (stored === cachedSerialized && cachedLedger) {
      return cachedLedger;
    }
    if (!stored) {
      cachedSerialized = stored;
      cachedLedger = cloneLedger(EMPTY_LEDGER);
      cachedLedgerObserved = false;
      cachedSessionCount = 0;
      return cachedLedger;
    }
    const parsed = parseLedger(JSON.parse(stored) as unknown);
    cachedSerialized = stored;
    cachedLedger = parsed ? parsed : cloneLedger(EMPTY_LEDGER);
    cachedLedgerObserved = false;
    cachedSessionCount = Object.keys(cachedLedger.sessions).length;
    return cachedLedger;
  } catch {
    cachedLedger = cloneLedger(EMPTY_LEDGER);
    cachedLedgerObserved = false;
    cachedSessionCount = 0;
    cachedSerialized = null;
    return cachedLedger;
  }
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** Keep full multi-year session and daily history intact across flushes. */
function pruneLedger(ledger: UsageLedger, _now: number): UsageLedger {
  return ledger;
}

function warnAboutStorageFailureOnce(error: unknown): void {
  if (storageWriteWarned) return;
  storageWriteWarned = true;
  console.warn(
    "Usage stats could not be saved; they will stay in memory only for this run:",
    error,
  );
}

function installFlushListeners(): void {
  if (removeFlushListeners || typeof window === "undefined") return;
  const flushOnHide = () => {
    flushUsageLedger();
  };
  const flushOnVisibilityChange = () => {
    if (document.visibilityState === "hidden") flushUsageLedger();
  };
  window.addEventListener("pagehide", flushOnHide);
  window.addEventListener("beforeunload", flushOnHide);
  document.addEventListener("visibilitychange", flushOnVisibilityChange);
  removeFlushListeners = () => {
    window.removeEventListener("pagehide", flushOnHide);
    window.removeEventListener("beforeunload", flushOnHide);
    document.removeEventListener("visibilitychange", flushOnVisibilityChange);
  };
}

/** Persists a pending ledger change immediately. */
export function flushUsageLedger(): void {
  if (writeTimer != null) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (!pendingWrite || typeof window === "undefined") return;
  if (!cachedLedger) throw new Error("Cannot save an unloaded usage ledger");
  const pruned = pruneLedger(cachedLedger, Date.now());
  cachedLedger = pruned;
  cachedLedgerObserved = true;
  cachedSessionCount = Object.keys(pruned.sessions).length;
  if (nativeReady) {
    ledgerDocument.write(pruned);
    const write = ++nativeWritesStarted;
    if (pendingWrite === "local") lastLocalWrite = write;
    pendingWrite = null;
    void ledgerDocument.flush().then(() => {
      nativeWritesCompleted = write;
    }, warnAboutStorageFailureOnce);
    return;
  }
  try {
    const serialized = JSON.stringify(pruned);
    window.localStorage.setItem(USAGE_LEDGER_STORAGE_KEY, serialized);
    cachedSerialized = serialized;
    pendingWrite = null;
  } catch (error) {
    // Keep `pendingWrite` set: reads then keep returning the in-memory ledger
    // instead of rolling back to the stored copy, and the next mutation
    // retries the write.
    warnAboutStorageFailureOnce(error);
  }
}

function ledgerWriteDebounceMs(): number {
  return cachedSessionCount > LARGE_LEDGER_SESSION_THRESHOLD
    ? LARGE_LEDGER_WRITE_DEBOUNCE_MS
    : LEDGER_WRITE_DEBOUNCE_MS;
}

/** Arms the flush of a pending write, unless one is already armed. */
function scheduleLedgerFlush(): void {
  installFlushListeners();
  if (writeTimer == null) {
    writeTimer = setTimeout(() => {
      writeTimer = null;
      flushUsageLedger();
    }, ledgerWriteDebounceMs());
  }
}

function writeLedger(next: UsageLedger): void {
  const stamped: UsageLedger = {
    ...next,
    lastUpdatedAt: Date.now(),
  };
  cachedLedger = stamped;
  cachedLedgerObserved = false;
  if (typeof window === "undefined") {
    notifyListeners();
    return;
  }
  pendingWrite = "local";
  scheduleLedgerFlush();
  window.dispatchEvent(new Event(USAGE_LEDGER_CHANGED_EVENT));
}

/**
 * A copy of the ledger for one mutation to write into.
 *
 * Every mutator replaces the session and day records it changes rather than
 * editing them (`recordSessionTokens`, `addSessionWorkedMs`, `addDailyTokens`,
 * `sessionFromSource` all build new ones), so copying the two maps they write
 * into is enough; the untouched records are shared with the previous ledger,
 * which nothing edits either. When no external reader or flush has observed
 * `cachedLedger` since the last copy, its maps are already private to this
 * module and can be mutated without spreading tens of thousands of keys per
 * background token update.
 */
function draftLedger(ledger: UsageLedger): UsageLedger {
  if (ledger === cachedLedger && !cachedLedgerObserved) {
    return { ...ledger };
  }
  return {
    ...ledger,
    sessions: { ...ledger.sessions },
    daily: { ...ledger.daily },
  };
}

function mutateLedger(mutator: (draft: UsageLedger) => void): void {
  const draft = draftLedger(readLedger());
  mutator(draft);
  writeLedger(draft);
}

function touchFirstEvent(ledger: UsageLedger, timestamp: number): void {
  if (!ledger.firstEventAt || timestamp < ledger.firstEventAt) {
    ledger.firstEventAt = timestamp;
  }
}

function addDailyTokens(
  ledger: UsageLedger,
  day: string,
  delta: {
    totalTokens?: number;
    inputTokens?: number;
    outputTokens?: number;
    cacheTokens?: number;
    providerId?: string;
  },
): void {
  const current = ledger.daily[day] ?? emptyDailyRecord();
  const providerId = delta.providerId;
  const totalDelta = delta.totalTokens ?? 0;
  ledger.daily[day] = {
    totalTokens: current.totalTokens + totalDelta,
    inputTokens: current.inputTokens + (delta.inputTokens ?? 0),
    outputTokens: current.outputTokens + (delta.outputTokens ?? 0),
    cacheTokens: current.cacheTokens + (delta.cacheTokens ?? 0),
    byProvider: {
      ...current.byProvider,
      ...(providerId && totalDelta
        ? {
            [providerId]: (current.byProvider[providerId] ?? 0) + totalDelta,
          }
        : {}),
    },
  };
}

function emptyProviderSlice(
  modelId: string | null = null,
  modelName: string | null = null,
): UsageProviderSlice {
  return {
    modelId,
    modelName,
    inputTokens: 0,
    outputTokens: 0,
    cacheTokens: 0,
    totalTokens: 0,
    costUsd: null,
    costCurrency: null,
    turns: 0,
  };
}

function sessionHasRecordedUsage(session: UsageSessionRecord): boolean {
  return (
    session.totalTokens > 0 || session.turns > 0 || session.costUsd != null
  );
}

function modelSliceKey(
  providerId: string,
  modelId: string | null,
  modelName: string | null,
  at?: number,
): string | null {
  return (
    resolveUsageModel({ providerId, modelId, modelName, at })?.key ??
    modelId ??
    modelName
  );
}

function modelSliceFromSession(session: UsageSessionRecord): UsageModelSlice {
  return {
    modelId: session.modelId,
    modelName: session.modelName,
    inputTokens: session.inputTokens,
    outputTokens: session.outputTokens,
    cacheTokens: session.cacheTokens,
    ...(session.cacheWriteTokens
      ? { cacheWriteTokens: session.cacheWriteTokens }
      : {}),
    totalTokens: session.totalTokens,
    costUsd: session.costUsd,
    costCurrency: session.costCurrency,
    turns: session.turns,
  };
}

function sliceFromSession(session: UsageSessionRecord): UsageProviderSlice {
  return {
    modelId: session.modelId,
    modelName: session.modelName,
    inputTokens: session.inputTokens,
    outputTokens: session.outputTokens,
    cacheTokens: session.cacheTokens,
    ...(session.cacheWriteTokens
      ? { cacheWriteTokens: session.cacheWriteTokens }
      : {}),
    totalTokens: session.totalTokens,
    costUsd: session.costUsd,
    costCurrency: session.costCurrency,
    turns: session.turns,
    ...(session.byModel ? { byModel: cloneModelSlices(session.byModel) } : {}),
  };
}

function summarizeSliceCosts(byProvider: Record<string, UsageProviderSlice>): {
  costUsd: number | null;
  costCurrency: string | null;
} {
  let sum = 0;
  let hasKnown = false;
  const currencies = new Set<string>();
  for (const slice of Object.values(byProvider)) {
    if (slice.costUsd != null) {
      sum += slice.costUsd;
      hasKnown = true;
      currencies.add(effectiveCostCurrency(slice.costCurrency));
    }
  }
  if (!hasKnown || currencies.size > 1) {
    return { costUsd: null, costCurrency: null };
  }
  return { costUsd: sum, costCurrency: [...currencies][0] ?? null };
}

function sessionFromSource(
  existing: UsageSessionRecord | undefined,
  source: UsageSessionSource,
): UsageSessionRecord {
  const createdAt =
    parseTimestamp(source.createdAt) ?? existing?.createdAt ?? Date.now();
  const lastActivityAt =
    parseTimestamp(source.lastMessageAt) ??
    parseTimestamp(source.updatedAt) ??
    existing?.lastActivityAt ??
    createdAt;
  const effort = normalizeEffort(source.effort) ?? existing?.effort;
  const nextProviderId =
    source.providerId || existing?.providerId || DEFAULT_HARNESS_ID;
  const nextModelId = source.modelId ?? existing?.modelId ?? null;
  const nextModelName = source.modelName ?? existing?.modelName ?? null;
  let byProvider = existing?.byProvider;
  let byModel = existing?.byModel;
  if (
    existing &&
    nextProviderId !== existing.providerId &&
    sessionHasRecordedUsage(existing) &&
    !byProvider
  ) {
    byProvider = { [existing.providerId]: sliceFromSession(existing) };
    byModel = undefined;
  } else if (
    existing &&
    nextProviderId === existing.providerId &&
    sessionHasRecordedUsage(existing) &&
    !byProvider &&
    !byModel
  ) {
    const prevKey = modelSliceKey(
      existing.providerId,
      existing.modelId,
      existing.modelName,
      existing.lastActivityAt || existing.createdAt,
    );
    const nextKey = modelSliceKey(
      nextProviderId,
      nextModelId,
      nextModelName,
      lastActivityAt || createdAt,
    );
    if (prevKey && nextKey && prevKey !== nextKey) {
      byModel = { [prevKey]: modelSliceFromSession(existing) };
    }
  }
  const base = existing ?? emptySessionRecord();
  const nextRecord: UsageSessionRecord = {
    ...base,
    providerId: nextProviderId,
    modelId: nextModelId,
    modelName: nextModelName,
    ...(effort ? { effort } : {}),
    createdAt:
      existing?.createdAt && existing.createdAt > 0
        ? existing.createdAt
        : createdAt,
    lastActivityAt: Math.max(existing?.lastActivityAt ?? 0, lastActivityAt),
    messageCount: Math.max(existing?.messageCount ?? 0, source.messageCount),
    started:
      (existing?.started ?? false) ||
      source.started === true ||
      source.messageCount > 0,
  };
  if (byModel) {
    nextRecord.byModel = byModel;
  } else {
    delete nextRecord.byModel;
  }
  if (byProvider) {
    nextRecord.byProvider = byProvider;
  } else {
    delete nextRecord.byProvider;
  }
  return nextRecord;
}

export function getUsageLedger(): UsageLedger {
  const ledger = readLedger();
  if (ledger === cachedLedger) {
    cachedLedgerObserved = true;
  }
  return ledger;
}

function sameModelSlices(
  left: Record<string, UsageModelSlice> | undefined,
  right: Record<string, UsageModelSlice> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((modelKey) => {
    const a = left[modelKey];
    const b = right[modelKey];
    if (!a || !b) return false;
    return (
      a.modelId === b.modelId &&
      a.modelName === b.modelName &&
      a.inputTokens === b.inputTokens &&
      a.outputTokens === b.outputTokens &&
      a.cacheTokens === b.cacheTokens &&
      a.cacheWriteTokens === b.cacheWriteTokens &&
      a.totalTokens === b.totalTokens &&
      Object.is(a.costUsd, b.costUsd) &&
      a.costCurrency === b.costCurrency &&
      a.turns === b.turns
    );
  });
}

function sameProviderSlices(
  left: Record<string, UsageProviderSlice> | undefined,
  right: Record<string, UsageProviderSlice> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((providerId) => {
    const a = left[providerId];
    const b = right[providerId];
    if (!a || !b) return false;
    return (
      a.modelId === b.modelId &&
      a.modelName === b.modelName &&
      a.inputTokens === b.inputTokens &&
      a.outputTokens === b.outputTokens &&
      a.cacheTokens === b.cacheTokens &&
      a.cacheWriteTokens === b.cacheWriteTokens &&
      a.totalTokens === b.totalTokens &&
      Object.is(a.costUsd, b.costUsd) &&
      a.costCurrency === b.costCurrency &&
      a.turns === b.turns &&
      sameModelSlices(a.byModel, b.byModel)
    );
  });
}

function sameSessionRecord(
  left: UsageSessionRecord,
  right: UsageSessionRecord,
): boolean {
  const leftFields = left as unknown as Record<string, unknown>;
  const rightFields = right as unknown as Record<string, unknown>;
  const keys = Object.keys(leftFields);
  if (keys.length !== Object.keys(rightFields).length) return false;
  return keys.every((key) => {
    if (key === "byProvider") {
      return sameProviderSlices(left.byProvider, right.byProvider);
    }
    if (key === "byModel") {
      return sameModelSlices(left.byModel, right.byModel);
    }
    return Object.is(leftFields[key], rightFields[key]);
  });
}

export function syncUsageSessions(
  sources: readonly UsageSessionSource[],
): void {
  if (sources.length === 0) return;
  // The stats page syncs the whole session list whenever it changes, and a
  // streaming reply changes it every second. Most of those passes find every
  // record already as it would be written, and writing anyway re-stamped and
  // re-saved the ledger (half a megabyte) for nothing.
  const ledger = readLedger();
  const changed = new Map<string, UsageSessionRecord>();
  let firstEventAt = ledger.firstEventAt;
  for (const source of sources) {
    const existing = changed.get(source.id) ?? ledger.sessions[source.id];
    const next = sessionFromSource(existing, source);
    if (!existing || !sameSessionRecord(existing, next)) {
      changed.set(source.id, next);
    }
    if (
      next.createdAt > 0 &&
      (!firstEventAt || next.createdAt < firstEventAt)
    ) {
      firstEventAt = next.createdAt;
    }
  }
  if (changed.size === 0 && firstEventAt === ledger.firstEventAt) return;
  mutateLedger((draft) => {
    for (const [id, next] of changed) {
      if (!Object.hasOwn(draft.sessions, id)) {
        cachedSessionCount += 1;
      }
      draft.sessions[id] = next;
    }
    if (draft.archived) {
      const remaining = filterDuplicateEmptyArchived(
        draft.sessions,
        Object.entries(draft.archived),
      );
      if (remaining.length === 0) {
        delete draft.archived;
      } else if (remaining.length !== Object.keys(draft.archived).length) {
        draft.archived = Object.fromEntries(remaining);
      }
    }
    if (firstEventAt) touchFirstEvent(draft, firstEventAt);
  });
}

export function recordSessionTokens(
  sessionId: string,
  snapshot: UsageTokenSnapshot,
  meta?: Partial<
    Pick<UsageSessionSource, "providerId" | "modelId" | "modelName" | "effort">
  >,
  now = Date.now(),
): void {
  mutateLedger((ledger) => {
    applySessionTokens(ledger, sessionId, snapshot, meta, now);
  });
}

function applyCostUpdate(
  currentCost: number | null,
  currentCurrency: string | null,
  snapshotCost: number | null,
  snapshotCurrency: string | null | undefined,
  add: boolean,
): { costUsd: number | null; costCurrency: string | null } {
  const incomingCurrency =
    snapshotCurrency === undefined
      ? currentCurrency
      : normalizeCostCurrency(snapshotCurrency);
  const effectiveIncoming = effectiveCostCurrency(incomingCurrency);
  const effectiveCurrent = effectiveCostCurrency(currentCurrency);
  const mixesCurrencies =
    currentCost != null && effectiveIncoming !== effectiveCurrent;
  const costUsd =
    add && !mixesCurrencies
      ? (currentCost ?? 0) + (snapshotCost ?? 0)
      : snapshotCost;
  const costCurrency = mixesCurrencies
    ? incomingCurrency
    : (incomingCurrency ?? currentCurrency);
  return { costUsd, costCurrency };
}

function emptyModelSlice(
  modelId: string | null = null,
  modelName: string | null = null,
): UsageModelSlice {
  return {
    modelId,
    modelName,
    inputTokens: 0,
    outputTokens: 0,
    cacheTokens: 0,
    totalTokens: 0,
    costUsd: null,
    costCurrency: null,
    turns: 0,
  };
}

function summarizeModelSliceCosts(byModel: Record<string, UsageModelSlice>): {
  costUsd: number | null;
  costCurrency: string | null;
} {
  let sum = 0;
  let hasKnown = false;
  const currencies = new Set<string>();
  for (const slice of Object.values(byModel)) {
    if (slice.costUsd != null) {
      sum += slice.costUsd;
      hasKnown = true;
      currencies.add(effectiveCostCurrency(slice.costCurrency));
    }
  }
  if (!hasKnown || currencies.size > 1) {
    return { costUsd: null, costCurrency: null };
  }
  return { costUsd: sum, costCurrency: [...currencies][0] ?? null };
}

function applySessionTokens(
  ledger: UsageLedger,
  sessionId: string,
  snapshot: UsageTokenSnapshot,
  meta?: Partial<
    Pick<UsageSessionSource, "providerId" | "modelId" | "modelName" | "effort">
  >,
  now = Date.now(),
): void {
  const current = ledger.sessions[sessionId] ?? emptySessionRecord();
  const next: UsageSessionRecord = {
    ...current,
    ...(current.byModel ? { byModel: cloneModelSlices(current.byModel) } : {}),
    ...(current.byProvider
      ? { byProvider: cloneProviderSlices(current.byProvider) }
      : {}),
  };
  if (
    meta?.providerId &&
    meta.providerId !== current.providerId &&
    sessionHasRecordedUsage(current) &&
    !next.byProvider
  ) {
    next.byProvider = { [current.providerId]: sliceFromSession(current) };
    delete next.byModel;
  } else if (
    (!meta?.providerId || meta.providerId === current.providerId) &&
    meta?.modelId !== undefined &&
    sessionHasRecordedUsage(current) &&
    !next.byProvider &&
    !next.byModel
  ) {
    const prevKey = modelSliceKey(
      current.providerId,
      current.modelId,
      current.modelName,
      current.lastActivityAt || current.createdAt,
    );
    const nextKey = modelSliceKey(
      current.providerId,
      meta.modelId,
      meta.modelName ?? current.modelName,
      now,
    );
    if (prevKey && nextKey && prevKey !== nextKey) {
      next.byModel = { [prevKey]: modelSliceFromSession(current) };
    }
  }
  if (meta?.providerId) next.providerId = meta.providerId;
  if (meta?.modelId !== undefined) next.modelId = meta.modelId;
  if (meta?.modelName !== undefined) next.modelName = meta.modelName;
  const effort = normalizeEffort(meta?.effort);
  if (effort) next.effort = effort;
  if (next.createdAt <= 0) next.createdAt = now;
  next.lastActivityAt = Math.max(next.lastActivityAt, now);
  next.started = true;

  const previousInput = next.inputTokens;
  const previousOutput = next.outputTokens;
  const previousCache = next.cacheTokens;
  const previousCacheWrite = next.cacheWriteTokens ?? 0;
  const previousTotal = next.totalTokens;
  const previousTurns = next.turns;
  const add =
    snapshot.mode === "add" ||
    (snapshot.mode !== "replace" &&
      ((snapshot.turnsDelta ?? 0) > 0 ||
        (snapshot.inputTokens != null &&
          snapshot.outputTokens != null &&
          (snapshot.inputTokens < next.inputTokens ||
            snapshot.outputTokens < next.outputTokens))));

  if (snapshot.inputTokens !== undefined) {
    next.inputTokens = add
      ? next.inputTokens + snapshot.inputTokens
      : Math.max(next.inputTokens, snapshot.inputTokens);
  }
  if (snapshot.outputTokens !== undefined) {
    next.outputTokens = add
      ? next.outputTokens + snapshot.outputTokens
      : Math.max(next.outputTokens, snapshot.outputTokens);
  }
  if (snapshot.cacheTokens !== undefined) {
    next.cacheTokens = add
      ? next.cacheTokens + snapshot.cacheTokens
      : Math.max(next.cacheTokens, snapshot.cacheTokens);
  }
  if (snapshot.cacheWriteTokens !== undefined) {
    const updatedCw = add
      ? previousCacheWrite + snapshot.cacheWriteTokens
      : Math.max(previousCacheWrite, snapshot.cacheWriteTokens);
    if (updatedCw > 0) {
      next.cacheWriteTokens = updatedCw;
    }
  }

  if (add) {
    if (snapshot.totalTokens != null) {
      next.totalTokens += snapshot.totalTokens;
    } else if (
      snapshot.inputTokens !== undefined ||
      snapshot.outputTokens !== undefined ||
      snapshot.cacheTokens !== undefined
    ) {
      next.totalTokens =
        next.inputTokens + next.outputTokens + next.cacheTokens;
    }
  } else {
    const inferredTotal =
      snapshot.totalTokens ??
      (snapshot.inputTokens !== undefined || snapshot.outputTokens !== undefined
        ? next.inputTokens + next.outputTokens + next.cacheTokens
        : undefined);
    if (inferredTotal !== undefined) {
      next.totalTokens = Math.max(next.totalTokens, inferredTotal);
    }
  }

  if (snapshot.turnsDelta) {
    next.turns += Math.max(0, snapshot.turnsDelta);
  }

  const deltaInput = Math.max(0, next.inputTokens - previousInput);
  const deltaOutput = Math.max(0, next.outputTokens - previousOutput);
  const deltaCache = Math.max(0, next.cacheTokens - previousCache);
  const deltaCacheWrite = Math.max(
    0,
    (next.cacheWriteTokens ?? 0) - previousCacheWrite,
  );
  const deltaTotal = Math.max(0, next.totalTokens - previousTotal);
  const deltaTurns = Math.max(0, next.turns - previousTurns);

  if (next.byProvider) {
    const activeSlice =
      next.byProvider[next.providerId] ??
      emptyProviderSlice(next.modelId, next.modelName);
    const updatedCw = (activeSlice.cacheWriteTokens ?? 0) + deltaCacheWrite;
    const updatedSlice: UsageProviderSlice = {
      ...activeSlice,
      modelId: next.modelId ?? activeSlice.modelId,
      modelName: next.modelName ?? activeSlice.modelName,
      inputTokens: activeSlice.inputTokens + deltaInput,
      outputTokens: activeSlice.outputTokens + deltaOutput,
      cacheTokens: activeSlice.cacheTokens + deltaCache,
      ...(updatedCw > 0 ? { cacheWriteTokens: updatedCw } : {}),
      totalTokens: activeSlice.totalTokens + deltaTotal,
      turns: activeSlice.turns + deltaTurns,
    };
    if (snapshot.costUsd !== undefined) {
      const updatedCost = applyCostUpdate(
        activeSlice.costUsd,
        activeSlice.costCurrency,
        snapshot.costUsd,
        snapshot.costCurrency,
        add,
      );
      updatedSlice.costUsd = updatedCost.costUsd;
      updatedSlice.costCurrency = updatedCost.costCurrency;
    }
    if (updatedSlice.byModel) {
      const mKey = modelSliceKey(
        next.providerId,
        next.modelId,
        next.modelName,
        now,
      );
      if (mKey) {
        const prevModel =
          updatedSlice.byModel[mKey] ??
          emptyModelSlice(next.modelId, next.modelName);
        const mCw = (prevModel.cacheWriteTokens ?? 0) + deltaCacheWrite;
        const nextModel: UsageModelSlice = {
          ...prevModel,
          modelId: next.modelId ?? prevModel.modelId,
          modelName: next.modelName ?? prevModel.modelName,
          inputTokens: prevModel.inputTokens + deltaInput,
          outputTokens: prevModel.outputTokens + deltaOutput,
          cacheTokens: prevModel.cacheTokens + deltaCache,
          ...(mCw > 0 ? { cacheWriteTokens: mCw } : {}),
          totalTokens: prevModel.totalTokens + deltaTotal,
          turns: prevModel.turns + deltaTurns,
        };
        if (snapshot.costUsd !== undefined && add) {
          const updatedCost = applyCostUpdate(
            prevModel.costUsd,
            prevModel.costCurrency,
            snapshot.costUsd,
            snapshot.costCurrency,
            true,
          );
          nextModel.costUsd = updatedCost.costUsd;
          nextModel.costCurrency = updatedCost.costCurrency;
        }
        updatedSlice.byModel = { ...updatedSlice.byModel, [mKey]: nextModel };
      }
    }
    next.byProvider[next.providerId] = updatedSlice;
    const combinedCost = summarizeSliceCosts(next.byProvider);
    next.costUsd = combinedCost.costUsd;
    next.costCurrency = combinedCost.costCurrency;
  } else if (next.byModel) {
    const mKey = modelSliceKey(
      next.providerId,
      next.modelId,
      next.modelName,
      now,
    );
    if (mKey) {
      const prevModel =
        next.byModel[mKey] ?? emptyModelSlice(next.modelId, next.modelName);
      const mCw = (prevModel.cacheWriteTokens ?? 0) + deltaCacheWrite;
      const nextModel: UsageModelSlice = {
        ...prevModel,
        modelId: next.modelId ?? prevModel.modelId,
        modelName: next.modelName ?? prevModel.modelName,
        inputTokens: prevModel.inputTokens + deltaInput,
        outputTokens: prevModel.outputTokens + deltaOutput,
        cacheTokens: prevModel.cacheTokens + deltaCache,
        ...(mCw > 0 ? { cacheWriteTokens: mCw } : {}),
        totalTokens: prevModel.totalTokens + deltaTotal,
        turns: prevModel.turns + deltaTurns,
      };
      if (snapshot.costUsd !== undefined) {
        const updatedCost = applyCostUpdate(
          prevModel.costUsd,
          prevModel.costCurrency,
          snapshot.costUsd,
          snapshot.costCurrency,
          add,
        );
        nextModel.costUsd = updatedCost.costUsd;
        nextModel.costCurrency = updatedCost.costCurrency;
      }
      next.byModel = { ...next.byModel, [mKey]: nextModel };
      const combinedCost = summarizeModelSliceCosts(next.byModel);
      next.costUsd = combinedCost.costUsd;
      next.costCurrency = combinedCost.costCurrency;
    }
  } else if (snapshot.costUsd !== undefined) {
    const updatedCost = applyCostUpdate(
      next.costUsd,
      next.costCurrency,
      snapshot.costUsd,
      snapshot.costCurrency,
      add,
    );
    next.costUsd = updatedCost.costUsd;
    next.costCurrency = updatedCost.costCurrency;
  }

  if (!Object.hasOwn(ledger.sessions, sessionId)) {
    cachedSessionCount += 1;
  }
  ledger.sessions[sessionId] = next;
  touchFirstEvent(ledger, next.createdAt || now);

  addDailyTokens(ledger, formatLocalDay(new Date(now)), {
    inputTokens: deltaInput,
    outputTokens: deltaOutput,
    cacheTokens: deltaCache,
    totalTokens: deltaTotal,
    providerId: next.providerId,
  });
}

export type BenchmarkUsageRecord = {
  sessionId: string;
  providerId: string;
  modelId: string;
  effort: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheTokens?: number | null;
  costUsd: number | null;
  durationMs: number | null;
  finishedAt: number;
};

/** Reconcile sealed benchmark evidence. Replaying the same snapshot adds nothing. */
export function projectBenchmarkUsage(record: BenchmarkUsageRecord): void {
  projectBenchmarkUsageBatch([record]);
}

/** Import a snapshot with one ledger copy and one subscriber notification. */
export function projectBenchmarkUsageBatch(
  records: readonly BenchmarkUsageRecord[],
): void {
  const ledger = readLedger();
  let draft: UsageLedger | undefined;
  for (const record of records) {
    const current = (draft ?? ledger).sessions[record.sessionId];
    const input = record.inputTokens ?? current?.inputTokens;
    const output = record.outputTokens ?? current?.outputTokens;
    const cache = record.cacheTokens ?? current?.cacheTokens;
    const workedMs = record.durationMs ?? current?.workedMs ?? 0;
    if (
      current?.origin === "benchmark" &&
      current.inputTokens === (input ?? 0) &&
      current.outputTokens === (output ?? 0) &&
      current.cacheTokens === (cache ?? 0) &&
      current.costUsd === record.costUsd &&
      current.workedMs === workedMs
    )
      continue;
    draft ??= draftLedger(ledger);
    const hasTokens =
      input !== undefined || output !== undefined || cache !== undefined;
    applySessionTokens(
      draft,
      record.sessionId,
      {
        mode: "replace",
        inputTokens: input,
        outputTokens: output,
        cacheTokens: cache,
        ...(hasTokens
          ? { totalTokens: (input ?? 0) + (output ?? 0) + (cache ?? 0) }
          : {}),
        costUsd: record.costUsd,
        costCurrency: "USD",
      },
      {
        providerId: record.providerId,
        modelId: record.modelId,
        effort: record.effort,
      },
      record.finishedAt,
    );
    draft.sessions[record.sessionId] = {
      ...draft.sessions[record.sessionId],
      origin: "benchmark",
      turns: 1,
      workedMs,
    };
  }
  if (draft) writeLedger(draft);
}

/**
 * Reconcile persisted `agent-host.db` usage into the ledger for sessions that
 * ran without a subscribed renderer window or carried a Claude cost across a
 * provider switch.
 */
export function reconcileHostSessionUsage(
  records: readonly HostSessionUsageRecord[],
): void {
  if (records.length === 0) return;
  const ledger = readLedger();
  let draft: UsageLedger | undefined;

  for (const record of records) {
    const current = (draft ?? ledger).sessions[record.sessionId];
    if (!current || current.origin === "benchmark") continue;

    let session = current;

    const mu = record.messageUsage;
    if (mu && mu.turns > 0) {
      const muTotal = mu.inputTokens + mu.outputTokens + mu.cacheTokens;
      if (muTotal > session.totalTokens || mu.turns > session.turns) {
        draft ??= draftLedger(ledger);
        const eventTime =
          mu.lastEventAt ?? (session.lastActivityAt || Date.now());
        applySessionTokens(
          draft,
          record.sessionId,
          {
            mode: "replace",
            inputTokens: mu.inputTokens,
            outputTokens: mu.outputTokens,
            cacheTokens: mu.cacheTokens,
            ...(mu.cacheWriteTokens
              ? { cacheWriteTokens: mu.cacheWriteTokens }
              : {}),
            totalTokens: muTotal,
          },
          { providerId: session.providerId },
          eventTime,
        );
        const updated = draft.sessions[record.sessionId];
        draft.sessions[record.sessionId] = {
          ...updated,
          turns: Math.max(updated.turns, mu.turns),
          workedMs:
            updated.workedMs > 0 ? updated.workedMs : Math.max(0, mu.elapsedMs),
        };
        session = draft.sessions[record.sessionId];
      }
    }

    const latestCost = record.latestCost;
    if (
      latestCost &&
      isFiniteNumber(latestCost.amount) &&
      latestCost.amount >= 0
    ) {
      const currency = normalizeCostCurrency(latestCost.currency) ?? "USD";
      if (
        latestCost.providerId &&
        latestCost.providerId !== session.providerId &&
        !session.byProvider
      ) {
        draft ??= draftLedger(ledger);
        const target = draft.sessions[record.sessionId];
        const currentSlice: UsageProviderSlice = {
          ...sliceFromSession(target),
          costUsd: null,
          costCurrency: null,
        };
        const costSlice: UsageProviderSlice = {
          ...emptyProviderSlice(),
          costUsd: latestCost.amount,
          costCurrency: currency,
        };
        draft.sessions[record.sessionId] = {
          ...target,
          costUsd: latestCost.amount,
          costCurrency: currency,
          byProvider: {
            [target.providerId]: currentSlice,
            [latestCost.providerId]: costSlice,
          },
        };
        session = draft.sessions[record.sessionId];
      } else if (session.costUsd == null && latestCost.amount > 0) {
        draft ??= draftLedger(ledger);
        const target = draft.sessions[record.sessionId];
        const costProviderId = latestCost.providerId ?? target.providerId;
        const nextByProvider = target.byProvider
          ? {
              ...target.byProvider,
              [costProviderId]: {
                ...(target.byProvider[costProviderId] ?? emptyProviderSlice()),
                costUsd: latestCost.amount,
                costCurrency: currency,
              },
            }
          : undefined;
        draft.sessions[record.sessionId] = {
          ...target,
          costUsd: latestCost.amount,
          costCurrency: currency,
          ...(nextByProvider ? { byProvider: nextByProvider } : {}),
        };
        session = draft.sessions[record.sessionId];
      }
    }

    if (session.reconciledActivityAt !== session.lastActivityAt) {
      draft ??= draftLedger(ledger);
      draft.sessions[record.sessionId] = {
        ...draft.sessions[record.sessionId],
        reconciledActivityAt: session.lastActivityAt,
      };
    }
  }

  if (draft) writeLedger(draft);
}

export function addSessionWorkedMs(
  sessionId: string,
  ms: number,
  now = Date.now(),
): void {
  if (ms <= 0) return;
  mutateLedger((ledger) => {
    const current = ledger.sessions[sessionId] ?? emptySessionRecord();
    const next = {
      ...current,
      workedMs: current.workedMs + ms,
      lastActivityAt: Math.max(current.lastActivityAt, now),
      started: true,
    };
    if (next.createdAt <= 0) next.createdAt = now;
    if (!Object.hasOwn(ledger.sessions, sessionId)) {
      cachedSessionCount += 1;
    }
    ledger.sessions[sessionId] = next;
    touchFirstEvent(ledger, next.createdAt);
  });
}

/**
 * Records a turn's reported `elapsedMs` only when no live work timer is
 * already timing this session via `noteSessionWorkState`, preventing live UI
 * turns from being counted twice.
 */
export function recordTurnElapsedMs(
  sessionId: string,
  ms: number,
  now = Date.now(),
): void {
  if (ms <= 0 || workStartedAtBySession.has(sessionId)) return;
  addSessionWorkedMs(sessionId, ms, now);
}

export function noteSessionWorkState(
  sessionId: string,
  chatState: ChatState,
  now = Date.now(),
): void {
  const isWorking = WORKING_CHAT_STATES.has(chatState);
  const startedAt = workStartedAtBySession.get(sessionId);
  if (isWorking) {
    if (startedAt == null) {
      workStartedAtBySession.set(sessionId, now);
    }
    return;
  }
  if (startedAt == null) return;
  workStartedAtBySession.delete(sessionId);
  addSessionWorkedMs(sessionId, now - startedAt, now);
}

export function getInProgressWorkMs(now = Date.now()): number {
  let total = 0;
  for (const startedAt of workStartedAtBySession.values()) {
    total += Math.max(0, now - startedAt);
  }
  return total;
}

export function remapSessionWorkState(fromId: string, toId: string): void {
  if (!fromId || !toId || fromId === toId) return;
  const startedAt = workStartedAtBySession.get(fromId);
  if (startedAt == null) return;
  workStartedAtBySession.delete(fromId);
  if (!workStartedAtBySession.has(toId)) {
    workStartedAtBySession.set(toId, startedAt);
  }
}

const WORKING_RUN_STATUSES = new Set(["starting", "running", "waiting"]);

export function noteConductorRunStatus(
  sessionId: string,
  status: string,
  now = Date.now(),
): void {
  noteSessionWorkState(
    sessionId,
    WORKING_RUN_STATUSES.has(status) ? "thinking" : "idle",
    now,
  );
}

export function buildUsageSummary(
  workerAgentIds: ReadonlySet<string> = new Set(),
  now = Date.now(),
): UsageSummary {
  const ledger = readLedger();
  const startedIds = new Set<string>();
  let chatsStarted = 0;
  let workedMs = getInProgressWorkMs(now);
  let earliestTrackedAt: number | null = null;

  for (const [id, session] of Object.entries(ledger.sessions)) {
    if (
      session.started ||
      session.messageCount > 0 ||
      session.totalTokens > 0
    ) {
      startedIds.add(id);
      if (
        session.origin !== "benchmark" &&
        session.origin !== "subagent" &&
        !workerAgentIds.has(id)
      ) {
        chatsStarted += 1;
      }
    }
    workedMs += session.workedMs;
    if (
      session.totalTokens > 0 ||
      session.turns > 0 ||
      session.workedMs > 0 ||
      session.costUsd != null
    ) {
      const ts =
        session.createdAt > 0 ? session.createdAt : session.lastActivityAt;
      if (ts > 0 && (earliestTrackedAt == null || ts < earliestTrackedAt)) {
        earliestTrackedAt = ts;
      }
    }
  }
  for (const id of workerAgentIds) {
    startedIds.add(id);
  }

  // Sessions pruned from the ledger only survive as per-provider totals, so
  // their counts are added instead of their ids.
  let archivedChatsStarted = 0;
  for (const record of Object.values(ledger.archived ?? {})) {
    archivedChatsStarted += record.chatsStarted;
    workedMs += record.workedMs;
  }
  chatsStarted += archivedChatsStarted;

  return {
    agentsSpawned: startedIds.size + archivedChatsStarted,
    chatsStarted,
    workedMs,
    firstEventAt: earliestTrackedAt ?? ledger.firstEventAt,
  };
}

/**
 * Folds this window's pending ledger onto the copy another window just wrote.
 *
 * The detached session window is a real feature, so two windows really do write
 * this key, and neither "flush ours over theirs" nor "drop ours for theirs" is
 * right: one loses their delta, the other loses ours. A merge is possible
 * because the two windows own different things:
 *
 * - **sessions** are keyed by session id and a chat lives in exactly one
 *   window, so the record that saw more activity is the real one. Exact.
 * - **archived** records are produced by the same deterministic prune over the
 *   same sessions, so the one that folded more sessions is the later one.
 * - **daily** rows are running totals with no per-window ownership, and without
 *   a common ancestor to diff against there is nothing exact to do: per-field
 *   max keeps the larger of the two. Two windows adding tokens on the same day
 *   can therefore undercount by the smaller delta — far better than losing a
 *   window's whole write, and the session records the page mostly reads from
 *   are exact.
 */
export function mergeUsageLedgers(
  stored: UsageLedger,
  pending: UsageLedger,
): UsageLedger {
  const sessions: Record<string, UsageSessionRecord> = { ...stored.sessions };
  for (const [id, mine] of Object.entries(pending.sessions)) {
    const theirs = sessions[id];
    sessions[id] = theirs && sessionIsNewer(theirs, mine) ? theirs : mine;
  }

  const daily: Record<string, UsageDailyRecord> = { ...stored.daily };
  for (const [day, mine] of Object.entries(pending.daily)) {
    const theirs = daily[day];
    daily[day] = theirs ? mergeDailyRecords(theirs, mine) : mine;
  }

  const archivedEntries = new Map<string, UsageArchivedRecord>(
    Object.entries(stored.archived ?? {}),
  );
  for (const [providerId, mine] of Object.entries(pending.archived ?? {})) {
    const theirs = archivedEntries.get(providerId);
    archivedEntries.set(
      providerId,
      theirs && theirs.sessions >= mine.sessions ? theirs : mine,
    );
  }

  return {
    version: USAGE_LEDGER_VERSION,
    firstEventAt: minDefined(stored.firstEventAt, pending.firstEventAt),
    lastUpdatedAt: maxDefined(stored.lastUpdatedAt, pending.lastUpdatedAt),
    sessions,
    daily,
    ...(archivedEntries.size > 0
      ? { archived: Object.fromEntries(archivedEntries) }
      : {}),
  };
}

/** Which of two copies of one session saw more of it. */
function sessionIsNewer(
  left: UsageSessionRecord,
  right: UsageSessionRecord,
): boolean {
  if (left.lastActivityAt !== right.lastActivityAt) {
    return left.lastActivityAt > right.lastActivityAt;
  }
  if (left.totalTokens !== right.totalTokens) {
    return left.totalTokens > right.totalTokens;
  }
  return left.messageCount > right.messageCount;
}

function sameRows<T>(
  left: Record<string, T>,
  right: Record<string, T>,
  same: (a: T, b: T) => boolean,
): boolean {
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) => Object.hasOwn(right, key) && same(left[key], right[key]),
    )
  );
}

// Compare only what decides the merge. Ties can retain different details in
// each window, and writing both versions again cannot resolve those ties.
function sameLedgerActivity(left: UsageLedger, right: UsageLedger): boolean {
  return (
    left.lastUpdatedAt === right.lastUpdatedAt &&
    left.firstEventAt === right.firstEventAt &&
    sameRows(
      left.sessions,
      right.sessions,
      (a, b) => !sessionIsNewer(a, b) && !sessionIsNewer(b, a),
    ) &&
    sameRows(left.daily, right.daily, sameDailyRecord) &&
    sameRows(
      left.archived ?? {},
      right.archived ?? {},
      (a, b) => a.sessions === b.sessions,
    )
  );
}

function sameDailyRecord(
  left: UsageDailyRecord,
  right: UsageDailyRecord,
): boolean {
  if (
    left.totalTokens !== right.totalTokens ||
    left.inputTokens !== right.inputTokens ||
    left.outputTokens !== right.outputTokens ||
    left.cacheTokens !== right.cacheTokens
  ) {
    return false;
  }
  return sameRows(left.byProvider, right.byProvider, (a, b) => a === b);
}

function cloneSessionRecord(session: UsageSessionRecord): UsageSessionRecord {
  return {
    ...session,
    ...(session.byModel ? { byModel: cloneModelSlices(session.byModel) } : {}),
    ...(session.byProvider
      ? { byProvider: cloneProviderSlices(session.byProvider) }
      : {}),
  };
}

/**
 * Idempotently adopts a historical transcript archive (`imports/usage-archive-v2.json`)
 * into the live ledger without double-counting sessions or dropping newer live turns.
 */
export function adoptUsageArchive(archive: UsageLedger): void {
  const ledger = readLedger();
  let draft: UsageLedger | undefined;

  for (const [id, arch] of Object.entries(archive.sessions)) {
    const current = (draft ?? ledger).sessions[id];
    if (current?.origin === "benchmark") continue;
    if (!current) {
      draft ??= draftLedger(ledger);
      if (!Object.hasOwn(draft.sessions, id)) {
        cachedSessionCount += 1;
      }
      draft.sessions[id] = cloneSessionRecord(arch);
      continue;
    }

    const needsTokens = arch.totalTokens > current.totalTokens;
    const needsTurns = arch.turns > current.turns;
    const needsProviderSplit = Boolean(arch.byProvider && !current.byProvider);
    const needsModelSplit = Boolean(
      arch.byModel && !current.byModel && !current.byProvider,
    );
    const needsCacheWrite =
      (arch.cacheWriteTokens ?? 0) > (current.cacheWriteTokens ?? 0);
    const needsOrigin = arch.origin === "subagent" && !current.origin;
    const needsModelId = Boolean(!current.modelId && arch.modelId);

    if (
      !needsTokens &&
      !needsTurns &&
      !needsProviderSplit &&
      !needsModelSplit &&
      !needsCacheWrite &&
      !needsOrigin &&
      !needsModelId
    ) {
      continue;
    }

    draft ??= draftLedger(ledger);
    const merged = cloneSessionRecord(arch);
    merged.providerId = current.providerId || arch.providerId;
    merged.modelId = current.modelId ?? arch.modelId;
    merged.modelName = current.modelName ?? arch.modelName;
    if (current.effort ?? arch.effort) {
      merged.effort = current.effort ?? arch.effort;
    }
    if (current.createdAt > 0 && arch.createdAt > 0) {
      merged.createdAt = Math.min(current.createdAt, arch.createdAt);
    } else {
      merged.createdAt = current.createdAt || arch.createdAt;
    }
    merged.lastActivityAt = Math.max(
      current.lastActivityAt,
      arch.lastActivityAt,
    );
    merged.messageCount = Math.max(current.messageCount, arch.messageCount);
    merged.workedMs = Math.max(current.workedMs, arch.workedMs);
    merged.started = current.started || arch.started;
    if (current.reconciledActivityAt != null) {
      merged.reconciledActivityAt = current.reconciledActivityAt;
    }

    if (current.totalTokens > arch.totalTokens) {
      const extraInput = Math.max(0, current.inputTokens - arch.inputTokens);
      const extraOutput = Math.max(0, current.outputTokens - arch.outputTokens);
      const extraCache = Math.max(0, current.cacheTokens - arch.cacheTokens);
      const extraTotal = Math.max(0, current.totalTokens - arch.totalTokens);
      const extraTurns = Math.max(0, current.turns - arch.turns);
      merged.inputTokens += extraInput;
      merged.outputTokens += extraOutput;
      merged.cacheTokens += extraCache;
      merged.totalTokens += extraTotal;
      merged.turns += extraTurns;
      if (merged.byProvider) {
        const activeSlice =
          merged.byProvider[merged.providerId] ??
          emptyProviderSlice(merged.modelId, merged.modelName);
        merged.byProvider[merged.providerId] = {
          ...activeSlice,
          modelId: merged.modelId ?? activeSlice.modelId,
          modelName: merged.modelName ?? activeSlice.modelName,
          inputTokens: activeSlice.inputTokens + extraInput,
          outputTokens: activeSlice.outputTokens + extraOutput,
          cacheTokens: activeSlice.cacheTokens + extraCache,
          totalTokens: activeSlice.totalTokens + extraTotal,
          turns: activeSlice.turns + extraTurns,
        };
      } else if (merged.byModel) {
        const mKey = modelSliceKey(
          merged.providerId,
          merged.modelId,
          merged.modelName,
          merged.lastActivityAt,
        );
        if (mKey) {
          const prevM =
            merged.byModel[mKey] ??
            emptyModelSlice(merged.modelId, merged.modelName);
          merged.byModel[mKey] = {
            ...prevM,
            inputTokens: prevM.inputTokens + extraInput,
            outputTokens: prevM.outputTokens + extraOutput,
            cacheTokens: prevM.cacheTokens + extraCache,
            totalTokens: prevM.totalTokens + extraTotal,
            turns: prevM.turns + extraTurns,
          };
        }
      }
    } else {
      merged.turns = Math.max(current.turns, arch.turns);
    }

    if (
      current.costUsd != null &&
      (merged.costUsd == null || current.costUsd > merged.costUsd) &&
      !merged.byProvider
    ) {
      merged.costUsd = current.costUsd;
      merged.costCurrency = current.costCurrency;
    }

    if (!sameSessionRecord(current, merged)) {
      draft.sessions[id] = merged;
    }
  }

  for (const [day, archDay] of Object.entries(archive.daily)) {
    const currentDay = (draft ?? ledger).daily[day];
    const nextDay = currentDay
      ? mergeDailyRecords(currentDay, archDay)
      : { ...archDay, byProvider: { ...archDay.byProvider } };
    if (!currentDay || !sameDailyRecord(currentDay, nextDay)) {
      draft ??= draftLedger(ledger);
      draft.daily[day] = nextDay;
    }
  }

  const nextFirst = minDefined(
    (draft ?? ledger).firstEventAt,
    archive.firstEventAt,
  );
  if (nextFirst !== (draft ?? ledger).firstEventAt) {
    draft ??= draftLedger(ledger);
    draft.firstEventAt = nextFirst;
  }

  if (draft) writeLedger(draft);
}

function mergeDailyRecords(
  left: UsageDailyRecord,
  right: UsageDailyRecord,
): UsageDailyRecord {
  const byProvider: Record<string, number> = { ...left.byProvider };
  for (const [providerId, tokens] of Object.entries(right.byProvider)) {
    byProvider[providerId] = Math.max(byProvider[providerId] ?? 0, tokens);
  }
  return {
    totalTokens: Math.max(left.totalTokens, right.totalTokens),
    inputTokens: Math.max(left.inputTokens, right.inputTokens),
    outputTokens: Math.max(left.outputTokens, right.outputTokens),
    cacheTokens: Math.max(left.cacheTokens, right.cacheTokens),
    byProvider,
  };
}

function minDefined(left: number | null, right: number | null): number | null {
  if (left == null) return right;
  if (right == null) return left;
  return Math.min(left, right);
}

function maxDefined(left: number | null, right: number | null): number | null {
  if (left == null) return right;
  if (right == null) return left;
  return Math.max(left, right);
}

/** Parses the stored ledger without touching the module's cache. */
function readStoredLedger(): UsageLedger | null {
  try {
    const stored = window.localStorage.getItem(USAGE_LEDGER_STORAGE_KEY);
    if (!stored) return null;
    return parseLedger(JSON.parse(stored) as unknown);
  } catch {
    return null;
  }
}

function handleStorageChange(event: StorageEvent): void {
  if (nativeReady) return;
  if (event.key !== USAGE_LEDGER_STORAGE_KEY && event.key !== null) {
    return;
  }
  applyStoredLedger(pendingWrite ? readStoredLedger() : null);
}

function applyStoredLedger(stored: UsageLedger | null): void {
  cachedSerialized = null;
  if (!pendingWrite) {
    // Desktop reads have already loaded the snapshot. Only browser storage
    // can invalidate the cache and lazily reread it on demand.
    cachedLedger = stored ?? (nativeReady ? EMPTY_LEDGER : null);
    cachedLedgerObserved = false;
    cachedSessionCount = cachedLedger
      ? Object.keys(cachedLedger.sessions).length
      : 0;
    notifyListeners();
    return;
  }
  // Both windows have something. Flushing ours first would overwrite the write
  // that fired this event; dropping ours would lose the debounced mutation. The
  // merge keeps both, and the pending write carries it to the other window.
  // That write keeps its debounce: flushing here at once made two busy windows
  // answer each other's write with a write of their own, back to back.
  if (stored && cachedLedger) {
    cachedLedger = mergeUsageLedgers(stored, cachedLedger);
    cachedLedgerObserved = false;
    cachedSessionCount = Object.keys(cachedLedger.sessions).length;
  }
  scheduleLedgerFlush();
  notifyListeners();
}

/**
 * Subscribes to ledger changes, including another window's write.
 *
 * Exported as well as used by {@link useUsageLedger} so a test can install the
 * `storage` listener without mounting a component.
 */
export function subscribeUsageLedger(onStoreChange: () => void): () => void {
  return subscribe(onStoreChange);
}

function subscribe(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  listeners.add(onStoreChange);
  if (!removeWindowListener) {
    window.addEventListener(USAGE_LEDGER_CHANGED_EVENT, notifyListeners);
    window.addEventListener("storage", handleStorageChange);
    removeWindowListener = () => {
      window.removeEventListener(USAGE_LEDGER_CHANGED_EVENT, notifyListeners);
      window.removeEventListener("storage", handleStorageChange);
    };
  }
  return () => {
    listeners.delete(onStoreChange);
    if (listeners.size === 0) {
      removeWindowListener?.();
      removeWindowListener = undefined;
    }
  };
}

export function useUsageLedger(): UsageLedger {
  return useSyncExternalStore(subscribe, getUsageLedger, () => EMPTY_LEDGER);
}

export function resetUsageLedgerForTests(): void {
  savedRows = null;
  nativeReady = false;
  nativeWritesStarted = nativeWritesCompleted = lastLocalWrite = 0;
  workStartedAtBySession.clear();
  if (writeTimer != null) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  pendingWrite = null;
  storageWriteWarned = false;
  removeFlushListeners?.();
  removeFlushListeners = undefined;
  cachedLedger = cloneLedger(EMPTY_LEDGER);
  cachedLedgerObserved = false;
  cachedSessionCount = 0;
  cachedSerialized = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(USAGE_LEDGER_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  notifyListeners();
}
