// Every status string the Rust service emits is labelled here. Unknown
// values fall back to a readable form instead of a raw key.
import { humanizeRawModelId } from "@/features/providers/lib/humanizeModelId";
import { formatProviderLabel } from "@/shared/ui/icons/ProviderIcons";
import type { Attempt } from "../types";
import { executionIssue, judgingFailureLabel } from "./benchmarkRunIssues";
export type StateTone = "positive" | "negative" | "neutral";

const POSITIVE = new Set(["pass", "completed", "comparable"]);
const NEGATIVE = new Set([
  "fail",
  "no_answer",
  "no_available_worker",
  "budget_timeout",
  "budget_reached",
  "artifact_limit",
  "memory_limit",
  "output_token_limit",
  "selection_changed",
  "execution_violation",
  "quota_blocked",
  "dispatch_uncertain",
  "infrastructure_failure",
  "evaluation_error",
  "needs_attention",
  "storage_unavailable",
  "capability_missing",
  "unsupported",
  "validation",
  "evidence_missing",
]);

export function stateTone(state: string | null | undefined): StateTone {
  if (!state) return "neutral";
  if (POSITIVE.has(state)) return "positive";
  if (NEGATIVE.has(state)) return "negative";
  return "neutral";
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The limit that stopped an attempt, in the runner's and each CLI's words. */
const LIMIT_STOPS: [RegExp, string][] = [
  [/memory ceiling/, "memory_limit"],
  [
    /output token maximum|-token output maximum|max_tokens_truncation/i,
    "output_token_limit",
  ],
  [/artifact/i, "artifact_limit"],
];

/**
 * The state an attempt reads as: its outcome, or its phase before it has one.
 * The service settles a stop at any limit as `budget_reached`; only the
 * recorded reason names which, and a try the run set aside keeps none.
 */
export function attemptState(
  attempt: Pick<Attempt, "outcome" | "phase" | "reason">,
): string {
  const { outcome, phase, reason } = attempt;
  if (outcome !== "budget_reached") return outcome ?? phase;
  const stop = LIMIT_STOPS.find(([words]) => words.test(reason ?? ""));
  return stop?.[1] ?? outcome;
}

export function stateLabel(
  t: Translate,
  state: string | null | undefined,
): string {
  if (!state) return t("unknown");
  const readable = state.replace(/_/g, " ");
  return t(`states.${state}`, {
    defaultValue: readable.charAt(0).toUpperCase() + readable.slice(1),
  });
}

/**
 * What a returned test waits for, from the reason the runner recorded; with
 * `timed`, the wording that names when the runner tries it again.
 */
export function waitingLabel(
  reason: string,
  stopped: boolean,
  timed: boolean,
): string {
  if (reason.startsWith("Waiting for local resources"))
    return "modelRun.waitingResources";
  // Plan usage ran out and benchmark tests may not go on with credits.
  if (/benchmark credits/i.test(reason)) {
    if (stopped) return "modelRun.stoppedCredits";
    return timed ? "modelRun.waitingCreditsUntil" : "modelRun.waitingCredits";
  }
  if (/usage limit|quota/i.test(reason)) {
    if (stopped) return "modelRun.stoppedQuota";
    return timed ? "modelRun.waitingQuotaUntil" : "modelRun.waitingQuota";
  }
  if (stopped) return "modelRun.stopped";
  if (reason === "Waiting for judges") return "modelRun.waitingJudges";
  // The runner retries while the account is busy. The retry time does
  // not predict when the chat, tests or update will finish.
  if (/chats and CLIs running on that account/i.test(reason))
    return timed ? "modelRun.waitingChatUntil" : "modelRun.waitingChat";
  if (/tests running on it finish|still runs on the sign-in/i.test(reason))
    return timed ? "modelRun.waitingTestsUntil" : "modelRun.waitingTests";
  if (/sign-in is being updated/i.test(reason))
    return timed ? "modelRun.waitingUpdateUntil" : "modelRun.waitingUpdate";
  if (/renewed once a sandbox lane is free/i.test(reason))
    return "modelRun.waitingSignIn";
  if (/sign-in/i.test(reason))
    return timed ? "modelRun.waitingSignInUntil" : "modelRun.waitingSignIn";
  return "modelRun.waiting";
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

/** Compact workflow rows never print provider payloads or account identifiers. */
export function workflowResultReason(
  t: Translate,
  result: { outcome: string | null; reason: string | null } | null | undefined,
): string | null {
  if (!result?.reason) return null;
  if (result.outcome === "infrastructure_failure") {
    try {
      const failure = JSON.parse(result.reason);
      if (failure?.data?.errorKind === "authentication_failed")
        return t("campaign.reasons.authentication");
    } catch {
      // Plain-text and composite native reasons remain available in Inspect.
    }
  }
  const reasons: Record<string, string> = {
    budget_timeout: "campaign.reasons.timeout",
    no_available_worker: "campaign.reasons.worker",
    capability_missing: "campaign.reasons.capability",
    storage_unavailable: "campaign.reasons.storage",
    selection_changed: "campaign.reasons.selection",
    infrastructure_failure: "campaign.reasons.infrastructure",
  };
  return t(reasons[result.outcome ?? ""] ?? "campaign.reasons.inspect");
}

/** An account as a reader knows it: the provider CLI's own sign-in, none, or its id. */
export function accountDisplay(
  t: Translate,
  accountId: string | null | undefined,
): string {
  if (!accountId) return t("run.noAccount");
  if (accountId.startsWith("cli-login-")) return t("run.cliLogin");
  return accountId;
}

export function formatQuality(
  t: Translate,
  quality: number | null | undefined,
): string {
  return quality == null
    ? t("unknown")
    : t("percent", { value: (quality * 100).toFixed(1) });
}

/** How long something took, in the largest unit that still reads well. */
export function formatElapsed(
  t: Translate,
  milliseconds: number | null | undefined,
): string {
  if (milliseconds == null) return t("unknown");
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return t("elapsed.seconds", { count: seconds });
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60)
    return seconds % 60 === 0
      ? t("elapsed.minutes", { count: minutes })
      : `${t("elapsed.minutes", { count: minutes })} ${t("elapsed.seconds", { count: seconds % 60 })}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24)
    return minutes % 60 === 0
      ? t("elapsed.hours", { count: hours })
      : `${t("elapsed.hours", { count: hours })} ${t("elapsed.minutes", { count: minutes % 60 })}`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0
    ? t("elapsed.days", { count: days })
    : `${t("elapsed.days", { count: days })} ${t("elapsed.hours", { count: hours % 24 })}`;
}

export function formatSeconds(
  t: Translate,
  milliseconds: number | null | undefined,
): string {
  return milliseconds == null
    ? t("unknown")
    : t("seconds", { value: (milliseconds / 1000).toFixed(2) });
}

export function formatTokens(
  t: Translate,
  tokens: number | null | undefined,
): string {
  return tokens == null
    ? t("unknown")
    : t("tokens", { value: Math.round(tokens).toLocaleString("en-US") });
}

/** Measured USD with three significant digits: $0.386, $0.0078, $12.3. */
export function formatUsd(
  t: Translate,
  cost: number | null | undefined,
): string {
  if (cost == null) return t("unknown");
  return `$${Number(cost.toPrecision(3)).toString()}`;
}

/**
 * Whether an attempt's recorded usage covers only its turn's last model
 * request, as the service's `usage_is_last_request_only` reads it: OpenCode
 * (Z.ai) reports its latest request alone, and a repository turn makes many.
 * The service leaves such an attempt's cost unknown.
 */
export function usageIsLastRequestOnly(configuration: {
  providerId: string;
  executionProfile: string;
}): boolean {
  return (
    configuration.providerId === "zai-acp" &&
    configuration.executionProfile === "protected_repository"
  );
}

/**
 * An attempt's cost, or why it has none. The service prices every counted
 * token it has a list price for, so counted tokens without a cost mean the
 * model has no price; nothing counted means the provider reported nothing.
 * A row's cost spans repetitions: when some of them were priced (`priced`),
 * a missing cost is unknown spend, not a model without a price.
 */
export function formatSpend(
  t: Translate,
  cost: number | null | undefined,
  tokens: number | null | undefined,
  priced = false,
): string {
  if (cost != null) return formatUsd(t, cost);
  return tokens != null && !priced ? t("noPrice") : t("unknown");
}

/** A board's name: the work class, or the shared measurement. */
export function boardTitle(
  t: Translate,
  board: { id: string; workClass: string | null },
): string {
  return board.workClass
    ? workClassLabel(t, board.workClass)
    : t(`leaderboard.boards.${board.id}`);
}

export function boardDescription(
  t: Translate,
  board: { id: string; workClass: string | null },
): string {
  return board.workClass
    ? t("leaderboard.boardDescriptions.class", {
        label: workClassLabel(t, board.workClass),
      })
    : t(`leaderboard.boardDescriptions.${board.id}`);
}

export function workClassLabel(t: Translate, workClass: string): string {
  return t(`settings:routing.classes.${workClass}`, {
    defaultValue: workClass,
  });
}

const VENDORS: [RegExp, string][] = [
  [/claude|anthropic/, "Anthropic"],
  [/codex|openai|chatgpt/, "OpenAI"],
  [/grok|xai/, "xAI"],
  [/kimi|moonshot/, "Moonshot AI"],
  [/gemini|google|antigravity/, "Google"],
  [/copilot/, "GitHub"],
  [/cursor/, "Cursor"],
  [/amp/, "Sourcegraph"],
  [/zai|z\.ai|zhipu/, "Z.ai"],
];

/** The lab behind a provider id, the way the reference labels a row. */
export function providerVendor(providerId: string): string {
  const id = providerId.toLowerCase();
  return (
    VENDORS.find(([pattern]) => pattern.test(id))?.[1] ??
    formatProviderLabel(providerId)
  );
}

/**
 * The bridge's display name with the vendor in front where the bridge omits
 * it (Claude Code lists "Opus 5.5", Kimi Code "K3"), and without the plan
 * OpenCode puts in front of a Z.ai model ("Z.AI Coding Plan/GLM-5.3-Flash"
 * reads "GLM 5.3 Flash"); the raw id when nothing names it.
 */
export function modelDisplayName(
  configuration: {
    providerId: string;
    modelId: string;
    modelName?: string | null;
  },
  fallback?: string | null,
): string {
  const raw =
    (configuration.modelName ?? fallback ?? "").trim() || configuration.modelId;
  if (configuration.providerId === "claude-acp" && raw.startsWith("claude-"))
    return `Claude ${humanizeRawModelId(raw)}`;
  if (
    providerVendor(configuration.providerId) === "Anthropic" &&
    /^(opus|sonnet|haiku|fable)\b/i.test(raw)
  )
    return `Claude ${raw}`;
  if (
    providerVendor(configuration.providerId) === "Moonshot AI" &&
    /^K\d/.test(raw)
  )
    return `Kimi ${raw}`;
  if (providerVendor(configuration.providerId) === "Z.ai") {
    const name = raw
      .replace(/^z\.ai coding plan\//i, "")
      .replace(/^zai-coding-plan\//i, "")
      .trim();
    return /^glm-/i.test(name)
      ? name
          .split("-")
          .map((part, index) =>
            index === 0 ? "GLM" : part.charAt(0).toUpperCase() + part.slice(1),
          )
          .join(" ")
      : name || raw;
  }
  return raw;
}

/** Vendor and provider: the quiet line under a model name. */
export function configurationOrigin(configuration: {
  providerId: string;
}): string {
  return `${providerVendor(configuration.providerId)} · ${configuration.providerId}`;
}

/**
 * What a run that waits for the operator needs from them, from the attempt
 * that parked it: the cause in plain words and the one action that helps.
 * A run the app restarted under resumes with its other tests and leaves the
 * lost one as a gap; a usage limit or a sign-in resumes once it is back;
 * anything else is worth one more try.
 */
export function attentionLabel(
  t: Translate,
  run: {
    state?: string;
    attention?: { outcome: string | null; reason: string } | null;
  },
  /** When the run's window closes, formatted; the label then names the deadline. */
  until?: string,
): string {
  const cause = attentionCause(t, run);
  return until ? `${cause} ${t("attention.window", { until })}` : cause;
}

function attentionCause(
  t: Translate,
  run: {
    state?: string;
    attention?: { outcome: string | null; reason: string } | null;
  },
): string {
  const attention = run.attention;
  if (!attention) return t("attention.unknown");
  const issue = executionIssue(attention);
  if (issue) {
    const reason = t(`attention.${issue}`);
    if (run.state === "running")
      return t("attention.executionContinuing", { reason });
    if (run.state === "needs_attention" || run.state === "paused")
      return t("attention.executionRetry", { reason });
    return reason;
  }
  // A settled attempt can need attention while other repetitions keep going.
  // Resume is unavailable until the run stops; keep the cause visible without
  // presenting an attempt failure as a stopped run.
  if (run.state === "running" && attention.outcome != null) {
    return t("attention.continuing", {
      reason: attentionReason(t, attention),
    });
  }
  if (attention.outcome === "pending_review")
    return judgingFailureLabel(t, attention.reason);
  if (attention.outcome === "dispatch_uncertain")
    return t("attention.restarted");
  if (/benchmark credits/i.test(attention.reason))
    return t("attention.credits");
  const refused = providerRefusal(attention.reason);
  if (refused !== null)
    return refused.notice
      ? t("attention.refusedNotice", { notice: refused.notice })
      : t("attention.refused", { reason: refused.words });
  if (attention.outcome == null && attention.reason.startsWith("{")) {
    try {
      const error = JSON.parse(attention.reason);
      if (
        error.data?.kind === "account_quota_wait" ||
        error.data?.type === "account_quota_wait"
      )
        return t(
          run.state === "running" ? "attention.quotaWait" : "attention.quota",
        );
    } catch {
      // Other diagnostics retain their existing label.
    }
  }
  if (
    attention.outcome === "quota_blocked" ||
    /usage limit|quota|weekly\/monthly limit exhausted/i.test(attention.reason)
  )
    return t("attention.quota");
  if (
    /authorization is being changed|account is already being changed|sign-in is being updated|sign-in.*renews once|sign-in.*renewed (?:once|before)/i.test(
      attention.reason,
    )
  )
    return t("attention.signInWait");
  if (
    /longer than .*sign-in lasts|sign-in does not last as long/i.test(
      attention.reason,
    )
  )
    return t("attention.signInDuration");
  if (/sign-in/i.test(attention.reason)) return t("attention.signIn");
  return t("attention.failed", { reason: attentionReason(t, attention) });
}

/**
 * When the provider refused the account for a reason no usage reset lifts
 * (no balance or plan for the key to spend, billing, an account on hold):
 * its own words, and the host's notice of what can change that where the
 * host gave one. Null otherwise. The run keeps the host's error as JSON
 * after its own sentence.
 */
function providerRefusal(
  reason: string,
): { words: string; notice: string | null } | null {
  if (
    !/insufficient balance|no resource package|insufficient_quota|billing_error|account_on_hold/i.test(
      reason,
    )
  )
    return null;
  const start = reason.indexOf("{");
  let said: unknown = null;
  let notice: unknown = null;
  if (start >= 0) {
    try {
      const error = JSON.parse(reason.slice(start));
      said = error?.data?.refused ?? error?.message;
      // The host writes its notice beside the provider's words it keeps.
      if (typeof error?.data?.refused === "string")
        notice = error?.data?.message;
    } catch {
      // Words outside a host error stay as they are.
    }
  }
  const words = typeof said === "string" ? said : reason.slice(0, 300);
  return {
    words: words.replace(/^Internal error:\s*/i, "").trim(),
    notice: typeof notice === "string" && notice.trim() ? notice.trim() : null,
  };
}

/** Name known provider errors without exposing bridge payloads or account IDs. */
function attentionReason(
  t: Translate,
  attention: { outcome: string | null; reason: string },
): string {
  if (attention.outcome === "pending_review")
    return judgingFailureLabel(t, attention.reason);
  const refused = providerRefusal(attention.reason);
  if (refused !== null) return refused.notice ?? refused.words;
  const reason = attention.reason.trim();
  const structured = reason.startsWith("{");
  let message = structured ? "" : reason;
  if (structured) {
    try {
      const error = JSON.parse(reason);
      if (typeof error.message === "string") message = error.message;
    } catch {
      // Unrecognized diagnostics keep their outcome label.
    }
  }
  if (
    attention.outcome === "infrastructure_failure" &&
    /\brate[ _-]?limit(?:s|ed|ing)?(?:\b|_)|\btoo many requests\b|\b(?:http|status(?: code)?)\s*[:=]?\s*429\b/i.test(
      message,
    )
  )
    return t("attention.rateLimited");
  if (
    attention.outcome === "infrastructure_failure" &&
    !structured &&
    !/^Bridge exited with code \d+$/.test(reason)
  )
    return stateLabel(t, attention.outcome);
  return structured ? stateLabel(t, attention.outcome) : attention.reason;
}
