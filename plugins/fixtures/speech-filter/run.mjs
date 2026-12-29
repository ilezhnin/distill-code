// Checks a speech filter against the corpus, or checks this fixture itself.
//
//   node run.mjs
//       self-check: valid filters pass, every planted fault is caught
//   node run.mjs --filter <module> [--grammar <file>] [--stage control|all]
//       checks the filter that the module exports as createFilter(grammar)
//
// --json <file> also writes the full result. Exit code 0: passed, 1: failed,
// 2: could not run.

import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { brokenFilters, checkCli, VALID } from "./broken-filters.mjs";
import { buildCases } from "./cases.mjs";
import { checkFilter } from "./check.mjs";

const FOLDER = fileURLToPath(new URL(".", import.meta.url));
const SHOWN_PROBLEMS = 25;

const number = (value) => value.toLocaleString("en-US");
const sum = (report, field) =>
  Object.values(report.groups).reduce((all, group) => all + group[field], 0);

async function readGrammars(file) {
  const folder = join(FOLDER, "grammars");
  const files = file
    ? [resolve(file)]
    : (await readdir(folder)).sort().map((name) => join(folder, name));
  if (!files.length) throw new Error("No speech filter grammars found.");
  return Promise.all(
    files.map(async (path) => JSON.parse(await readFile(path, "utf8"))),
  );
}

/** What a run never reached. A check that ran on nothing must not pass. */
function gaps(report) {
  const missing = Object.entries(report.groups)
    .filter(([name, group]) => name !== "plain" && group.cutInside === 0)
    .map(([name]) => `no stream was cut inside ${name} text`);
  for (const [name, count] of Object.entries(report.splits))
    if (count === 0) missing.push(`no split: ${name}`);
  if (report.checkpoints === 0) missing.push("release times were not checked");
  return missing;
}

function printCoverage(report) {
  const { splits, cuts } = report;
  console.log(
    `${report.grammar}, stage ${report.stage}: ${sum(report, "cases")} cases, ${number(sum(report, "bytes"))} bytes, ${number(sum(report, "deliveries"))} deliveries`,
  );
  const inside = Object.entries(splits)
    .filter(([name]) => name !== "total")
    .map(([name, count]) => `${name} ${number(count)}`);
  console.log(`  splits: ${number(splits.total)}; ${inside.join(", ")}`);
  const groups = Object.entries(report.groups)
    .filter(([, group]) => group.cutInside)
    .map(([name, group]) => `${name} ${number(group.cutInside)}`);
  console.log(
    `  cut-off streams: ${number(cuts.total)}, each delivered twice; inside characters ${number(cuts["inside characters"])}; inside ${groups.join(", ")}`,
  );
}

function printCandidate(report) {
  printCoverage(report);
  for (const problem of report.problems.slice(0, SHOWN_PROBLEMS))
    console.log(
      `  FAILED ${problem.case}\n         ${problem.kind} in ${number(problem.deliveries)} deliveries, first: ${problem.delivery}\n         ${problem.detail}`,
    );
  const more = report.problems.length - SHOWN_PROBLEMS;
  if (more > 0) console.log(`  … and ${more} more, see --json`);
  const byChoice = Map.groupBy(
    report.undecided.flatMap(({ case: name, choices }) =>
      choices.map((choice) => ({ name, choice })),
    ),
    ({ choice }) => choice,
  );
  console.log("  Undecided shapes, reported and not judged:");
  for (const [choice, entries] of byChoice)
    console.log(`    ${choice}: ${entries.map(({ name }) => name).join("; ")}`);
}

async function checkCandidate(file, { grammars, stage }) {
  const candidate = await import(pathToFileURL(resolve(file)));
  if (typeof candidate.createFilter !== "function")
    throw new Error(`${file} must export createFilter(grammar)`);
  const reports = [];
  for (const grammar of grammars) {
    const report = await checkFilter({
      createFilter: candidate.createFilter,
      placeholders: candidate.placeholders,
      grammar,
      stage,
    });
    printCandidate(report);
    for (const gap of gaps(report)) console.log(`  FAILED ${gap}`);
    reports.push({ ...report, gaps: gaps(report) });
  }
  const passed = reports.every(
    (report) => report.passed && report.gaps.length === 0,
  );
  console.log(passed ? "The filter passed." : "The filter failed.");
  return { filter: file, node: process.version, passed, reports };
}

/** Compares what was reported about a broken filter with its planted fault. */
function compareWithFault(report, filter, grammar) {
  const seen = {};
  for (const { group, kind } of report.problems)
    seen[group] = [...new Set([...(seen[group] ?? []), kind])].sort();
  const fails = filter.fails(grammar);
  const wrong = [];
  for (const [group, kind] of Object.entries(fails))
    if (!seen[group]?.includes(kind)) wrong.push(`${group}: ${kind} missed`);
  for (const group of Object.keys(seen))
    if (!(group in fails)) wrong.push(`${group}: ${seen[group]} for no reason`);
  if (filter.catches) {
    const caught = new Set(
      report.problems
        .filter(({ kind, delivery }) => kind === "leak" && delivery === "whole")
        .map((problem) => problem.case),
    );
    for (const testCase of buildCases(grammar, "all"))
      if (filter.catches(testCase, grammar) && !caught.has(testCase.name))
        wrong.push(`no leak reported: ${testCase.name}`);
  }
  return { filter: filter.name, grammar: grammar.name, reported: seen, wrong };
}

async function fileHashes() {
  const names = (await readdir(FOLDER, { recursive: true }))
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => /\.(?:mjs|json)$/.test(name))
    .filter((name) => !name.startsWith("results/"))
    .sort();
  const hashes = {};
  for (const name of names)
    hashes[name] = createHash("sha256")
      .update(await readFile(join(FOLDER, name)))
      .digest("hex");
  return hashes;
}

async function checkFixture(grammars) {
  console.log(
    `Self-check of the speech filter fixture, Node ${process.version}\n`,
  );
  checkCli(grammars[0]);
  let passed = true;
  const coverage = [];
  const valid = [];
  console.log("Filters that must pass:");
  for (const { name, create, stage = "all", placeholders } of VALID)
    for (const grammar of grammars) {
      const report = await checkFilter({
        createFilter: create,
        grammar,
        stage,
        placeholders,
      });
      const wrong = [
        ...report.problems.map(
          (problem) => `${problem.case}: ${problem.kind}, ${problem.detail}`,
        ),
        ...gaps(report),
      ];
      passed &&= wrong.length === 0;
      console.log(
        `  ${wrong.length ? "FAILED" : "ok"}  ${name}, ${grammar.name}, stage ${stage}`,
      );
      for (const line of wrong) console.log(`        ${line}`);
      valid.push({ filter: name, grammar: grammar.name, stage, wrong });
      if (name === VALID[0].name) {
        const { groups, splits, cuts, checkpoints } = report;
        coverage.push({
          grammar: grammar.name,
          groups,
          splits,
          cuts,
          checkpoints,
        });
      }
    }
  const broken = [];
  console.log("\nPlanted faults that must be caught, and nothing else:");
  for (const filter of brokenFilters(grammars))
    for (const grammar of grammars) {
      const report = await checkFilter({
        createFilter: filter.create,
        grammar,
        everyCutTwice: false,
      });
      filter.verify?.(report);
      const result = compareWithFault(report, filter, grammar);
      passed &&= result.wrong.length === 0;
      const fails = Object.entries(filter.fails(grammar));
      console.log(
        `  ${result.wrong.length ? "FAILED" : "ok"}  ${filter.name}, ${grammar.name}: ${fails.map(([group, kind]) => `${group} ${kind}`).join(", ") || "no fault here"}`,
      );
      for (const line of result.wrong) console.log(`        ${line}`);
      broken.push(result);
    }
  console.log("\nCoverage of each run:");
  for (const entry of coverage) printCoverage({ ...entry, stage: "all" });
  console.log(passed ? "\nSelf-check passed." : "\nSelf-check failed.");
  return {
    node: process.version,
    passed,
    files: await fileHashes(),
    coverage,
    valid,
    broken,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      filter: { type: "string" },
      grammar: { type: "string" },
      stage: { type: "string", default: "all" },
      json: { type: "string" },
    },
  });
  if (!values.filter && (values.grammar || values.stage !== "all"))
    throw new Error("--grammar and --stage need --filter");
  const grammars = await readGrammars(values.grammar);
  const result = values.filter
    ? await checkCandidate(values.filter, { grammars, stage: values.stage })
    : await checkFixture(grammars);
  if (values.json)
    await writeFile(values.json, `${JSON.stringify(result, null, 2)}\n`);
  return result.passed ? 0 : 1;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`Could not run: ${error.message}`);
  process.exitCode = 2;
}
