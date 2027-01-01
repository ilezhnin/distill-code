import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { WINTER } from "../../backend/catalog.mjs";
import { parseJson } from "../../backend/json.mjs";

export const modules = [
  "backend/index.mjs",
  "backend/json.mjs",
  "backend/catalog.mjs",
  "backend/protocol.mjs",
  "src/calendar/calendar.mjs",
  "src/selection/selection.mjs",
];

// Civil times in the backend's local zone. Only the broker's documented
// nowMs input varies. Neither the process clock nor the calendar is patched.
export const stages = [
  ["ambient", "w-ambient", "2026-12-05T12:00:00"],
  ["buildup", "w-buildup", "2026-12-20T12:00:00"],
  ["celebration", "w-celebration", "2026-12-25T12:00:00"],
  ["new-year-countdown", "w-new-year-countdown", "2026-12-31T12:00:00"],
  ["new-year", "w-new-year", "2027-01-01T12:00:00"],
  ["afterglow", "w-afterglow", "2027-01-03T12:00:00"],
];

export function fixtures(descriptor) {
  const { fields } = descriptor.contributes["settings.schema"][0];
  const defaults = Object.fromEntries(fields.map((f) => [f.key, f.default]));
  const automatic = { ...defaults, mode: "automatic" };
  for (const key of Object.keys(automatic)) {
    if (key.startsWith("exclude-"))
      automatic[key] = key !== `exclude-${WINTER}`;
  }
  const manual = { ...defaults, mode: "manual", manualEvent: WINTER };
  const { mode, manualEvent, ...rest } = defaults;
  assert.equal(mode, "off");
  assert.equal(manualEvent, "none");
  const controls = Object.fromEntries(
    Object.entries(rest).filter(([key]) => !key.startsWith("exclude-")),
  );
  return {
    controls,
    settings: { automatic, manual, off: defaults },
    cases: [
      ...stages.map(([stage, packId, local]) => ({
        stage,
        packId,
        local,
        mode: "automatic",
      })),
      {
        stage: "manual",
        packId: "w-celebration",
        local: stages[0][2],
        mode: "manual",
      },
      { stage: "off", packId: null, local: stages[0][2], mode: "off" },
    ],
  };
}

// Only extract the allowlisted runtime entries from an already verified zip.
export function replay(runtime, scratch, activationId, { settings, cases }) {
  const cwd = mkdtempSync(join(scratch, "winter-"));
  try {
    for (const [name, bytes] of runtime) {
      const file = join(cwd, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes, { flag: "wx" });
    }
    const descriptor = parseJson(runtime.get("plugin.json"));
    const dataDir = join(cwd, "data");
    mkdirSync(dataDir);
    const requests = [];
    function call(method, params = {}) {
      requests.push({
        jsonrpc: "2.0",
        id: requests.length + 1,
        method,
        params,
      });
    }
    call("initialize", {
      hostApi: "1.6",
      dataDir,
      settings: settings.automatic,
    });
    call("activate");
    for (const [index, { local, mode }] of cases.entries()) {
      call("decoration.resolve", {
        key: {
          pluginId: descriptor.id,
          contributionId: descriptor.contributes["decoration.pack"][0].id,
          activationId,
          revision: String(index + 1),
        },
        nowMs: Date.parse(local),
        settings: settings[mode],
      });
    }
    call("deactivate");
    const child = spawnSync(process.execPath, [descriptor.backend.entry], {
      cwd,
      windowsHide: true,
      timeout: 10000,
      encoding: "utf8",
      input: requests.map((r) => `${JSON.stringify(r)}\n`).join(""),
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, child.stderr);
    assert.equal(child.stderr, "");
    const replies = child.stdout
      .trimEnd()
      .split("\n")
      .map((line, i) => {
        const reply = parseJson(Buffer.from(line));
        assert.deepEqual(reply, {
          jsonrpc: "2.0",
          id: i + 1,
          result: reply.result,
        });
        return reply.result;
      });
    assert.equal(replies.length, requests.length);
    for (const reply of [replies[0], replies[1], replies.at(-1)])
      assert.deepEqual(reply, {});
    return cases.map(({ stage, packId, mode }, i) => {
      const { key, nowMs } = requests[i + 2].params;
      const result = replies[i + 2];
      assert.deepEqual(result.key, key);
      assert.equal(result.packId, packId, stage);
      if (packId) assert(result.currentLabel.trim());
      else assert.equal(result.currentLabel, null);
      if (mode === "automatic") assert(result.nextChangeMs > nowMs);
      else assert.equal(result.nextChangeMs, null);
      return { stage, nowMs, result };
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
