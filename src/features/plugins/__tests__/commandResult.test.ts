import { describe, expect, it } from "vitest";
import {
  MAX_RESULT_ITEMS,
  MAX_RESULT_ROWS,
  parseCommandOutput,
  parseStructuredCommandResult,
} from "../lib/commandResult";

const WORDS = { yes: "Yes", no: "No", nothing: "None" };

describe("parseStructuredCommandResult", () => {
  it("parses valid status-list payloads and sanitizes control characters", () => {
    const parsed = parseStructuredCommandResult({
      kind: "status-list",
      summary: "All\u0007 engines\nchecked",
      items: [
        {
          label: "Primary\tengine",
          status: "ready",
          statusLabel: "Ready\u0000",
          detail: "Loaded\r\nlocally",
          meta: "v1.0\u001b[31m",
        },
        {
          label: "Secondary",
          status: "warning",
          statusLabel: "Missing files",
        },
      ],
    });

    expect(parsed).toEqual({
      kind: "status-list",
      summary: "All engines checked",
      items: [
        {
          label: "Primary engine",
          status: "ready",
          statusLabel: "Ready",
          detail: "Loaded locally",
          meta: "v1.0 [31m",
        },
        {
          label: "Secondary",
          status: "warning",
          statusLabel: "Missing files",
        },
      ],
    });
  });

  it("parses valid key-value payloads with tone and mono flags", () => {
    const parsed = parseStructuredCommandResult({
      kind: "key-value",
      summary: "Lookup result",
      rows: [
        { label: "Profile", value: "Studio", tone: "success" },
        { label: "Mode", value: "exact", tone: "muted", mono: true },
        { label: "Bad tone", value: "ignored", tone: "rainbow" },
      ],
    });

    expect(parsed).toEqual({
      kind: "key-value",
      summary: "Lookup result",
      rows: [
        { label: "Profile", value: "Studio", tone: "success" },
        { label: "Mode", value: "exact", tone: "muted", mono: true },
        { label: "Bad tone", value: "ignored" },
      ],
    });
  });

  it("caps status-list items and key-value rows at 100 entries", () => {
    const manyItems = Array.from({ length: 150 }, (_, index) => ({
      label: `Item ${index}`,
      status: "info",
      statusLabel: "OK",
    }));
    const statusParsed = parseStructuredCommandResult({
      kind: "status-list",
      items: manyItems,
    });
    expect(statusParsed?.kind).toBe("status-list");
    if (statusParsed?.kind === "status-list") {
      expect(statusParsed.items).toHaveLength(MAX_RESULT_ITEMS);
      expect(statusParsed.items[99].label).toBe("Item 99");
    }

    const manyRows = Array.from({ length: 140 }, (_, index) => ({
      label: `Key ${index}`,
      value: `Val ${index}`,
    }));
    const kvParsed = parseStructuredCommandResult({
      kind: "key-value",
      rows: manyRows,
    });
    expect(kvParsed?.kind).toBe("key-value");
    if (kvParsed?.kind === "key-value") {
      expect(kvParsed.rows).toHaveLength(MAX_RESULT_ROWS);
      expect(kvParsed.rows[99].label).toBe("Key 99");
    }
  });

  it("returns null on unknown kind, malformed shapes, or all-invalid entries", () => {
    expect(parseStructuredCommandResult(null)).toBeNull();
    expect(parseStructuredCommandResult("plain text")).toBeNull();
    expect(
      parseStructuredCommandResult({ kind: "table", rows: [] }),
    ).toBeNull();
    expect(
      parseStructuredCommandResult({ kind: "status-list", items: "nope" }),
    ).toBeNull();
    expect(
      parseStructuredCommandResult({ kind: "key-value", rows: {} }),
    ).toBeNull();
    expect(
      parseStructuredCommandResult({
        kind: "status-list",
        items: [{ label: "Bad", status: "unknown", statusLabel: "X" }],
      }),
    ).toBeNull();
    expect(
      parseStructuredCommandResult({
        kind: "key-value",
        rows: [{ label: "", value: "missing label" }],
      }),
    ).toBeNull();
  });
});

describe("parseCommandOutput", () => {
  it("returns structured output when valid and falls back cleanly for legacy payloads", () => {
    const structured = parseCommandOutput(
      {
        kind: "key-value",
        rows: [{ label: "Match", value: "Exact" }],
      },
      WORDS,
    );
    expect(structured).toEqual({
      kind: "structured",
      data: {
        kind: "key-value",
        rows: [{ label: "Match", value: "Exact" }],
      },
    });

    const legacy = parseCommandOutput(
      { status: "ok\u0007", active: true },
      WORDS,
    );
    expect(legacy).toEqual({
      kind: "legacy",
      text: "Status: ok \nActive: Yes",
    });

    // Empty / null yields null
    expect(parseCommandOutput(null, WORDS)).toBeNull();
    expect(parseCommandOutput({}, WORDS)).toBeNull();
  });
});
