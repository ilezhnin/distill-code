#!/usr/bin/env node
/**
 * The app's core names no particular plugin.
 *
 * What a plugin is for is the plugin's own business: the host carries text,
 * annotations and commands and knows no plugin by name. This check fails when
 * code under `src/` or `src-tauri/src/` branches on one of the names below:
 * an identifier-like string (`"voice"`, `"voice_conversation"`,
 * `"plugin.companions"`) or, for a product name, any mention in code at all.
 *
 * Comments, prose strings with spaces, test files and the test module at the
 * end of a Rust file are not code that branches and are not read. The files
 * in LEGACY_STORED_MESSAGES still read messages an older version stored and
 * are allowed their one name.
 *
 * Usage: node scripts/check-plugin-neutral-core.mjs [root]
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Names of plugins and of what they are for. */
export const NAMES = ["voice", "companions", "kittentts", "seasonal"];
/** Product names: any mention in code is a finding, quoted or not. */
const PRODUCT_NAMES = ["kittentts"];

export const SCANNED_ROOTS = ["src", "src-tauri/src"];
const SCANNED_FILE = /\.(?:ts|tsx|js|jsx|mjs|rs|json)$/;
const TEST_FILE = /(?:\.test\.[a-z]+|\.spec\.[a-z]+|_tests?\.rs)$/;
const TEST_DIRS = new Set(["__tests__", "tests", "test", "test_support"]);

/**
 * Files that read the origin an older version stamped on stored messages,
 * each with the only literals it may hold.
 */
export const LEGACY_STORED_MESSAGES = {
  "src/shared/types/messages.ts": ["voice_conversation"],
  "src/features/chat/lib/replaySanitizer.ts": ["voice_conversation"],
  "src/features/chat/ui/MessageTimeline.tsx": ["voice_conversation"],
  "src/features/chat/ui/messageTimelineShared.tsx": [
    "voice_conversation",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the literal as that file writes it
    "voice:${voiceSubmissionKey}",
  ],
};

const NAME = new RegExp(`(?<![a-z0-9])(?:${NAMES.join("|")})(?![a-z0-9])`, "i");
const PRODUCT = new RegExp(PRODUCT_NAMES.join("|"), "i");
const STRING =
  /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`/g;
const IDENTIFIER_LIKE = /^[A-Za-z0-9_.:\-/${}]+$/;

/** `source` without its comments, line for line. */
export function withoutComments(source, onExpression) {
  let index = 0;
  let line = 0;
  function code(nested = false) {
    let out = "";
    let depth = 0;
    let quote = null;
    while (index < source.length) {
      const char = source[index++];
      if (char === "\n") line++;
      const next = source[index];
      if (quote) {
        if (onExpression && quote === "`" && char === "$" && next === "{") {
          index++;
          const start = line;
          const expression = code(true);
          // Scan the executable part separately. Keep simple substitutions
          // intact for the exact legacy identifier allowlist.
          onExpression(expression, start);
          const body = IDENTIFIER_LIKE.test(expression)
            ? expression
            : expression.replace(/[^\n]/g, "");
          out += `\${${body}}`;
        } else {
          out += char;
          if (char === "\\") {
            if (next === "\n") line++;
            out += source[index++] ?? "";
          } else if (char === quote || (char === "\n" && quote !== "`"))
            quote = null;
        }
      } else if (char === '"' || char === "'" || char === "`") {
        quote = char;
        out += char;
      } else if (char === "/" && next === "/") {
        while (index < source.length && source[index] !== "\n") index++;
      } else if (char === "/" && next === "*") {
        const end = source.indexOf("*/", index + 1);
        const stop = end === -1 ? source.length : end + 2;
        const breaks = source.slice(index, stop).replace(/[^\n]/g, "");
        out += breaks;
        line += breaks.length;
        index = stop;
      } else {
        if (nested && char === "}" && depth-- === 0) break;
        if (char === "{") depth++;
        out += char;
      }
    }
    return out;
  }
  return code();
}

/** A Rust file up to the test module that ends it. */
function withoutRustTests(source) {
  const start = source.search(
    /^#\[cfg\((?:all\()?test\b[^\n]*\n\s*(?:pub )?mod /m,
  );
  return start === -1 ? source : source.slice(0, start);
}

/** What `source`, the text of the file `path`, holds that names a plugin. */
export function findingsIn(path, source) {
  const key = path.split(sep).join("/");
  const allowed = LEGACY_STORED_MESSAGES[key] ?? [];
  const findings = [];
  function scan(text, offset = 0) {
    text.split("\n").forEach((line, index) => {
      const quoted = [];
      for (const match of line.matchAll(STRING)) {
        const literal = match[1] ?? match[2] ?? match[3] ?? "";
        quoted.push(match[0]);
        const named =
          (IDENTIFIER_LIKE.test(literal) && NAME.test(literal)) ||
          PRODUCT.test(literal);
        if (named && !allowed.includes(literal)) {
          findings.push({ path: key, line: offset + index + 1, text: literal });
        }
      }
      const bare = quoted.reduce(
        (rest, literal) => rest.replace(literal, ""),
        line,
      );
      const product = PRODUCT.exec(bare);
      if (product) {
        findings.push({
          path: key,
          line: offset + index + 1,
          text: product[0],
        });
      }
    });
  }
  if (key.endsWith(".rs")) scan(withoutComments(withoutRustTests(source)));
  else if (key.endsWith(".json")) scan(source);
  else scan(withoutComments(source, scan));
  return findings;
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return TEST_DIRS.has(entry.name) ? [] : files(path);
    }
    return SCANNED_FILE.test(entry.name) && !TEST_FILE.test(entry.name)
      ? [path]
      : [];
  });
}

/** Every finding below `root`, and how many files were read. */
export function check(root) {
  const scanned = SCANNED_ROOTS.flatMap((dir) => files(join(root, dir)));
  const findings = scanned.flatMap((path) =>
    findingsIn(relative(root, path), readFileSync(path, "utf8")),
  );
  return { scanned: scanned.length, findings };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const root = resolve(
    process.argv[2] ?? join(fileURLToPath(import.meta.url), "../.."),
  );
  const { scanned, findings } = check(root);
  if (scanned === 0) {
    console.error(`check-plugin-neutral-core: no source files below ${root}`);
    process.exit(2);
  }
  if (findings.length > 0) {
    console.error("The app's core names a particular plugin:");
    for (const finding of findings) {
      console.error(`  ${finding.path}:${finding.line}  ${finding.text}`);
    }
    console.error(
      "Carry what the plugin needs through the plugin host instead of branching on its name.",
    );
    process.exit(1);
  }
  console.log(
    `check-plugin-neutral-core: ${scanned} files, no plugin is named.`,
  );
}
