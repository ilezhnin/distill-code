/**
 * Tests for the Node-version gate in update-acp-tools-lock.mjs.
 *
 * `node --test`, matching scripts/agent-driver and scripts/hooks/tests. The
 * script itself is a manual, network-touching maintenance tool (see
 * AGENTS.md/README on refreshing acp-tools.lock.json), but its Node-version
 * gate is pure and is covered here; wired into `pnpm test:scripts`.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  checkPinnedNodeVersion,
  parseOverrideArg,
} from "./update-acp-tools-lock.mjs";

describe("parseOverrideArg", () => {
  it("parses scoped and unscoped package overrides", () => {
    assert.deepEqual(parseOverrideArg("codex-acp:@openai/codex@0.177.1"), {
      id: "codex-acp",
      package: "@openai/codex",
      version: "0.177.1",
    });
    assert.deepEqual(parseOverrideArg("claude-acp:diff@9.0.0"), {
      id: "claude-acp",
      package: "diff",
      version: "9.0.0",
    });
  });

  it("rejects missing tool ids or range versions", () => {
    assert.throws(() => parseOverrideArg("@openai/codex@0.177.1"), /Expected/);
    assert.throws(
      () => parseOverrideArg("codex-acp:@openai/codex@^0.177.1"),
      /exact override version/,
    );
  });
});

describe("checkPinnedNodeVersion", () => {
  it("passes silently on an exact match", () => {
    let warned = false;
    checkPinnedNodeVersion("v24.11.0", "v24.11.0", () => {
      warned = true;
    });
    assert.equal(warned, false);
  });

  it("warns but continues on a same-major patch mismatch", () => {
    // The regression case: fnm/Hermit provision 24.10.0, the lock pins
    // 24.11.0 — both are Node 24, and npm's lockfile format (what the
    // check actually protects) does not change between Node patches.
    let message = null;
    checkPinnedNodeVersion("v24.10.0", "v24.11.0", (m) => {
      message = m;
    });
    assert.match(message, /warning/);
    assert.match(message, /v24\.10\.0/);
    assert.match(message, /v24\.11\.0/);
  });

  it("throws on a different major version", () => {
    assert.throws(
      () => checkPinnedNodeVersion("v22.9.0", "v24.11.0", () => {}),
      /Node 24\.x/,
    );
  });
});
