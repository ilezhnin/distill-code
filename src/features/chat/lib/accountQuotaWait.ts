import { create } from "zustand";
import { useChatStore } from "@/features/chat/stores/chatStore";
import { useChatSessionStore } from "@/features/chat/stores/chatSessionStore";
import { logRendererEvent } from "@/shared/api/rendererLog";
import { sameModelIdentity } from "@/shared/lib/foldedModelId";

/**
 * Why a chat's queue waits for its provider: its account's quota is spent
 * (`quota`), the provider refused the request as rate-limited before the
 * turn began (`rate_limit`, the HTTP 429 a burst of agents on one account
 * meets), or its service failed on its own side before then (`outage`:
 * overloaded, an HTTP 5xx, no model list). All hold the refused message first
 * in the queue and send it again once the wait is over (LAWS/CHAT.md).
 */
export type ProviderWaitReason = "quota" | "rate_limit" | "outage";

export interface AccountQuotaWait {
  retryAt: number;
  startedAt: number;
  message: string;
  reason: ProviderWaitReason;
  accountId?: string;
  providerId?: string;
  /** The provider's reset time when the host named one; null for a blind re-check. */
  resetAt: number | null;
  resetTokensAvailable: boolean;
}

/** The host's wait kinds (`agent_host/router/prompts.rs`). */
const WAIT_REASONS = {
  account_quota_wait: "quota",
  provider_rate_limit_wait: "rate_limit",
  provider_outage_wait: "outage",
} as const satisfies Record<string, ProviderWaitReason>;

interface QuotaWaitData {
  kind: keyof typeof WAIT_REASONS;
  promptNotAccepted?: boolean;
  accountId?: string | null;
  nextReset?: number | null;
  resetTokensAvailable?: boolean;
  /** The provider's own words for a rate-limit refusal or an outage. */
  refused?: string;
}

/**
 * The first wait after a rate-limit refusal or an outage; each refusal in a
 * row doubles it.
 */
export const RATE_LIMIT_FIRST_WAIT_MS = 15_000;
/** The longest such a message waits between two attempts. */
export const RATE_LIMIT_MAX_WAIT_MS = 5 * 60_000;
/**
 * How far apart the waiting chats of one account are sent again. A burst of
 * agents the provider refused together would otherwise be refused together
 * again.
 */
export const RATE_LIMIT_ACCOUNT_SPACING_MS = 5_000;
/** A refusal this long after a chat's last one starts its count over. */
const RATE_LIMIT_STREAK_RESET_MS = 10 * 60_000;

export const useAccountQuotaWaitStore = create<{
  waits: Record<string, AccountQuotaWait>;
}>(() => ({ waits: {} }));
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const rateLimitStreaks = new Map<string, { count: number; at: number }>();
const nextRateLimitSlotByAccount = new Map<string, number>();
let monitorStarted = false;

/**
 * The host's word that a prompt waits for its provider — a spent quota, or a
 * rate-limit refusal or an outage before the turn began — or null for any
 * other error.
 */
export function accountQuotaWaitData(error: unknown): QuotaWaitData | null {
  if (!error || typeof error !== "object" || !("data" in error)) return null;
  const data = error.data;
  if (
    !data ||
    typeof data !== "object" ||
    !("kind" in data) ||
    typeof data.kind !== "string" ||
    !Object.hasOwn(WAIT_REASONS, data.kind)
  )
    return null;
  return data as QuotaWaitData;
}

export function providerWaitReason(
  data: Pick<QuotaWaitData, "kind">,
): ProviderWaitReason {
  return WAIT_REASONS[data.kind];
}

export function isAccountQuotaWaiting(sessionId: string): boolean {
  return useAccountQuotaWaitStore.getState().waits[sessionId] !== undefined;
}

export function clearAccountQuotaWait(sessionId: string): void {
  const timer = timers.get(sessionId);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(sessionId);
  useAccountQuotaWaitStore.setState(({ waits }) => {
    const { [sessionId]: _removed, ...rest } = waits;
    return { waits: rest };
  });
  useChatStore.getState().setAccountQuotaWaitUntil(sessionId, null);
}

/**
 * When a message of `sessionId` refused by a rate limit or an outage is sent
 * again: 15 s after the first refusal, doubling with each refusal in a row up to five minutes, and
 * never within 5 s of another waiting chat of the same account, so a burst
 * the provider refused together goes back one at a time.
 */
function rateLimitRetryAt(
  sessionId: string,
  accountKey: string,
  now: number,
): { retryAt: number; attempt: number } {
  const previous = rateLimitStreaks.get(sessionId);
  const attempt =
    previous && now - previous.at < RATE_LIMIT_STREAK_RESET_MS
      ? previous.count + 1
      : 1;
  rateLimitStreaks.set(sessionId, { count: attempt, at: now });
  const wait = Math.min(
    RATE_LIMIT_FIRST_WAIT_MS * 2 ** (attempt - 1),
    RATE_LIMIT_MAX_WAIT_MS,
  );
  const slot = nextRateLimitSlotByAccount.get(accountKey);
  const retryAt = Math.max(
    now + wait,
    slot === undefined ? 0 : slot + RATE_LIMIT_ACCOUNT_SPACING_MS,
  );
  nextRateLimitSlotByAccount.set(accountKey, retryAt);
  return { retryAt, attempt };
}

export function resetRateLimitPacingForTesting(): void {
  rateLimitStreaks.clear();
  nextRateLimitSlotByAccount.clear();
}

function startMonitor(): void {
  if (monitorStarted) return;
  monitorStarted = true;
  useChatSessionStore.subscribe((state, previous) => {
    for (const [sessionId, wait] of Object.entries(
      useAccountQuotaWaitStore.getState().waits,
    )) {
      const session = state.getSession(sessionId);
      const oldSession = previous.sessions.find(
        (entry) => entry.id === sessionId,
      );
      const target = session?.executionTarget;
      const oldTarget = oldSession?.executionTarget;
      if (
        !session ||
        session.accountId !== oldSession?.accountId ||
        // Another provider or model need not wait out this one's outage.
        (wait.reason === "outage" &&
          target !== oldTarget &&
          (target?.harnessId !== oldTarget?.harnessId ||
            !sameModelIdentity(target?.modelId, oldTarget?.modelId)))
      )
        clearAccountQuotaWait(sessionId);
    }
  });
  // Keep the provider model/ACP graph out of this send-core dependency. The
  // contract generator imports command descriptors without a live renderer.
  void import("@/features/providers/stores/providerAccountsStore").then(
    ({ useProviderAccountsStore }) =>
      useProviderAccountsStore.subscribe((state, previous) => {
        for (const [sessionId, wait] of Object.entries(
          useAccountQuotaWaitStore.getState().waits,
        )) {
          // A rate limit or an outage is no state of the account: a fresh
          // status saying "ready" said the same before the refusal. Only the
          // wait itself, or the chat moving elsewhere, ends it.
          if (wait.reason !== "quota") continue;
          const providerId = wait.providerId;
          if (!providerId) continue;
          const routingChanged =
            state.automaticSwitching[providerId] !==
              previous.automaticSwitching[providerId] ||
            state.defaults[providerId] !== previous.defaults[providerId];
          const eligible = state.accounts.filter(
            (account) =>
              account.providerId === providerId &&
              account.enabled &&
              (account.id === wait.accountId ||
                (state.automaticSwitching[providerId] && account.autoSwitch)),
          );
          const nowReady = eligible.some((account) => {
            const status = state.statuses[account.id];
            return (
              status?.state === "ready" &&
              !status.stale &&
              status.lastUpdatedAt > wait.startedAt
            );
          });
          const newlyEligible = eligible.some(
            (account) =>
              !previous.accounts.some(
                (old) =>
                  old.id === account.id &&
                  old.enabled &&
                  old.autoSwitch === account.autoSwitch,
              ),
          );
          if (routingChanged || nowReady || newlyEligible)
            clearAccountQuotaWait(sessionId);
        }
      }),
  );
}

/** Register a deferral only after a pre-dispatch rejection or explicit rollback proof. */
export function deferForAccountQuota(
  sessionId: string,
  error: unknown,
): boolean {
  const data = accountQuotaWaitData(error);
  if (!data) return false;
  startMonitor();
  const now = Date.now();
  const session = useChatSessionStore.getState().getSession(sessionId);
  const providerId = session?.executionTarget?.harnessId;
  const accountId = data.accountId ?? undefined;
  const reason = providerWaitReason(data);
  let wait: AccountQuotaWait;
  if (reason !== "quota") {
    const { retryAt, attempt } = rateLimitRetryAt(
      sessionId,
      `${providerId ?? ""}\u0000${accountId ?? session?.accountId ?? ""}`,
      now,
    );
    wait = {
      retryAt,
      startedAt: now,
      message:
        reason === "outage"
          ? "The provider's service is down or overloaded. Your message remains queued."
          : "The provider refused the request as rate-limited. Your message remains queued.",
      reason,
      accountId,
      providerId,
      resetAt: null,
      resetTokensAvailable: false,
    };
    void logRendererEvent(
      "info",
      `[queue] the provider ${reason === "outage" ? "had an outage and did not take" : "refused as rate-limited"} the prompt of session ${sessionId} before the turn began (${data.refused ?? "no words given"}); refusal ${attempt} in a row, sending it again at ${new Date(retryAt).toISOString()}`,
    );
  } else {
    const reset =
      typeof data.nextReset === "number" && Number.isFinite(data.nextReset)
        ? data.nextReset * (data.nextReset < 1_000_000_000_000 ? 1000 : 1)
        : 0;
    wait = {
      retryAt: reset > now ? reset + 1000 : now + 60_000,
      startedAt: now,
      message:
        "Waiting for an account quota reset. Your message remains queued.",
      reason: "quota",
      accountId,
      providerId,
      resetAt: reset > now ? reset : null,
      resetTokensAvailable: data.resetTokensAvailable === true,
    };
  }
  const retryAt = wait.retryAt;
  const existing = timers.get(sessionId);
  if (existing !== undefined) clearTimeout(existing);
  useAccountQuotaWaitStore.setState(({ waits }) => ({
    waits: { ...waits, [sessionId]: wait },
  }));
  useChatStore.getState().setAccountQuotaWaitUntil(sessionId, retryAt);
  timers.set(
    sessionId,
    setTimeout(
      () => clearAccountQuotaWait(sessionId),
      Math.min(retryAt - now, 2_147_483_647),
    ),
  );
  return true;
}
