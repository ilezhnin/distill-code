import { describe, expect, it } from "vitest";
import {
  collectionFlagMatches,
  formatConfirmDescriptor,
  interpolateConfirmText,
  MAX_COLLECTION_CHILDREN,
  MAX_COLLECTION_ITEMS,
  MAX_ITEM_BADGES,
  parseCollectionChildren,
  parseCollectionItems,
} from "../lib/pluginCollection";

describe("parseCollectionItems", () => {
  it("parses valid items, caps badges at 3, sanitizes text, and validates flags and count", () => {
    const items = parseCollectionItems({
      items: [
        {
          id: "item-1",
          title: "Alpha\tProfile",
          subtitle: "Line\r\none",
          meta: "3 entries\u0007",
          count: 3,
          badges: [
            { label: "Ready", tone: "success" },
            { label: "Default", tone: "default" },
            { label: "Local", tone: "info" },
            { label: "FourthDropped", tone: "warning" },
          ],
          flags: { isDefault: true, ready: false, "bad key": true, num: 1 },
          warning: "Check\u0000 settings",
          previewChild: "child-1",
        },
      ],
    });

    expect(items).toEqual([
      {
        id: "item-1",
        title: "Alpha Profile",
        subtitle: "Line one",
        meta: "3 entries",
        count: 3,
        badges: [
          { label: "Ready", tone: "success" },
          { label: "Default", tone: "default" },
          { label: "Local", tone: "info" },
        ],
        flags: { isDefault: true, ready: false },
        warning: "Check settings",
        previewChild: "child-1",
      },
    ]);
    expect(items[0].badges).toHaveLength(MAX_ITEM_BADGES);
  });

  it("caps parent items at 500 and drops duplicates, bad IDs, and negative counts", () => {
    const raw = [
      { id: "", title: "Empty id" },
      { id: "bad\nid", title: "Control char id" },
      { id: "dup", title: "First" },
      { id: "dup", title: "Second" },
      { id: "neg", title: "Negative", count: -2, previewChild: "bad\nid" },
      { id: "float", title: "Float", count: 1.5 },
      ...Array.from({ length: 550 }, (_, index) => ({
        id: `row-${index}`,
        title: `Row ${index}`,
      })),
    ];

    const items = parseCollectionItems({ items: raw });
    expect(items).toHaveLength(MAX_COLLECTION_ITEMS);
    expect(items[0]).toEqual({ id: "dup", title: "First" });
    expect(items[1]).toEqual({ id: "neg", title: "Negative" });
    expect(items[2]).toEqual({ id: "float", title: "Float" });
  });

  it("throws loudly on malformed top-level collection payload", () => {
    expect(() => parseCollectionItems(null)).toThrow(
      "Invalid collection payload",
    );
    expect(() => parseCollectionItems({ items: {} })).toThrow(
      "Invalid collection payload",
    );
  });
});

describe("parseCollectionChildren", () => {
  it("parses children, bounds pagination cursor, and strictly omits durationMs", () => {
    const page = parseCollectionChildren({
      items: [
        {
          id: "child-1",
          title: "Take 1",
          tag: { label: "Primary", tone: "info" },
          text: "Sample\ttext\nline",
          meta: "0:06.4 · mono",
          playable: true,
          durationMs: 6400,
          deleteWarning: "Last required entry.",
        },
      ],
      more: true,
      next: "cursor-opaque-1",
    });

    expect(page).toEqual({
      items: [
        {
          id: "child-1",
          title: "Take 1",
          tag: { label: "Primary", tone: "info" },
          text: "Sample text line",
          meta: "0:06.4 · mono",
          playable: true,
          deleteWarning: "Last required entry.",
        },
      ],
      more: true,
      next: "cursor-opaque-1",
    });
    expect("durationMs" in page.items[0]).toBe(false);
  });

  it("disables more when next cursor is missing or contains control characters, and caps children at 200", () => {
    const invalidCursor = parseCollectionChildren({
      items: [],
      more: true,
      next: "bad\ncursor",
    });
    expect(invalidCursor).toEqual({ items: [], more: false, next: null });

    const missingCursor = parseCollectionChildren({
      items: [],
      more: true,
      next: "",
    });
    expect(missingCursor).toEqual({ items: [], more: false, next: null });

    const large = parseCollectionChildren({
      items: Array.from({ length: 240 }, (_, index) => ({
        id: `c-${index}`,
        text: `Entry ${index}`,
      })),
    });
    expect(large.items).toHaveLength(MAX_COLLECTION_CHILDREN);
  });

  it("throws loudly on malformed children payload", () => {
    expect(() => parseCollectionChildren(undefined)).toThrow(
      "Invalid collection children payload",
    );
    expect(() => parseCollectionChildren({ items: "bad" })).toThrow(
      "Invalid collection children payload",
    );
  });
});

describe("confirm interpolation and flag matching", () => {
  it("interpolates {title} and {count} in a single pass without double substitution", () => {
    expect(
      interpolateConfirmText("Delete {title} and its {count} entries?", {
        title: "Studio {count}",
        count: 3,
      }),
    ).toBe("Delete Studio {count} and its 3 entries?");

    expect(
      interpolateConfirmText("Remove {title} ({count})", {
        title: "{title}",
        count: -4,
      }),
    ).toBe("Remove {title} (0)");

    expect(
      formatConfirmDescriptor(
        {
          title: "Delete {title}?",
          description: "Removes {title} and {count} items.",
          confirmLabel: "Delete\titem",
        },
        { title: "Pack {count}", count: 5 },
      ),
    ).toEqual({
      title: "Delete Pack {count}?",
      description: "Removes Pack {count} and 5 items.",
      confirmLabel: "Delete item",
    });
  });

  it("evaluates positive and negated whenFlag expressions", () => {
    expect(collectionFlagMatches(undefined, undefined)).toBe(true);
    expect(collectionFlagMatches("isDefault", { isDefault: true })).toBe(true);
    expect(collectionFlagMatches("isDefault", { isDefault: false })).toBe(
      false,
    );
    expect(collectionFlagMatches("!isDefault", { isDefault: false })).toBe(
      true,
    );
    expect(collectionFlagMatches("!isDefault", undefined)).toBe(true);
    expect(collectionFlagMatches("!isDefault", { isDefault: true })).toBe(
      false,
    );
  });
});
