import { describe, expect, it } from "vitest";
import { MAX_DYNAMIC_OPTIONS, parsePluginOptions } from "../lib/pluginOptions";

describe("parsePluginOptions", () => {
  it("parses valid options, sanitizes display text, preserves opaque values, and omits cut group field", () => {
    const parsed = parsePluginOptions({
      options: [
        {
          value: "opaque-id-1",
          label: "Studio\tAlpha\n",
          description: "3\u0007 entries",
          badge: { label: "Ready\u0000", tone: "success" },
          disabled: false,
          playable: true,
          group: "CutGroupShouldBeDropped",
        },
        {
          value: "opaque-id-2",
          label: "Draft Beta",
          badge: { label: "Pending", tone: "invalid-tone" },
          disabled: true,
          playable: "yes",
        },
      ],
      selected: "opaque-id-1",
    });

    expect(parsed).toEqual({
      options: [
        {
          value: "opaque-id-1",
          label: "Studio Alpha",
          description: "3 entries",
          badge: { label: "Ready", tone: "success" },
          playable: true,
        },
        {
          value: "opaque-id-2",
          label: "Draft Beta",
          badge: { label: "Pending" },
          disabled: true,
        },
      ],
      selected: "opaque-id-1",
    });
    expect("group" in parsed.options[0]).toBe(false);
  });

  it("supports null and empty selected values while dropping invalid selected values", () => {
    expect(parsePluginOptions({ options: [], selected: null })).toEqual({
      options: [],
      selected: null,
    });
    expect(parsePluginOptions({ options: [], selected: "" })).toEqual({
      options: [],
      selected: "",
    });
    expect(
      parsePluginOptions({ options: [], selected: "bad\u0000id" }),
    ).toEqual({ options: [] });
    expect(
      parsePluginOptions({ options: [], selected: "x".repeat(201) }),
    ).toEqual({ options: [] });
  });

  it("caps output at 200 options and drops malformed or duplicate entries", () => {
    const rawOptions = [
      { value: "", label: "Empty value" },
      { value: "bad\nid", label: "Control char value" },
      { value: "x".repeat(201), label: "Overlong value" },
      { value: "valid-0", label: "   " },
      { value: "dup", label: "First" },
      { value: "dup", label: "Second duplicate" },
      ...Array.from({ length: 250 }, (_, index) => ({
        value: `id-${index}`,
        label: `Label ${index}`,
      })),
    ];

    const parsed = parsePluginOptions({ options: rawOptions });
    expect(parsed.options).toHaveLength(MAX_DYNAMIC_OPTIONS);
    expect(parsed.options[0]).toEqual({ value: "dup", label: "First" });
    expect(parsed.options[1]).toEqual({ value: "id-0", label: "Label 0" });
  });

  it("throws loudly when the top-level payload is malformed", () => {
    expect(() => parsePluginOptions(null)).toThrow("Invalid options payload");
    expect(() => parsePluginOptions([])).toThrow("Invalid options payload");
    expect(() => parsePluginOptions({ options: "not-array" })).toThrow(
      "Invalid options payload",
    );
  });
});
