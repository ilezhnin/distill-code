/**
 * One JSON document in the Flock folder, with the reading and writing that
 * every store needs done the same way.
 *
 * Memory and the review queue used to keep operator state in `localStorage`.
 * That was browser state, invisible to a backup,
 * unreadable by a person, gone on a reinstall — while the same operator's
 * projects, sessions and skills were real files. This is what moves them.
 *
 * Three properties matter and none of them is optional:
 *
 * - **Reading salvages.** A document that will not parse must cost the rows it
 *   cannot read, not the whole list. Callers supply `parse`, which is expected
 *   to drop what it cannot understand and return the rest.
 * - **Writing is debounced and never awaited by the UI.** Ticking a task off
 *   must not wait on a disk round trip, and holding a repeat key down must not
 *   queue fifty writes.
 * - **The old `localStorage` copy is migrated once, then removed.** Leaving it
 *   behind would give the next reinstall two sources of truth that disagree.
 */

import {
  type FlockDocumentChange,
  isDesktopRuntime,
  readFlockDocument,
  writeFlockDocument,
} from "@/shared/api/flockStore";

/** How long writes are coalesced. Long enough for a burst, short enough that
 *  closing the app a moment after a change keeps it. */
export const FLOCK_WRITE_DEBOUNCE_MS = 250;

export interface FlockDocumentOptions<T> {
  /** Path under the root, e.g. `memory.json`. Must end in `.json`. */
  path: string;
  /** Key this document used to live under in `localStorage`. */
  legacyStorageKey: string;
  /** Reads stored JSON into the caller's shape, salvaging what it can. */
  parse: (raw: unknown) => T;
  /** The value to store. */
  serialize: (value: T) => unknown;
  /** A specialized transport still uses the document's ordered writes and close guard. */
  writeDesktop?: (value: T, writerId?: string) => Promise<void>;
  /**
   * Called when a queued write could not be made durable.
   *
   * Background writes report failures without taking a running
   * wave down with it — but a caller that has somewhere to record the failure
   * (the conductor's `persistHealth`) can no longer only find out by reading
   * the console.
   */
  onWriteError?: (error: unknown) => void;
  /** Tag writes so change listeners can skip this instance's own notices. */
  recognizeOwnWrites?: boolean;
}

export interface FlockDocument<T> {
  /**
   * The stored value, migrating an old browser copy on the way if needed.
   * `null` means there is no document. Rejects when one exists but cannot be
   * read, so the caller never mistakes it for an empty one.
   */
  read: (onDigest?: (digest: string) => void) => Promise<T | null>;
  /** Check the notice before reading the document back across IPC. */
  isExternalChange: (change: FlockDocumentChange) => boolean;
  /** Queues a write. Returns immediately. */
  write: (value: T) => void;
  /** Flushes a queued write — for tests, and for shutdown. */
  flush: () => Promise<void>;
  /**
   * Flushes a queued write and stops tracking the document for the flush on
   * window close. For documents with a bounded life, such as one wave's run
   * journal: without it every one ever opened stays referenced until the
   * window goes away.
   */
  dispose: () => Promise<void>;
}

/**
 * Every document created in this renderer and not yet disposed, so a teardown
 * can flush the ones still holding a debounced payload.
 *
 * Normal window closes await these writes through the desktop close guard.
 * Browser teardown hooks remain best-effort for reloads and abnormal exits.
 */
const openDocuments = new Set<{ flush: () => Promise<void> }>();
let closeFlushInstalled = false;

export async function flushFlockDocuments(): Promise<void> {
  const results = await Promise.allSettled(
    [...openDocuments].map((entry) => entry.flush()),
  );
  const failed = results.find((result) => result.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
}

/** How many documents the close flush is tracking. Tests only. */
export function openFlockDocumentCountForTests(): number {
  return openDocuments.size;
}

function installCloseFlush(): void {
  if (closeFlushInstalled || typeof window === "undefined") return;
  closeFlushInstalled = true;
  const flushAll = () => {
    for (const entry of openDocuments) {
      void entry.flush().catch(() => {
        // Already reported by the write path; a teardown must not throw.
      });
    }
  };
  window.addEventListener("pagehide", flushAll);
  window.addEventListener("beforeunload", flushAll);
}

function readLegacy(key: string): unknown | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeLegacy(key: string, payload: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Storage may be unavailable; the value still holds for this session.
  }
}

/** `memory.json` → `memory.corrupt-<ms>.json`, beside the original. */
export function corruptCopyPath(path: string, nowMs = Date.now()): string {
  const stem = path.replace(/\.json$/i, "");
  return `${stem}.corrupt-${nowMs}.json`;
}

export function flockDocument<T>(
  options: FlockDocumentOptions<T>,
): FlockDocument<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { value: T; serialized: unknown } | null = null;
  let inFlight: Promise<void> = Promise.resolve();
  let revision = 0;
  // A reloaded window must still see a late write from its previous instance.
  const writerId =
    options.recognizeOwnWrites && isDesktopRuntime()
      ? crypto.randomUUID()
      : null;
  const writeStored = (contents: string) =>
    writerId
      ? writeFlockDocument(options.path, contents, writerId)
      : writeFlockDocument(options.path, contents);

  const flushNow = (): Promise<void> => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pending === null) return inFlight;
    const payload = pending;
    const writingRevision = revision;
    pending = null;
    if (!isDesktopRuntime()) {
      writeLegacy(options.legacyStorageKey, payload.serialized);
      return inFlight;
    }
    // Chained, not concurrent: two flushes close together would otherwise run
    // two `write_flock_document` invokes at once, and the temp-file rename of
    // the older payload can land after the newer one — leaving the previous
    // version on disk while memory holds the newer one.
    inFlight = inFlight
      .catch(() => {})
      .then(async () => {
        if (options.writeDesktop) {
          await options.writeDesktop(payload.value, writerId ?? undefined);
        } else {
          await writeStored(JSON.stringify(payload.serialized));
        }
      })
      .catch((error: unknown) => {
        // Keep the failed value unless a later write already superseded it.
        if (revision === writingRevision) pending = payload;
        console.error(`Failed to write ${options.path}:`, error);
        try {
          options.onWriteError?.(error);
        } catch {
          // A reporter that throws must not reach the caller's write path.
        }
        throw error;
      });
    return inFlight;
  };

  const readLegacyValue = (): T | null => {
    const legacy = readLegacy(options.legacyStorageKey);
    return legacy === null ? null : options.parse(legacy);
  };

  /** What a read of the stored text resolves to, on the desktop. */
  const settleStored = async (raw: string | null): Promise<T | null> => {
    let stored: unknown = null;
    if (raw !== null) {
      try {
        stored = JSON.parse(raw);
      } catch (error) {
        console.error(`Failed to parse ${options.path}:`, error);
        // The next write replaces this file, so keep the unparseable text
        // beside it for a person to recover. Should that copy fail too,
        // throw rather than start from empty over the only copy.
        await writeFlockDocument(corruptCopyPath(options.path), raw);
      }
    }
    if (stored !== null) return options.parse(stored);

    // Nothing on disk: this may be the first run after the move. Take the
    // browser copy, write it where it belongs, and drop it — two sources of
    // truth that can drift is exactly what this is fixing.
    const legacy = readLegacy(options.legacyStorageKey);
    if (legacy === null) return null;
    const migrated = options.parse(legacy);
    try {
      await writeStored(JSON.stringify(options.serialize(migrated)));
      window.localStorage.removeItem(options.legacyStorageKey);
    } catch (error) {
      // Keep the browser copy if the move failed; losing it would lose the
      // data outright.
      console.error(`Failed to migrate ${options.legacyStorageKey}:`, error);
    }
    return migrated;
  };

  const instance: FlockDocument<T> = {
    read: async (onDigest) => {
      if (!isDesktopRuntime()) return readLegacyValue();
      // A document that exists but cannot be read is not an empty one: the
      // caller would mark itself hydrated and its next write would replace
      // the operator's data. Throw instead, so the store stays unhydrated,
      // keeps this run's changes in memory, and the next start tries again.
      return settleStored(
        onDigest
          ? await readFlockDocument(options.path, onDigest)
          : await readFlockDocument(options.path),
      );
    },

    isExternalChange: (change) =>
      change.path === options.path &&
      (writerId === null || change.writerId !== writerId),

    write: (value) => {
      revision += 1;
      pending = { value, serialized: options.serialize(value) };
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        void flushNow().catch(() => {});
      }, FLOCK_WRITE_DEBOUNCE_MS);
    },

    flush: async () => {
      do {
        await flushNow();
      } while (pending !== null);
    },

    dispose: async () => {
      await instance.flush();
      openDocuments.delete(instance);
    },
  };

  openDocuments.add(instance);
  installCloseFlush();
  return instance;
}
