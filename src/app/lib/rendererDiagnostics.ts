import { writeDiagnosticEvent } from "@/shared/api/diagnostics";

const MAX_TEXT_LENGTH = 4096;
const SECRET_VALUE_PATTERN =
  /\b(authorization|refresh_token|access_token|secret_key|api_key|apikey|password|secret|token)\b\s*[:=]\s*(['"]?)[^,\s;&'"]+/gi;

interface RendererDiagnosticsContext {
  windowKind: "main";
}

let installed = false;
let context: RendererDiagnosticsContext = { windowKind: "main" };

export function installRendererDiagnostics(
  nextContext: RendererDiagnosticsContext,
) {
  context = nextContext;
  if (installed || typeof window === "undefined") {
    return () => {};
  }

  installed = true;
  const stopObserving = observeUiDelays();
  window.addEventListener("error", handleWindowError);
  window.addEventListener("unhandledrejection", handleUnhandledRejection);
  return () => {
    window.removeEventListener("error", handleWindowError);
    window.removeEventListener("unhandledrejection", handleUnhandledRejection);
    installed = false;
    stopObserving?.();
  };
}

// Aggregate only timings. A burst must not create another burst of IPC,
// and neither event targets nor script URLs belong in the log.
function observeUiDelays() {
  if (typeof PerformanceObserver === "undefined") return;
  const types = PerformanceObserver.supportedEntryTypes;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let longTasks = 0;
  let longestTaskMs = 0;
  let slowestInputMs = 0;
  const observer = new PerformanceObserver((list) => {
    if (document.hidden) return;
    for (const entry of list.getEntries()) {
      if (entry.entryType === "longtask") {
        longTasks++;
        longestTaskMs = Math.max(longestTaskMs, Math.round(entry.duration));
      } else if (["pointerdown", "click", "keydown"].includes(entry.name)) {
        slowestInputMs = Math.max(slowestInputMs, Math.round(entry.duration));
      }
    }
    if (timer !== undefined || (!longTasks && !slowestInputMs)) return;
    timer = setTimeout(() => {
      timer = undefined;
      void writeDiagnosticEvent({
        level: "warn",
        category: "renderer",
        event: "ui_delay",
        elapsedMs: Math.max(longestTaskMs, slowestInputMs),
        fields: { longTasks, longestTaskMs, slowestInputMs },
      }).catch((error) => console.warn("Failed to log UI delay", error));
      longTasks = longestTaskMs = slowestInputMs = 0;
    }, 5000);
  });
  if (types.includes("longtask")) observer.observe({ type: "longtask" });
  if (types.includes("event")) {
    const inputTiming = { type: "event", durationThreshold: 48 };
    observer.observe(inputTiming);
  }
  return () => {
    observer.disconnect();
    clearTimeout(timer);
  };
}

export function reportRendererError(
  event: string,
  error: unknown,
  extraFields: Record<
    string,
    string | number | boolean | null | undefined
  > = {},
) {
  const normalized = normalizeError(error);
  void writeDiagnosticEvent({
    level: "error",
    category: "renderer",
    event,
    fields: {
      windowKind: context.windowKind,
      ...normalized,
      ...sanitizeFields(extraFields),
    },
  }).catch((writeError) => {
    console.warn("Failed to write renderer diagnostic event:", writeError);
  });
}

// Chromium dispatches this as a window `error` (no error object, only the
// message) when it defers a ResizeObserver notification to the next frame.
// Nothing is lost and nothing failed, so it is not an app error; logged as one
// it buried the real renderer errors (97 of them in 41 h of one install).
const RESIZE_OBSERVER_DEFERRED_NOTICE =
  "ResizeObserver loop completed with undelivered notifications.";

function handleWindowError(event: ErrorEvent) {
  if (event.error == null && event.message === RESIZE_OBSERVER_DEFERRED_NOTICE)
    return;
  reportRendererError("window_error", event.error ?? event.message, {
    filename: event.filename,
    lineNumber: event.lineno,
    columnNumber: event.colno,
  });
}

function handleUnhandledRejection(event: PromiseRejectionEvent) {
  reportRendererError("unhandled_rejection", event.reason);
}

function normalizeError(
  error: unknown,
): Record<string, string | number | boolean | null> {
  if (error instanceof Error) {
    return {
      errorName: sanitizeText(error.name),
      message: sanitizeText(error.message),
      stack: sanitizeText(error.stack ?? ""),
    };
  }

  if (typeof error === "string") {
    return {
      errorName: "Error",
      message: sanitizeText(error),
      stack: "",
    };
  }

  return {
    errorName: "NonError",
    message: sanitizeText(Object.prototype.toString.call(error)),
    stack: "",
  };
}

function sanitizeFields(
  fields: Record<string, string | number | boolean | null | undefined>,
) {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(
        (entry): entry is [string, string | number | boolean | null] =>
          entry[1] !== undefined,
      )
      .map(([key, value]) => [
        key,
        typeof value === "string" ? sanitizeText(value) : value,
      ]),
  );
}

function sanitizeText(value: string): string {
  return truncate(value.replace(SECRET_VALUE_PATTERN, "$1=[redacted]"));
}

function truncate(value: string): string {
  if (value.length <= MAX_TEXT_LENGTH) {
    return value;
  }
  return `${value.slice(0, MAX_TEXT_LENGTH)}...`;
}
