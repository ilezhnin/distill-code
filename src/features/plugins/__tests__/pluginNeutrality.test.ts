import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import en from "@/shared/i18n/locales/en/plugins.json";
import es from "@/shared/i18n/locales/es/plugins.json";

const FEATURE_DIR = resolve(__dirname, "..");
const LOCALES_DIR = resolve(__dirname, "../../../shared/i18n/locales");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function keys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key),
  );
}

const sources = sourceFiles(FEATURE_DIR);
const shipped = [
  ...sources,
  join(LOCALES_DIR, "en/plugins.json"),
  join(LOCALES_DIR, "es/plugins.json"),
].map((path) => ({ path, text: readFileSync(path, "utf8") }));

describe("plugin host neutrality", () => {
  it("finds the feature's sources", () => {
    expect(sources.length).toBeGreaterThanOrEqual(8);
  });

  it("names no particular plugin or what one is for", () => {
    // Words of features a plugin may bring. The host knows none of them.
    const particular =
      /\b(voice|speech|dictat\w*|transcri\w*|tts|stt|companion\w*|persona\w*|seasonal\w*|listening)\b/i;
    for (const { path, text } of shipped) {
      expect(particular.exec(text)?.[0], path).toBeUndefined();
    }
  });

  it("runs no code a plugin supplies", () => {
    const execution =
      /dangerouslySetInnerHTML|\beval\s*\(|new Function\b|\bimport\s*\(\s*[^"'\s]|<script|<iframe|\.innerHTML\b|\bsrcDoc\b/;
    for (const { path, text } of shipped) {
      expect(execution.exec(text)?.[0], path).toBeUndefined();
    }
  });

  it("has the same strings in English and Spanish", () => {
    expect(keys(es).sort()).toEqual(keys(en).sort());
    for (const key of keys(en)) {
      const read = (bundle: unknown) =>
        key
          .split(".")
          .reduce<unknown>(
            (node, part) => (node as Record<string, unknown>)[part],
            bundle,
          );
      expect(read(en), key).toBeTypeOf("string");
      expect(read(es), key).not.toBe("");
      const placeholders = (text: unknown) =>
        (String(text).match(/\{\{\w+\}\}/g) ?? []).sort();
      expect(placeholders(read(es)), key).toEqual(placeholders(read(en)));
    }
  });
});
