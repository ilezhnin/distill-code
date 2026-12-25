/**
 * The leading annotation marker, read the way the plugin host reads it
 * (`src-tauri/src/services/plugin_host/markers.rs`): the cases below are the
 * ones its tests use.
 */
import { describe, expect, it } from "vitest";

import {
  ANNOTATION_EMOTIONS,
  readLeadingAnnotation,
  stripLeadingAnnotationMarker,
} from "./protocolFences";

describe("the leading annotation marker", () => {
  it("is read and cut with the space after it, for every emotion", () => {
    expect(ANNOTATION_EMOTIONS).toEqual([
      "neutral",
      "warm",
      "excited",
      "serious",
      "sad",
      "playful",
    ]);
    for (const slug of ANNOTATION_EMOTIONS) {
      const text = `[[annotation:emotion=${slug}]] \n Hello [[there]]`;
      expect(readLeadingAnnotation(text)).toEqual({
        annotations: [{ key: "emotion", value: slug }],
        text: "Hello [[there]]",
        pending: false,
      });
      expect(stripLeadingAnnotationMarker(text)).toBe("Hello [[there]]");
      expect(stripLeadingAnnotationMarker(text, true)).toBe("Hello [[there]]");
    }
  });

  it("leaves text that is no marker as it was written", () => {
    for (const text of [
      "Hello",
      " [[annotation:emotion=warm]] late",
      "[[annotation:emotion=angry]] unknown value",
      "[[annotation:mood=warm]] unknown key",
      "[[annotation:emotion=Warm]] upper case",
      "[[annotation:emotion=warm] one bracket",
      "[[annotation:emotion= warm]] space inside",
      "[[note]] other brackets",
    ]) {
      expect(readLeadingAnnotation(text), text).toEqual({
        annotations: [],
        text,
        pending: false,
      });
      expect(stripLeadingAnnotationMarker(text), text).toBe(text);
      expect(stripLeadingAnnotationMarker(text, true), text).toBe(text);
    }
  });

  it("reads only the first marker", () => {
    expect(
      stripLeadingAnnotationMarker(
        "[[annotation:emotion=sad]][[annotation:emotion=warm]] twice",
      ),
    ).toBe("[[annotation:emotion=warm]] twice");
  });

  it("shows nothing of a reply whose start may still become a marker", () => {
    const whole = "[[annotation:emotion=playful]]\n";
    for (let end = 1; end <= whole.length; end += 1) {
      const start = whole.slice(0, end);
      expect(readLeadingAnnotation(start).pending, start).toBe(true);
      expect(stripLeadingAnnotationMarker(start, true), start).toBe("");
    }
    expect(stripLeadingAnnotationMarker(`${whole}Hi`, true)).toBe("Hi");
    // A reply that ended there is shown as it was written.
    expect(stripLeadingAnnotationMarker("[[annot")).toBe("[[annot");
    expect(stripLeadingAnnotationMarker(whole)).toBe("");
  });

  it("shows at once a start that cannot become a marker", () => {
    for (const text of [
      "[x",
      "[[b",
      "[[annotation:Emotion",
      "[[annotation:emotion=warm x",
      "[[annotation:emotion=warm]x",
      `[[annotation:${"a".repeat(42)}`,
    ]) {
      expect(readLeadingAnnotation(text).pending, text).toBe(false);
      expect(stripLeadingAnnotationMarker(text, true), text).toBe(text);
    }
  });
});
