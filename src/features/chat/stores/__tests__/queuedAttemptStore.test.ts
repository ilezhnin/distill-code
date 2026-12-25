import { beforeEach, expect, it } from "vitest";
import {
  beginQueuedAttempt,
  endQueuedAttempt,
  holdQueuedAttempt,
  queuedAttemptStopSignal,
  useQueuedAttemptStore,
} from "../queuedAttemptStore";

const message = (recordId: string, executorRequestKey?: string) => ({
  recordId,
  payload: {
    text: recordId,
    persona: { kind: "inherit" } as const,
    ...(executorRequestKey ? { executorRequestKey } : {}),
  },
});
const current = () => useQueuedAttemptStore.getState().attemptBySession.chat;

beforeEach(() => useQueuedAttemptStore.setState({ attemptBySession: {} }));

it("gives the two owners of one message one attempt, so a stop reaches both", () => {
  // The background drain prepares it, then its chat is opened and waits.
  const drain = beginQueuedAttempt("chat", message("a"));
  expect(holdQueuedAttempt("chat", message("a"))).toBe(drain);
  expect(beginQueuedAttempt("chat", message("a"))).toBe(drain);
});

it("starts an attempt of its own once the wait for it is over", () => {
  const wait = holdQueuedAttempt("chat", message("a"));
  const attempt = beginQueuedAttempt("chat", message("a"));
  expect(attempt).not.toBe(wait);
  endQueuedAttempt("chat", wait);
  expect(current()).toBe(attempt);
});

it("does not let the end of an old attempt remove the one that followed", () => {
  const first = beginQueuedAttempt("chat", message("a"));
  const second = beginQueuedAttempt("chat", message("b"));
  endQueuedAttempt("chat", first);
  expect(current()).toBe(second);
  endQueuedAttempt("chat", second);
  expect(current()).toBeUndefined();
});

it("signals a stop to the version of the message that was stopped only", () => {
  const attempt = beginQueuedAttempt("chat", message("a", "version-2"));
  expect(queuedAttemptStopSignal("chat", "version-1")).toBeUndefined();
  expect(queuedAttemptStopSignal("other", "version-2")).toBeUndefined();
  expect(queuedAttemptStopSignal("chat", "version-2")).toBe(
    attempt.stop.signal,
  );
});
