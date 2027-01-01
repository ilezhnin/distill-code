import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkSlug, look, packs, WINTER } from "../../backend/catalog.mjs";
import { session } from "../../backend/protocol.mjs";
import { manifest } from "../../build/manifest.mjs";
import descriptor from "../../plugin.json" with { type: "json" };
import { SEASONAL_EVENT_IDS } from "../../src/calendar/calendar.mjs";

const entry = fileURLToPath(
  new URL("../../backend/index.mjs", import.meta.url),
);
const fields = descriptor.contributes["settings.schema"][0].fields;
const defaults = Object.fromEntries(fields.map((f) => [f.key, f.default]));
const request = (id, method, params = {}) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});
const init = request(1, "initialize", {
  hostApi: "1.6",
  dataDir: "data",
  settings: {},
});
const start = request(2, "activate");
const stop = request(3, "deactivate");
const key = {
  pluginId: "seasonal",
  contributionId: "paper",
  activationId: "18446744073709551615",
  revision: "9007199254740993",
};
const params = { key, nowMs: 0, settings: defaults };
const ask = (overrides = {}) =>
  request("pick", "decoration.resolve", { ...params, ...overrides });
function live() {
  const call = session();
  assert.deepEqual(call(init).result, {});
  assert.deepEqual(call(start).result, {});
  return call;
}

function run(input) {
  const child = spawnSync(process.execPath, [entry], {
    input,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, TZ: "America/Los_Angeles" },
  });
  assert.ifError(child.error);
  return child;
}

test("literal English and Spanish controls cover the calendar and all short pack names", () => {
  assert.deepEqual(descriptor, manifest());
  assert.deepEqual(descriptor.permissions, [
    "decoration.render",
    "decoration.completion",
  ]);
  assert.equal(fields.length, 32);
  assert.equal(Object.keys(defaults).length, 32);
  assert.equal(defaults.mode, "off");
  assert.equal(defaults.soundEnabled, false);
  assert.equal(defaults.volume, 0.5);
  assert.equal(new Set(packs.map((p) => p.packId)).size, 26);
  for (const locale of ["en", "es"]) {
    const schema = manifest(locale);
    const controls = schema.contributes["settings.schema"][0].fields;
    const options = controls.find((f) => f.key === "manualEvent").options;
    assert.deepEqual(
      options.map((o) => o.value),
      ["none", ...SEASONAL_EVENT_IDS],
    );
    for (const { value, label } of options.slice(1)) {
      const exclude = controls.find((f) => f.key === `exclude-${value}`);
      assert.equal(exclude.label, label);
      assert.equal(exclude.default, false);
    }
    for (const row of packs) assert.equal(look(row, schema).packId, row.packId);
  }
  for (const bad of [
    "aux",
    "con",
    "com1",
    "lpt9",
    "../a",
    "x".repeat(33),
    "Hi",
  ]) {
    assert.throws(() => checkSlug(bad));
  }
});

test("initialize accepts Host API 1.6 and 1.7+ and rejects incompatible versions", () => {
  for (const hostApi of ["1.6", "1.7", "1.9", "1.10"]) {
    const call = session();
    assert.deepEqual(
      call(request(1, "initialize", { hostApi, dataDir: "data", settings: {} }))
        .result,
      {},
      `expected initialize to accept hostApi ${hostApi}`,
    );
    assert.deepEqual(call(start).result, {});
    assert.equal(call(ask()).result.packId, null);
  }
  for (const hostApi of [
    "1.5",
    "1.0",
    "2.0",
    "2.6",
    "1.06",
    "^1.7",
    "1.7.0",
    "1.7 ",
    "",
    `1.${"9".repeat(20)}`,
    1.7,
    null,
  ]) {
    const call = session();
    assert.equal(
      call(request(1, "initialize", { hostApi, dataDir: "data", settings: {} }))
        .error.code,
      -32602,
      `expected initialize to reject hostApi ${String(hostApi)}`,
    );
  }
});

test("EN and ES manifests conform to Host API 1.7 decoration.rs and groupOptions rules", () => {
  const baseKeys = [
    "key",
    "label",
    "group",
    "type",
    "default",
    "description",
    "visibleWhen",
  ];
  const allowedKeysByType = {
    boolean: new Set(baseKeys),
    select: new Set([...baseKeys, "options"]),
    number: new Set([
      ...baseKeys,
      "min",
      "max",
      "step",
      "control",
      "displayFormat",
      "unit",
    ]),
  };
  const validDisplayFormats = new Set([
    "number",
    "percent",
    "multiplier",
    "signed",
  ]);
  for (const [locale, exclusionsGroup, excludedSummary] of [
    ["en", "Excluded occasions", "excluded"],
    ["es", "Ocasiones excluidas", "excluidas"],
  ]) {
    const schema = manifest(locale);
    assert.equal(schema.version, "0.1.3");
    assert.equal(schema.hostApi, "^1.7");
    assert.equal(schema.minApp, "0.6.5");
    assert.equal(schema.dataSchema, 1);
    assert(Buffer.byteLength(JSON.stringify(schema)) <= 65536);

    const page = schema.contributes["settings.schema"][0];
    const controls = page.fields;
    const groups = new Set(controls.map((f) => f.group));
    for (const f of controls) {
      const allowed = allowedKeysByType[f.type];
      assert(allowed, `unexpected decoration field type ${f.type}`);
      assert(!Object.hasOwn(f, "optionsCommand"));
      assert(!Object.hasOwn(f, "saveCommand"));
      for (const k of Object.keys(f)) {
        assert(allowed.has(k), `unexpected key ${k} on ${f.key}`);
      }
      if (f.control === "slider") {
        assert.equal(f.type, "number");
        assert(Number.isFinite(f.min) && Number.isFinite(f.max));
        assert(f.min < f.max);
        assert(f.step > 0 && f.step <= f.max - f.min);
        assert(validDisplayFormats.has(f.displayFormat));
      }
    }

    for (const sliderKey of ["intensity", "volume"]) {
      const f = controls.find((item) => item.key === sliderKey);
      assert.equal(f.control, "slider");
      assert.equal(f.displayFormat, "percent");
      assert.equal(f.min, 0);
      assert.equal(f.max, 1);
      assert.equal(f.step, 0.01);
    }
    for (const inputKey of ["minMinutes", "maxMinutes"]) {
      const f = controls.find((item) => item.key === inputKey);
      assert.equal(f.control, undefined);
      assert.equal(f.displayFormat, undefined);
    }

    assert.deepEqual(page.groupOptions, {
      [exclusionsGroup]: {
        collapsible: true,
        defaultOpen: false,
        summaryLabel: excludedSummary,
      },
    });
    const optionEntries = Object.entries(page.groupOptions);
    assert(optionEntries.length <= 16);
    for (const [groupName, opts] of optionEntries) {
      assert(groups.has(groupName));
      assert(groupName.trim() === groupName && groupName.length <= 40);
      assert.deepEqual(Object.keys(opts).sort(), [
        "collapsible",
        "defaultOpen",
        "summaryLabel",
      ]);
      assert.equal(typeof opts.collapsible, "boolean");
      assert.equal(typeof opts.defaultOpen, "boolean");
      assert(
        opts.summaryLabel.trim() === opts.summaryLabel &&
          opts.summaryLabel.length >= 1 &&
          opts.summaryLabel.length <= 40 &&
          !/[\p{Cc}\p{Cf}]/u.test(opts.summaryLabel),
      );
    }
  }
});

test("off, unset, all manual events and every exclusion use only the request snapshot", () => {
  const call = live();
  let revision = 0;
  function select(settings) {
    const nextKey = { ...key, revision: String(++revision) };
    const { result } = call(
      ask({ key: nextKey, settings: { ...defaults, ...settings } }),
    );
    assert.deepEqual(result.key, nextKey);
    assert.equal(result.nextLabel, null);
    assert.equal(result.nextChangeMs, null);
    assert.equal(!!result.currentLabel, !!result.packId);
    assert(Buffer.byteLength(JSON.stringify(result)) <= 2048);
    return result.packId;
  }
  assert.equal(select({ manualEvent: "easter" }), null);
  assert.equal(select({ mode: "manual" }), null);
  for (const manualEvent of SEASONAL_EVENT_IDS) {
    const settings = { mode: "manual", manualEvent };
    assert.equal(
      select(settings),
      manualEvent === WINTER ? "w-celebration" : manualEvent,
    );
    assert.equal(
      select({ ...settings, [`exclude-${manualEvent}`]: true }),
      null,
    );
  }
});

test("audit_seasonal_11_regression", () => {
  function resolve(nowMs) {
    const child = run(
      [
        init,
        start,
        ask({ nowMs, settings: { ...defaults, mode: "automatic" } }),
      ]
        .map((item) => `${JSON.stringify(item)}\n`)
        .join(""),
    );
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout.trim().split("\n").at(-1)).result;
  }
  const march = Date.parse("+275759-03-01T00:00:00-08:00");
  const april = Date.parse("+275759-04-01T00:00:00-07:00");
  const first = resolve(march);
  assert.equal(first.packId, "saint-patrick");
  assert(
    Number.isFinite(first.nextChangeMs) &&
      first.nextChangeMs > march &&
      first.nextChangeMs <= april,
  );
  const next = resolve(first.nextChangeMs);
  assert.equal(next.currentLabel, first.nextLabel);
  assert.notEqual(next.packId, first.packId);
  assert.equal(resolve(april).packId, "april-fools");
  assert.equal(resolve(8640000000000000).nextChangeMs, null);
  assert(live()(ask({ nowMs: 8640000000000001 })).error);
});

test("stdio observes local boundaries, priority, inactive gaps, DST, and cancellation", () => {
  const requests = [init, start, request(undefined, "$/cancel", { id: 90 })];
  function auto(iso, options = {}) {
    const id = requests.length + 1;
    requests.push(
      request(id, "decoration.resolve", {
        key: { ...key, revision: String(id) },
        nowMs: Date.parse(iso),
        settings: { ...defaults, mode: "automatic", ...options },
      }),
    );
  }
  auto("2018-04-01T12:00:00-07:00");
  auto("2018-04-01T12:00:00-07:00", { "exclude-easter": true });
  auto("2026-03-07T12:00:00-08:00");
  auto("2026-12-01T00:00:00-08:00");
  auto("2026-12-15T00:00:00-08:00");
  auto("2026-12-24T00:00:00-08:00");
  auto("2026-12-27T00:00:00-08:00");
  auto("2026-12-31T00:00:00-08:00");
  auto("2027-01-01T00:00:00-08:00");
  auto("2026-12-31T23:00:00-08:00", { [`exclude-${WINTER}`]: true });
  auto("2026-11-30T23:00:00-08:00", { [`exclude-${WINTER}`]: true });
  requests.push(stop, ask());
  const child = run(
    requests.map((item) => `${JSON.stringify(item)}\r\n`).join(""),
  );
  assert.equal(child.status, 0, child.stderr);
  const replies = child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    replies.map((r) => r.id),
    [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 3],
  );
  const results = replies.slice(2, -1).map((r) => r.result);
  assert.deepEqual(
    results.map((r) => r.packId),
    [
      "easter",
      "april-fools",
      "saint-patrick",
      "w-ambient",
      "w-buildup",
      "w-celebration",
      "w-afterglow",
      "w-new-year-countdown",
      "w-new-year",
      null,
      "flock-lantern-festival",
    ],
  );
  assert.equal(
    results[2].nextChangeMs,
    Date.parse("2026-03-13T00:00:00-07:00"),
  );
  assert.equal(
    results[6].nextChangeMs,
    Date.parse("2026-12-31T00:00:00-08:00"),
  );
  assert.equal(results[6].nextLabel, results[7].currentLabel);
  assert.equal(results[7].currentLabel, "Christmas and New Year · Countdown");
  assert.equal(
    results[7].nextChangeMs,
    Date.parse("2027-01-01T00:00:00-08:00"),
  );
  assert.equal(results[7].nextLabel, results[8].currentLabel);
  assert.equal(
    results[9].nextChangeMs,
    Date.parse("2027-01-01T00:00:00-08:00"),
  );
  assert.equal(results[9].nextLabel, "Winter Wonderland · Ambient");
  assert.equal(results[10].nextLabel, null);
  assert.equal(
    results[10].nextChangeMs,
    Date.parse("2026-12-01T00:00:00-08:00"),
  );
});

test("check is side-effect-free and only a committed change moves the minute bounds", () => {
  const call = session();
  assert.equal(call(ask()).error.code, -32000);
  const hello = (settings) =>
    call({ ...init, params: { ...init.params, settings } });
  assert(hello({ maxMinutes: 3 }).error);
  assert(hello({ maxMinutes: 20 }).result);
  assert(call(start).result);
  const check = (key, value) =>
    call(request(4, "settings.check", { key, value }));
  assert(check("minMinutes", 15).result);
  assert(check("maxMinutes", 10).result);
  assert.equal(
    call(
      request(undefined, "settings.changed", { key: "minMinutes", value: 15 }),
    ),
    undefined,
  );
  assert.equal(check("maxMinutes", 10).error.code, -32602);
  assert(check("maxMinutes", 15).result);
  assert.equal(call(request(5, "command.invoke")).error.code, -32601);
  for (const [name, value] of [
    ["mode", "Automatic"],
    ["manualEvent", null],
    ["manualEvent", "missing"],
    ["minMinutes", 5.5],
    ["maxMinutes", 121],
    ["volume", -1],
    ["rareScenes", 0],
    ["soundEnabled", "true"],
    ["exclude-harvest", 1],
    ["intensity", 1.1],
    ["private", true],
  ]) {
    assert.equal(check(name, value).error.code, -32602);
    assert.equal(
      call(ask({ settings: { ...defaults, [name]: value } })).error.code,
      -32602,
    );
  }
});

test("foreign, malformed, stale and replayed keys cannot replace the latest selection", () => {
  const call = live();
  for (const wrong of [
    { pluginId: "other" },
    { contributionId: "other" },
    { revision: "01" },
    { revision: 5 },
    { activationId: "0" },
    { activationId: "18446744073709551616" },
    { extra: null },
  ])
    assert.equal(call(ask({ key: { ...key, ...wrong } })).error.code, -32602);
  for (const wrong of [
    { nowMs: -1 },
    { nowMs: 1.1 },
    { nowMs: 8640000000000001 },
    { settings: {} },
    { settings: { ...defaults, minMinutes: 11 } },
    { settings: null },
    { chat: "private" },
  ])
    assert.equal(call(ask(wrong)).error.code, -32602);
  assert.deepEqual(call(ask()).result.key, key);
  for (const wrong of [
    {},
    { revision: "1" },
    { activationId: "2", revision: "9007199254740994" },
  ]) {
    assert.equal(call(ask({ key: { ...key, ...wrong } })).error.code, -32000);
  }
  assert(call(ask({ key: { ...key, revision: "9007199254740994" } })).result);
});

test("stdio treats saved edits as notifications and refuses malformed edits without mutation", () => {
  const edit = (id, key, value) =>
    request(id, "settings.check", { key, value });
  const changed = (key, value) =>
    request(undefined, "settings.changed", { key, value });
  const frames = [
    init,
    start,
    edit(4, "maxMinutes", 20),
    edit(5, "minMinutes", 15),
    changed("maxMinutes", 20),
    edit(6, "minMinutes", 15),
    changed("minMinutes", 15),
    changed("maxMinutes", 10),
    edit(7, "minMinutes", 19),
    edit(8, "maxMinutes", 10),
    request(9, "settings.check", { key: "volume", value: 1, extra: null }),
    stop,
  ];
  const child = run(
    `${frames.map((item) => JSON.stringify(item)).join("\n")}\n`,
  );
  assert.equal(child.status, 0);
  assert.match(child.stderr, /^Seasonal notification refused\.\s*$/);
  const replies = child.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    replies.map((r) => r.id),
    [1, 2, 4, 5, 6, 7, 8, 9, 3],
  );
  assert.deepEqual(
    replies.filter((r) => r.error).map((r) => r.id),
    [5, 8, 9],
  );
});

test("malformed raw frames fail closed without echoing untrusted data", () => {
  const good = JSON.stringify(ask());
  for (const bad of [
    good.replace(
      '"revision":',
      '"rev\\u0069sion":"9007199254740993","revision":',
    ),
    good.replace('"mode":', '"mode":"off","mode":'),
    good.replace('"off"', '"\\ud800"'),
    good.replace('"nowMs":0', '"nowMs":1e400'),
    `${good}{}`,
    good.replace('"pick"', "null"),
    " ".repeat(262145),
    Buffer.from([0xff]),
  ]) {
    const child = run(Buffer.concat([Buffer.from(bad), Buffer.from("\n")]));
    assert.equal(child.status, 1);
    assert.equal(child.stdout, "");
    assert.match(child.stderr, /^Invalid seasonal broker stream\.\s*$/);
  }
});
