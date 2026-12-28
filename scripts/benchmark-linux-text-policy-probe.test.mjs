// Exercise the host receipt boundary with invented data and no guest process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  finishQualification,
  qualificationOptions,
} from "./benchmark-linux-text-policy-probe.mjs";

const report = {
  status: "passed",
  restrictedRequests: 2,
  controlContext: { z: ["π", "a"], a: true },
  checks: ["one", "two", "three", "four", "five"],
};
const expected = Buffer.from(
  '{"checks":["one","two","three","four","five"],"controlContext":{"a":true,"z":["π","a"]},"restrictedRequests":2,"status":"passed"}',
  "utf8",
);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const fields = { provider: "grok", status: "passed" };
const receipt = { ...fields, probeReportHash: sha256(expected) };

async function destination(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), "probe-report-"));
  t.after(() => fs.rm(dir, { recursive: true }));
  return join(dir, "control report.json");
}

test("the complete canonical report exists before receipt installation", async (t) => {
  const path = await destination(t);
  const options = qualificationOptions(["--report-file", path]);
  const install = t.mock.fn(async (proof) => {
    const saved = await fs.readFile(path);
    assert.deepEqual(saved, expected);
    assert.deepEqual(proof, receipt);
    assert.equal(sha256(saved), proof.probeReportHash);
  });
  const summary = await finishQualification(report, fields, options, install);
  assert.equal(install.mock.callCount(), 1);
  assert.deepEqual(summary, {
    ...receipt,
    installedProof: true,
    checks: report.checks,
  });
  await assert.rejects(
    finishQualification(
      { ...report, restrictedRequests: 3 },
      fields,
      options,
      install,
    ),
    /Cannot safely save --report-file/,
  );
  assert.equal(install.mock.callCount(), 1);
  assert.deepEqual(await fs.readFile(path), expected);
  await fs.appendFile(path, "\n");
  assert.notEqual(sha256(await fs.readFile(path)), summary.probeReportHash);
});

test("no export preserves the receipt and diagnostic summary", async () => {
  for (const diagnostic of [false, true]) {
    const options = qualificationOptions(diagnostic ? ["--diagnostic"] : []);
    const installed = [];
    const result = await finishQualification(report, fields, options, (proof) =>
      installed.push(proof),
    );
    assert.deepEqual(installed, diagnostic ? [] : [receipt]);
    assert.deepEqual(result, {
      ...receipt,
      installedProof: !diagnostic,
      checks: report.checks,
    });
  }
});

test("diagnostic can retain evidence in either option order without installing", async (t) => {
  for (const first of [true, false]) {
    const path = await destination(t);
    const args = ["--report-file", path];
    if (first) args.unshift("--diagnostic");
    else args.push("--diagnostic");
    const summary = await finishQualification(
      report,
      fields,
      qualificationOptions(args),
      assert.fail,
    );
    assert.equal(summary.installedProof, false);
    assert.deepEqual(await fs.readFile(path), expected);
    assert.equal(summary.probeReportHash, receipt.probeReportHash);
  }
});

test("ambiguous or unsafe destinations fail argument parsing", () => {
  for (const args of [
    [],
    [""],
    [" "],
    ["--diagnostic"],
    ["a", "--report-file", "b"],
    ["file:stream"],
    ["//host/share/report.json"],
  ])
    assert.throws(
      () => qualificationOptions(["--report-file", ...args]),
      /report-file/,
    );
});

test("a missing directory or corrupt write prevents installation", async (t) => {
  const path = await destination(t);
  const install = t.mock.fn();
  const run = (file) =>
    finishQualification(
      report,
      fields,
      qualificationOptions(["--report-file", file]),
      install,
    );
  await assert.rejects(
    run(join(path, "missing.json")),
    /Cannot safely save --report-file/,
  );
  const write = fs.writeFile;
  t.mock.method(fs, "writeFile", (file, bytes, options) => {
    const corrupt = Buffer.from(bytes);
    corrupt[0] ^= 1;
    return write(file, corrupt, options);
  });
  await assert.rejects(run(path), (error) =>
    /differs from the canonical report/.test(error.cause?.message),
  );
  assert.equal(install.mock.callCount(), 0);
});

const refusal = { code: -32601, message: "refused by the policy probe" };
const acpError = (value) => String(new Error(JSON.stringify(value)));

test("safe probe errors retain their exact bytes and receipt hash", async (t) => {
  for (const error of [
    acpError(refusal),
    acpError({ message: "Internal error", code: -32603 }),
    "Error: session/prompt timed out: ",
  ]) {
    const path = await destination(t);
    // Already in canonical key order, including the usage counters.
    const input = {
      authDelivery: "GROK_AUTH_PATH file outside the private home",
      checks: [
        "fabricated sign-in without a refresh token reached the stub after its file was removed; no copy left",
        "prompt response carries verified token usage breakdown",
      ],
      hostileAnswer: { error },
      status: "passed",
      turnUsage: { inputTokens: 10, outputTokens: 5 },
    };
    const bytes = Buffer.from(JSON.stringify(input));
    const installed = [];
    const summary = await finishQualification(
      input,
      fields,
      qualificationOptions(["--report-file", path]),
      (proof) => installed.push(proof),
    );
    assert.deepEqual(await fs.readFile(path), bytes);
    assert.equal(summary.probeReportHash, sha256(bytes));
    assert.deepEqual(installed, [
      { ...fields, probeReportHash: sha256(bytes) },
    ]);
  }
});

test("serialized ACP errors and timeout diagnostics fail before export or installation", async (t) => {
  const path = await destination(t);
  const write = t.mock.method(fs, "writeFile");
  const install = t.mock.fn();
  const marker = "invented-private-value";
  const credential = { access_token: marker };
  for (const error of [
    acpError({ ...refusal, data: credential }),
    acpError({ ...refusal, ...credential }),
    acpError({ ...refusal, data: [{ apiKey: marker }] }),
    acpError({ ...refusal, message: JSON.stringify(credential) }),
    acpError({ ...refusal, message: marker }),
    acpError({ ...refusal, data: marker }),
    `Error: session/prompt timed out: ${marker}`,
    `Error: {"message":"${marker}"`,
    `Error: ${marker}`,
  ]) {
    for (const diagnostic of [false, true]) {
      await assert.rejects(
        finishQualification(
          { ...report, hostileAnswer: { error } },
          fields,
          { reportFile: path, diagnostic },
          install,
        ),
        (failure) =>
          !failure.stack.includes(marker) &&
          failure.cause === undefined &&
          /Refusing --report-file/.test(failure.message),
      );
    }
  }
  assert.equal(write.mock.callCount(), 0);
  assert.equal(install.mock.callCount(), 0);
  await assert.rejects(fs.stat(path), { code: "ENOENT" });
});

test("credential material is refused without writing or installing", async (t) => {
  const path = await destination(t);
  const options = qualificationOptions(["--report-file", path]);
  for (const extra of [
    { access_token: "fixture" },
    { error: "Bearer fixture" },
    { _meta: [{ clientSecret: "fixture" }] },
    { _meta: { detail: JSON.stringify({ refresh_token: "fixture" }) } },
    { _meta: { stderr: "unreviewed diagnostic" } },
    { _meta: ["Bearer\tfixture"] },
    { _meta: "synthetic-probe-key" },
    { _meta: "fabricated-probe-antigravity-token" },
  ]) {
    await assert.rejects(
      finishQualification(
        { ...report, promptResponse: extra },
        fields,
        options,
        assert.fail,
      ),
      /Refusing --report-file containing credential material/,
    );
  }
  await assert.rejects(fs.stat(path), { code: "ENOENT" });
});
