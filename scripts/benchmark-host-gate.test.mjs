// Every producer of the Windows host gate (`DISTILL_BENCH_HOST_GATE`) and
// every check of it must agree on the number of fields. The operator scripts
// sample the gate in PowerShell and validate their own sample before sending
// it; a field added on one side once made selftest and every probe refuse
// their own sample. This reads each script's emitter, renders it with digits
// and runs the script's own validation pattern on it, and compares the field
// count with the app (Rust), bench-run and bench-budget.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

/** The gate one script's PowerShell emitter writes, every value a digit. */
function emitted(source) {
  const lines = source
    .split(/\r?\n/u)
    .filter((line) => line.startsWith("Write-Output"));
  assert.equal(lines.length, 1, "one gate emitter per script");
  const [line] = lines;
  const joined = line.match(/Join\(',',@\((.*)\)\)\)$/u);
  if (joined) {
    // Split the array at its top-level commas only.
    let depth = 0;
    let fields = 1;
    for (const char of joined[1]) {
      if (char === "(" || char === "[") depth++;
      else if (char === ")" || char === "]") depth--;
      else if (char === "," && depth === 0) fields++;
    }
    return Array(fields).fill("1").join(",");
  }
  const quoted = line.match(/^Write-Output "(.*)"$/u);
  assert.ok(quoted, `unrecognized gate emitter: ${line}`);
  return quoted[1]
    .replace(/\$\((?:[^()]|\([^()]*\))*\)/gu, "1")
    .replace(/\$[A-Za-z_.]+/gu, "1");
}

/** The script's own patterns for a gate: regex literals of digit fields. */
function validators(source) {
  const found = [...source.matchAll(/\/\^((?:\\d\+,)+\\d\+)\$\/u?/gu)].map(
    (match) => new RegExp(`^${match[1]}$`, "u"),
  );
  assert.ok(found.length > 0, "the script validates its gate");
  return found;
}

const fields = (gate) => gate.split(",").length;

test("the app and broker preserve the same shared memory floor", () => {
  const rust = read("src-tauri/src/services/benchmark_sandbox/host.rs").match(
    /const HOST_MEMORY_FLOOR: u64 = (\d+) \* GIB;/u,
  );
  const broker = read(
    "src-tauri/resources/benchmark-sandbox/bench-budget",
  ).match(/^HOST_MEMORY_FLOOR = (\d+) \* GIB$/mu);
  assert.ok(rust);
  assert.ok(broker);
  assert.equal(rust[1], broker[1]);
  assert.equal(rust[1], "2");
});

const SCRIPTS = [
  "scripts/benchmark-sandbox.mjs",
  "scripts/benchmark-sandbox-selftest.mjs",
  "scripts/benchmark-browser-ready.mjs",
  "scripts/benchmark-linux-text-policy-probe.mjs",
  "scripts/benchmark-browser-worker.test.mjs",
];

test("every operator script accepts the gate its own emitter writes", () => {
  for (const script of SCRIPTS) {
    const source = read(script);
    const gate = emitted(source);
    for (const pattern of validators(source))
      assert.match(gate, pattern, `${script} refuses its own gate ${gate}`);
  }
});

test("the app, bench-run and bench-budget expect the same number of fields", () => {
  const rust = read("src-tauri/src/services/benchmark_sandbox/host.rs").match(
    /"\{now\}((?:,\{\})+)"/u,
  );
  assert.ok(rust, "the app formats its gate");
  // {now} and one {} per further field.
  const expected = 1 + rust[1].match(/\{\}/gu).length;
  const run = read("src-tauri/resources/benchmark-sandbox/bench-run").match(
    /DISTILL_BENCH_HOST_GATE=\*[^\n]*\n\s*\[\[ \$\{1#\*=\} =~ \^((?:\[0-9\]\+,)+\[0-9\]\+)\$/u,
  );
  assert.ok(run, "bench-run checks the gate's shape");
  assert.equal(run[1].split(",").length, expected, "bench-run");
  const budget = read(
    "src-tauri/resources/benchmark-sandbox/bench-budget",
  ).match(/^\s*((?:\w+, )+\w+) = map\(int, gate\.split\(','\)\)/mu);
  assert.ok(budget, "bench-budget unpacks the gate");
  assert.equal(budget[1].split(", ").length, expected, "bench-budget");
  for (const script of SCRIPTS)
    assert.equal(fields(emitted(read(script))), expected, script);
});

// The policy a sandbox check attests binds the router's source. The app reads
// it from `router.rs` and the modules its methods live in; the probe that
// renews a check from a checkout must read the same files in the same order,
// or its check answers to an identity the app never asks for.
test("the policy probe reads the router files the app binds", () => {
  const bound = [
    ...read("src-tauri/src/services/agent_host/text_execution.rs").matchAll(
      /include_str!\("router\/([a-z_]+)\.rs"\)/gu,
    ),
  ].map((match) => match[1]);
  const probe = read("scripts/benchmark-linux-text-policy-probe.mjs").match(
    /const routerModules = \[([^\]]*)\]/u,
  );
  assert.ok(bound.length > 0 && probe, "both sides name the router modules");
  const probed = [...probe[1].matchAll(/"([a-z_]+)"/gu)].map((m) => m[1]);
  assert.deepEqual(probed, bound);
});

test("the app and driver package the same probe allowlist for every file the probes read", () => {
  const rust = read("src-tauri/src/services/benchmark_policy_check.rs");
  const inputsBlock = rust.match(/const INPUTS:[^=]*=\s*&\[([\s\S]*?)\];/u);
  assert.ok(inputsBlock, "benchmark_policy_check.rs declares INPUTS");
  const rustInputs = [
    ...inputsBlock[1].matchAll(/\(\s*"([^"]+)"\s*,\s*include_str!\(/gu),
  ].map((match) => match[1]);

  const driver = read("scripts/benchmark-linux-text-policy-probe.mjs");
  const allowedBlock = driver.match(/const allowed = \[([\s\S]*?)\];/u);
  assert.ok(allowedBlock, "driver declares allowed");
  const driverAllowed = [
    ...allowedBlock[1].matchAll(/(?:"([^"]+)"|`\$\{resources\}([^`]+)`)/gu),
  ].map((match) => (match[1] ? match[1] : `src-tauri/resources/${match[2]}`));

  assert.deepEqual(rustInputs, driverAllowed);
  for (const path of driverAllowed) {
    assert.match(path, /^[a-zA-Z0-9_./-]+$/u, `unsafe tar path: ${path}`);
    assert.ok(!path.split("/").includes(".."), `parent traversal in ${path}`);
    assert.ok(
      Buffer.byteLength(path) < 100,
      `ustar header limit exceeded: ${path}`,
    );
  }

  const allowSet = new Set(driverAllowed);
  const probeScripts = driverAllowed.filter((path) =>
    path.startsWith("scripts/"),
  );
  assert.ok(probeScripts.length >= 3);
  const referenced = new Set();
  for (const script of probeScripts) {
    const source = read(script);
    for (const match of source.matchAll(
      /src-tauri\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+/gu,
    )) {
      referenced.add(match[0]);
      assert.ok(
        allowSet.has(match[0]),
        `${script} reads ${match[0]}, which is missing from the probe allowlist`,
      );
    }
    for (const match of source.matchAll(
      /(?<![A-Za-z0-9_.-])(benchmark-[a-z0-9-]+\.(?:mjs|json))(?![A-Za-z0-9_.-])/gu,
    )) {
      if (allowSet.has(`scripts/${match[1]}`)) continue;
      const resource = `src-tauri/resources/${match[1]}`;
      referenced.add(resource);
      assert.ok(
        allowSet.has(resource),
        `${script} references ${resource}, which is missing from the probe allowlist`,
      );
    }
  }
  assert.ok(
    referenced.has("src-tauri/src/services/agent_host/text_execution.rs"),
  );
  assert.ok(
    referenced.has("src-tauri/resources/benchmark-linux-text-kimi.mjs"),
  );
  assert.ok(referenced.size >= 9);
});

test("every script strips the extended path prefix before passing BasePath to DriveInfo", () => {
  for (const script of SCRIPTS) {
    const source = read(script);
    if (!source.includes("DriveInfo")) continue;
    assert.ok(
      !source.includes("GetPathRoot($distro.BasePath)"),
      `${script} passes Lxss BasePath directly to DriveInfo without stripping \\\\?\\`,
    );
    assert.ok(
      source.includes("StartsWith('\\\\?\\')") &&
        source.includes(".Substring(4)"),
      `${script} must strip \\\\?\\ before calling DriveInfo`,
    );
  }
});
