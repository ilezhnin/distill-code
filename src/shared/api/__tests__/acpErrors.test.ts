import { describe, expect, it } from "vitest";
import { i18n } from "@/shared/i18n";
import { formatAcpErrorMessage, isProviderNotSetError } from "../acpErrors";

describe("formatAcpErrorMessage", () => {
  it("shows the provider's failure title without exposing transport metadata", () => {
    const title =
      "Selected model is at capacity. Please try a different model.";
    const error = {
      message: "Internal error",
      data: {
        accountId: "fixture-account",
        dispatchStarted: true,
        promptNotAccepted: false,
        errorKind: "provider_failure",
        sessionFailure: {
          title,
          severity: "error",
          category: "service",
          actions: ["retry"],
        },
      },
    };
    const original = structuredClone(error);
    expect(formatAcpErrorMessage(error)).toBe(title);
    expect(error).toEqual(original);
  });

  it.each([
    [new Error("Connection closed"), "Connection closed"],
    ["  Connection closed  ", "Connection closed"],
    [
      { message: "Internal error", data: " Provider not set " },
      "Provider not set",
    ],
    [
      { message: "Internal error", data: { message: " Service unavailable " } },
      "Service unavailable",
    ],
    [
      { message: "Connection closed", data: { accountId: "fixture-account" } },
      "Connection closed",
    ],
    [
      {
        message: "Connection closed",
        data: { sessionFailure: { title: " " } },
      },
      "Connection closed",
    ],
    [{ data: { accountId: "fixture-account" } }, "Fallback"],
    [{ data: 42 }, "Fallback"],
    [null, "Fallback"],
  ])("extracts readable text from %j", (error, expected) => {
    expect(formatAcpErrorMessage(error, "Fallback")).toBe(expected);
  });

  it("says the computer ran out of memory instead of showing the crash output", async () => {
    await i18n.loadNamespaces("common");
    const crash =
      "The agent exited with code 3221226505.\nmemory allocation of 1073741824 bytes failed\nnote: run with `RUST_BACKTRACE=1` environment variable to display a backtrace";
    const expected = i18n.t("common:errors.agentOutOfMemory");
    expect(expected).toContain("ran out of memory");
    expect(formatAcpErrorMessage(new Error(crash))).toBe(expected);
    expect(
      formatAcpErrorMessage({
        message: "Internal error",
        data: { message: crash, promptNotAccepted: true },
      }),
    ).toBe(expected);
    // The exit code alone is any abort, not proof of a memory failure.
    const abort = "The agent exited with code 3221226505.";
    expect(formatAcpErrorMessage(new Error(abort))).toBe(abort);
  });

  it("does not serialize cyclic diagnostic data", () => {
    const error = { message: "Connection closed", data: {} };
    error.data = error;
    expect(formatAcpErrorMessage(error)).toBe("Connection closed");
  });

  it("preserves provider recovery without matching diagnostic metadata", () => {
    expect(isProviderNotSetError({ data: "Provider not set" })).toBe(true);
    expect(
      isProviderNotSetError(new Error("Provider not set up correctly")),
    ).toBe(false);
    expect(
      isProviderNotSetError({
        message: "Connection closed",
        data: { debug: "Provider not set" },
      }),
    ).toBe(false);
  });
});
