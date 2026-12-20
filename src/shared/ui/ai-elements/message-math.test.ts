import { describe, expect, it } from "vitest";
import { prepareMessageMath } from "./message-math";

describe("prepareMessageMath", () => {
  it("converts bracket display equations into $$ display blocks", () => {
    const input = "Result:\n\\[\\frac{x^2}{100} \\le y\\]\nDone.";
    const output = prepareMessageMath(input);
    expect(output).toContain("$$\n\\frac{x^2}{100} \\le y\n$$");
    expect(output).not.toContain("\\[");
    expect(output).not.toContain("\\]");
  });

  it("normalizes allowlisted standalone TeX symbols outside equations", () => {
    expect(prepareMessageMath("A $\\to$ B and x $\\le$ y")).toBe(
      "A → B and x ≤ y",
    );
  });

  it("keeps general single-dollar currency and shell variables literal", () => {
    const text = "Costs $4 / $20 and uses $HOME/$PATH.";
    expect(prepareMessageMath(text)).toBe(text);
  });

  it("protects code spans, fenced blocks, links, headings, tables, and raw HTML", () => {
    const fenced = "```tex\n\\[x^2\\] $\\to$\n```";
    expect(prepareMessageMath(fenced)).toBe(fenced);

    const inline = "Use `\\[x^2\\]` and `$\\to$` literally.";
    expect(prepareMessageMath(inline)).toBe(inline);

    const heading = "## Title \\[x^2\\]";
    expect(prepareMessageMath(heading)).toBe(heading);

    const table = "| a | b |\n| - | - |\n| \\[x^2\\] | 1 |";
    expect(prepareMessageMath(table)).toBe(table);

    const htmlCode = "<code>\\[x^2\\]</code>";
    expect(prepareMessageMath(htmlCode)).toBe(htmlCode);
  });

  it("preserves list indentation and blockquote prefixes around display equations", () => {
    const quoted = "> Intro\n> \\[a + b = c\\]\n> Outro";
    const result = prepareMessageMath(quoted);
    expect(result).toContain("> $$\n> a + b = c\n> $$");
  });

  it("leaves incomplete or escaped bracket delimiters untouched", () => {
    expect(prepareMessageMath("Unclosed \\[x + 1")).toBe("Unclosed \\[x + 1");
    expect(prepareMessageMath("Escaped \\\\[x + 1\\\\]")).toBe(
      "Escaped \\\\[x + 1\\\\]",
    );
  });

  it("skips normalization above the 128K character safety cap", () => {
    const large = `${"a".repeat(128_001)}\\[x^2\\]`;
    expect(prepareMessageMath(large)).toBe(large);
  });
});
