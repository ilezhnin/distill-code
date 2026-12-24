import { i18n } from "@/shared/i18n";

function getErrorMessage(error: unknown): string {
  if (typeof error === "string") {
    return error.trim();
  }

  if (error instanceof Error) {
    return error.message.trim();
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message.trim();
  }

  return "";
}

/**
 * What a Rust agent prints as it aborts because an allocation was refused. Its
 * exit code (0xC0000409) is any abort, so only this line proves the cause.
 */
const OUT_OF_MEMORY_PATTERN = /\bmemory allocation of \d+ bytes failed\b/;

/** The text of an ACP error the operator reads. */
export function formatAcpErrorMessage(
  error: unknown,
  fallback = "Unknown error",
): string {
  const text = readAcpErrorMessage(error, fallback);
  return OUT_OF_MEMORY_PATTERN.test(text)
    ? i18n.t("common:errors.agentOutOfMemory")
    : text;
}

function readAcpErrorMessage(error: unknown, fallback: string): string {
  const message = getErrorMessage(error);
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = error.data;
    if (typeof data === "string") {
      const detail = data.trim();
      if (detail) {
        return detail;
      }
    } else if (typeof data === "object" && data !== null) {
      // ACP failure titles are intended for the operator. Keep transport and
      // account metadata on the original error, out of the transcript/toasts.
      if ("sessionFailure" in data) {
        const failure = data.sessionFailure;
        if (
          typeof failure === "object" &&
          failure !== null &&
          "title" in failure &&
          typeof failure.title === "string" &&
          failure.title.trim()
        ) {
          return failure.title.trim();
        }
      }
      return getErrorMessage(data) || message || fallback;
    }
  }

  return message || fallback;
}

// Match "provider not set" only where "set" is the complete trailing word, not
// the start of a phrase like "provider not set up correctly". The `\b` rejects
// "set"-prefixed words (e.g. "settings") and the negative lookahead rejects the
// "set up" case a plain substring match would otherwise accept — a false
// positive here silently discards the current session onto a fresh one.
const PROVIDER_NOT_SET_PATTERN = /provider not set\b(?!\s+up\b)/i;

/**
 * True when an ACP error indicates the session's live provider is unset. Goose
 * reports this as `"Provider not set"`, usually wrapped as
 * `"Failed to get provider: Provider not set"`, when a provider failed to
 * construct (e.g. the default databricks provider on a machine with no Block
 * auth). Provider and model switches read the current provider before applying
 * a change, so a stranded session reports this for every switch attempt — the
 * signal callers use to recover by recreating the session on a fresh provider
 * rather than reconfiguring the dead one in place.
 */
export function isProviderNotSetError(error: unknown): boolean {
  return PROVIDER_NOT_SET_PATTERN.test(formatAcpErrorMessage(error, ""));
}

/**
 * True when the host withdrew the failed prompt from its session's history
 * (`data.promptNotAccepted`): the turn failed before the agent produced
 * anything, so the session holds no trace of the prompt and a reload replays
 * the conversation without it.
 */
export function isPromptWithdrawnError(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("data" in error)) return false;
  const data = error.data;
  return (
    typeof data === "object" &&
    data !== null &&
    "promptNotAccepted" in data &&
    data.promptNotAccepted === true
  );
}
