import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import {
  LEGACY_STORED_MESSAGES,
  check,
  findingsIn,
  withoutComments,
} from "./check-plugin-neutral-core.mjs";

const texts = (path, source) =>
  findingsIn(path, source).map((finding) => finding.text);

test("a branch on a plugin's name is a finding", () => {
  assert.deepEqual(texts("src/a.ts", 'if (id === "voice") run();'), ["voice"]);
  assert.deepEqual(texts("src/a.ts", "const kind = 'plugin.companions';"), [
    "plugin.companions",
  ]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
  const template = "const key = `voice:${id}`;";
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the literal it holds
  assert.deepEqual(texts("src/a.ts", template), ["voice:${id}"]);
  assert.deepEqual(
    texts(
      "src-tauri/src/a.rs",
      'match origin { "voice_conversation" => 1, _ => 0 }',
    ),
    ["voice_conversation"],
  );
  assert.deepEqual(texts("src/a.json", '{ "Voice": "On" }'), ["Voice"]);
  // A product name is a finding wherever code holds it.
  assert.deepEqual(texts("src/a.ts", "import { say } from './kittenTTS';"), [
    "./kittenTTS",
  ]);
  assert.deepEqual(
    texts("src/a.ts", 'const hint = "Uses the KittenTTS engine";'),
    ["Uses the KittenTTS engine"],
  );
  assert.deepEqual(texts("src-tauri/src/a.rs", "fn start_kittentts() {}"), [
    "kittentts",
  ]);
  const [finding] = findingsIn("src/a.ts", '\n\nconst a = "voice";');
  assert.deepEqual(finding, { path: "src/a.ts", line: 3, text: "voice" });
});

test("audit_fe_17_regression checks code inside nested templates", () => {
  const source = [
    "const label = `outer ${`nested ${`inner ${",
    '  format({ id: "}" }, /* } */ id === "voice")',
    "}`}`}`;",
  ].join("\n");
  assert.deepEqual(findingsIn("src/a.ts", source), [
    { path: "src/a.ts", line: 2, text: "voice" },
  ]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: source under test
  assert.deepEqual(texts("src/a.ts", '`label ${id === "voice"}`'), ["voice"]);
});

test("audit_fe_17_control ignores prose, escaped interpolation and neutral code", () => {
  for (const source of [
    '`plain "voice" text`',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source under test
    '`escaped \\${id === "voice"}`',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: source under test
    '`outer ${`nested ${id === "generic" /* "voice" */}`}`',
  ]) {
    assert.deepEqual(texts("src/a.ts", source), []);
  }
  assert.deepEqual(texts("src/a.ts", 'id === "voice"'), ["voice"]);
});

test("seasonal identifiers are findings only as complete name segments", () => {
  for (const name of [
    "seasonal",
    "plugin.Seasonal",
    "flock:seasonal-themes:v1",
    "seasonal_completion_sound_failed",
    "shared/seasonal/audio",
  ]) {
    assert.deepEqual(texts("src/a.ts", JSON.stringify(name)), [name]);
  }
  assert.deepEqual(texts("src/a.ts", '"seasonality"'), []);
  assert.deepEqual(texts("src/a.ts", '"unseasonal"'), []);
  assert.deepEqual(texts("src/a.ts", '"seasonal colors"'), []);
  assert.deepEqual(texts("src/a.ts", '// "seasonal"'), []);
});

test("prose, comments and other words are not findings", () => {
  for (const source of [
    '// the "voice" plugin reads this',
    '/* "companions"\n   "voice" */ const a = 1;',
    'const hint = "write in their own voice";',
    'const total = "invoice";',
    'const model = "voicebox";',
    "const getVoiceSubmissionKey = 1;",
    'const url = "https://example.com/a"; // voice',
  ]) {
    assert.deepEqual(texts("src/a.ts", source), [], source);
  }
  assert.deepEqual(
    texts("src-tauri/src/a.rs", '/// The "voice" of a plugin.\nfn a() {}'),
    [],
  );
});

test("comments are cut and strings are kept, line for line", () => {
  assert.equal(
    withoutComments('a("//x"); // gone\n/* one\ntwo */ b("/*y*/");'),
    'a("//x"); \n\n b("/*y*/");',
  );
});

test("the test module that ends a Rust file is not read", () => {
  const source =
    'fn a() -> &\'static str { "text" }\n\n#[cfg(all(test, windows))]\nmod tests {\n    const KEY: &str = "voice";\n}\n';
  assert.deepEqual(texts("src-tauri/src/a.rs", source), []);
  const plain =
    '#[cfg(test)]\npub mod tests {\n    const KEY: &str = "voice";\n}\n';
  assert.deepEqual(texts("src-tauri/src/a.rs", plain), []);
  // The same literal above the test module is code.
  assert.deepEqual(
    texts("src-tauri/src/a.rs", `const K: &str = "voice";\n${plain}`),
    ["voice"],
  );
});

test("a file that reads old stored messages keeps its one name and no other", () => {
  const path = "src/shared/types/messages.ts";
  assert.deepEqual(LEGACY_STORED_MESSAGES[path], ["voice_conversation"]);
  assert.deepEqual(
    texts(path, 'type Origin = "user" | "voice_conversation";'),
    [],
  );
  assert.deepEqual(
    texts(path, 'type Origin = "voice" | "voice_conversation";'),
    ["voice"],
  );
  // The same literal elsewhere is a finding, and a Windows path is the same file.
  assert.deepEqual(texts("src/other.ts", 'const o = "voice_conversation";'), [
    "voice_conversation",
  ]);
  assert.deepEqual(
    texts("src\\shared\\types\\messages.ts", 'const o = "voice_conversation";')
      .length,
    process.platform === "win32" ? 0 : 1,
  );
});

test("the tree is walked without its tests", () => {
  const root = mkdtempSync(join(tmpdir(), "neutral-core-"));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  try {
    write("src/features/a/a.ts", 'export const a = "plain";');
    write("src/features/a/a.test.ts", 'const a = "voice";');
    write("src/features/a/__tests__/b.ts", 'const b = "companions";');
    write("src/features/a/notes.md", '"voice"');
    write("src-tauri/src/tests/c.rs", 'const C: &str = "voice";');
    write("src-tauri/src/lib.rs", "fn main() {}");
    assert.deepEqual(check(root), { scanned: 2, findings: [] });
    write("src-tauri/src/services/d.rs", 'const D: &str = "companions";');
    const { scanned, findings } = check(root);
    assert.equal(scanned, 3);
    assert.deepEqual(findings, [
      { path: "src-tauri/src/services/d.rs", line: 1, text: "companions" },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
