import type { ChatState } from "@/shared/types/chat";

export function isSessionRunning(chatState: ChatState): boolean {
  return (
    chatState === "thinking" ||
    chatState === "streaming" ||
    chatState === "waiting" ||
    chatState === "compacting"
  );
}

interface SessionActivityTimestamp {
  lastMessageAt?: string | null;
  updatedAt: string;
}

const MAX_PARSED_TIMESTAMPS = 8_192;
const parsedTimestamps = new Map<string, number>();

function parseActivityTimestamp(value: string): number {
  const cached = parsedTimestamps.get(value);
  if (cached !== undefined) return cached;
  const parsed = Date.parse(value);
  if (parsedTimestamps.size >= MAX_PARSED_TIMESTAMPS) {
    const oldest = parsedTimestamps.keys().next().value;
    if (oldest !== undefined) parsedTimestamps.delete(oldest);
  }
  parsedTimestamps.set(value, parsed);
  return parsed;
}

/**
 * User-visible session activity is the latest real chat message when the backend
 * can provide it. `updatedAt` remains the fallback for new/draft sessions and
 * older Goose backends that do not yet expose `_meta.lastMessageAt`.
 */
export function sessionActivityAt(session: SessionActivityTimestamp): string {
  const lastMessageAt = session.lastMessageAt?.trim();
  if (lastMessageAt && Number.isFinite(parseActivityTimestamp(lastMessageAt))) {
    return lastMessageAt;
  }
  return session.updatedAt;
}

export function compareSessionsByActivityDesc<
  T extends SessionActivityTimestamp & { id?: string },
>(a: T, b: T): number {
  const aTime = parseActivityTimestamp(sessionActivityAt(a));
  const bTime = parseActivityTimestamp(sessionActivityAt(b));

  if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
    return bTime - aTime;
  }
  if (Number.isFinite(aTime) !== Number.isFinite(bTime)) {
    return Number.isFinite(bTime) ? 1 : -1;
  }

  const idCompare = (b.id ?? "").localeCompare(a.id ?? "");
  if (idCompare !== 0) return idCompare;

  return (
    parseActivityTimestamp(b.updatedAt) - parseActivityTimestamp(a.updatedAt)
  );
}
