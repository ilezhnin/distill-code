// Sleep: turns what was said lately into a few summary memories, batch by batch.
//
//   start -> reading -> ready -> committed -> undone
//               |         |
//               +---------+--> cancelled, or refused when the basis changed
//
// - A run names what it reads and keeps no copy of it. Its state is plain data,
//   so a run that was cut goes on with the first batch that has no result.
// - A summary rests on everything that its batch showed, whatever the author of
//   the summary says. Forgetting any of it puts the summary out of use.
// - A run whose basis changed, because something it read was forgotten,
//   corrected or edited, is refused as a whole and its drafts are erased. The
//   next sleep reads what is left.
// - Undo archives the summaries. What they were made of stays as it was.
//
// This module starts no model. The caller sends a batch and brings the result.

import { realExchange } from "../bond/bond.mjs";
import { findSecret } from "../memory/secrets.mjs";
import {
  invalid,
  Refusal,
  readId,
  readList,
  readObject,
  readOneOf,
  readVersion,
  readWhole,
} from "../refusal.mjs";
import { readStep, TRAITS } from "../traits/traits.mjs";

/**
 * Something in use: a message or a memory with its text.
 * @typedef {{ source: import("../memory/memory-book.mjs").Source, author: string, text: string }} Used
 */

const VERSION = 1;
const BATCH_BYTES = 16 * 1024;
// Leave room for the summary, proposals and recent reports in sleep-show.
const BASIS_BYTES = 112 * 1024;
/** A longer message is left out. The answer to the host has a limit too. */
const MAX_ITEM_BYTES = 32 * 1024;
/** What does not fit into one run is left for the next. */
const MAX_BATCHES = 8;
const MAX_SUMMARIES = 5;
const MAX_SUMMARY = 2000;
const OUTCOMES = ["committed", "cancelled", "refused"];

const REFUSALS = {
  sleep_running: "A sleep is running. Commit or cancel it first.",
  no_sleep: "No sleep is running.",
  nothing_new: "Nothing new was said since the last sleep.",
  sleep_not_ready: "The sleep still has batches without a result.",
  sleep_ready: "Every batch has its result. Commit the sleep.",
  wrong_attempt: "The result belongs to another attempt.",
  unknown_run: "No committed sleep has this id.",
  already_undone: "The sleep was undone already.",
};
const refusal = (code, details) => new Refusal(code, REFUSALS[code], details);

const keyOf = (source) =>
  "memory" in source
    ? `memory ${source.memory}`
    : `${source.session}/${source.turn}`;

/** The messages of one turn stay together, unless they fill a batch. */
const groupOf = (source) =>
  "memory" in source
    ? keyOf(source)
    : `${source.session}/${source.turn.split("/", 1)[0]}`;

function readSource(value) {
  const source = readObject(value, "source", [
    "memory",
    "session",
    "turn",
    "start",
    "end",
  ]);
  if (source.memory !== undefined) {
    readObject(value, "source", ["memory"]);
    return Object.freeze({ memory: readId(source.memory, "memory") });
  }
  return Object.freeze({
    session: readId(source.session, "session"),
    turn: readId(source.turn, "turn"),
    start: readWhole(source.start, "start", 0),
    end: readWhole(source.end, "end", source.start + 1),
  });
}

function readSummary(text) {
  if (
    typeof text !== "string" ||
    text.length > MAX_SUMMARY ||
    !text.isWellFormed() ||
    !/[\p{L}\p{N}]/u.test(text)
  ) {
    throw invalid("summaries");
  }
  const secret = findSecret(text);
  if (secret) {
    throw new Refusal("secret", "The text carries a secret.", { secret });
  }
  return text;
}

/** What the author of the summaries returns for one batch. */
function readResult(value) {
  const {
    summaries,
    drift = [],
    bondDelta,
  } = readObject(value, "result", ["summaries", "drift", "bondDelta"]);
  const result = Object.freeze({
    summaries: readList(summaries, "summaries", readSummary, MAX_SUMMARIES),
    drift: readList(drift, "drift", readStep, TRAITS.length),
    ...(bondDelta !== undefined && {
      bondDelta: readWhole(bondDelta, "bondDelta", -25, 25),
    }),
  });
  if (
    (result.drift.length > 0 || result.bondDelta) &&
    result.summaries.length === 0
  ) {
    throw new Refusal(
      "missing_evidence",
      "A change requires a summary as evidence.",
    );
  }
  return result;
}

const readCounts = (value, name, fields) => {
  const counts = readObject(value, name, fields);
  return Object.freeze(
    Object.fromEntries(
      fields.map((field) => [field, readWhole(counts[field], field, 0)]),
    ),
  );
};
const readSkipped = (value) =>
  readCounts(value, "skipped", ["secret", "tooLong", "later"]);

function readRun(value) {
  if (value === null) return null;
  const { id, startedAt, skipped, attempt, batches } = readObject(
    value,
    "run",
    ["id", "startedAt", "skipped", "attempt", "batches"],
  );
  const list = readList(batches, "batches", (batch) => {
    const { basis, result } = readObject(batch, "batch", ["basis", "result"]);
    return Object.freeze({
      basis: readList(basis, "basis", readSource),
      result: result === null ? null : readResult(result),
    });
  });
  if (list.length === 0) throw invalid("batches");
  return Object.freeze({
    id: readId(id, "id"),
    startedAt: readWhole(startedAt, "startedAt", 0),
    skipped: readSkipped(skipped),
    attempt: attempt === null ? null : readId(attempt, "attempt"),
    batches: list,
  });
}

function readReport(value) {
  const report = readObject(value, "report", [
    "run",
    "startedAt",
    "endedAt",
    "outcome",
    "undoneAt",
    "skipped",
    "read",
    "changed",
    "dropped",
    "drift",
    "batches",
  ]);
  const { undoneAt } = report;
  return Object.freeze({
    run: readId(report.run, "run"),
    startedAt: readWhole(report.startedAt, "startedAt", 0),
    endedAt: readWhole(report.endedAt, "endedAt", 0),
    outcome: readOneOf(report.outcome, "outcome", OUTCOMES),
    undoneAt: undoneAt === null ? null : readWhole(undoneAt, "undoneAt", 0),
    skipped: readSkipped(report.skipped),
    read: readCounts(report.read, "read", ["messages", "memories"]),
    changed: readWhole(report.changed, "changed", 0),
    dropped: readWhole(report.dropped, "dropped", 0),
    drift: readList(report.drift, "drift", readStep),
    batches: readList(report.batches, "batches", (batch) => {
      const { basis, memories } = readObject(batch, "batch", [
        "basis",
        "memories",
      ]);
      return Object.freeze({
        basis: readList(basis, "basis", readSource),
        memories: readList(memories, "memories", (id) =>
          readId(id, "memories"),
        ),
      });
    }),
  });
}

/** `run` is the sleep that is going on, or null. `reports` has the ended ones. */
export function readSleep(saved) {
  const { version, run, reports } = readObject(saved, "sleep", [
    "version",
    "run",
    "reports",
  ]);
  return Object.freeze({
    version: readVersion(version, VERSION),
    run: readRun(run),
    reports: readList(reports, "reports", readReport),
  });
}

export const createSleep = () =>
  readSleep({ version: VERSION, run: null, reports: [] });

function running({ run }) {
  if (!run) throw refusal("no_sleep");
  return run;
}

const firstOpen = ({ batches }) =>
  batches.findIndex(({ result }) => result === null);

export const phaseOf = ({ run }) =>
  run === null ? "awake" : firstOpen(run) === -1 ? "ready" : "reading";

/** What earlier sleeps have read, as long as their summaries are in use. */
function alreadyRead({ reports }, memoriesInUse) {
  const read = new Set();
  for (const { outcome, undoneAt, batches } of reports) {
    if (outcome !== "committed" || undoneAt !== null) continue;
    for (const { basis, memories } of batches) {
      if (!memories.every((id) => memoriesInUse.has(id))) continue;
      for (const source of basis) read.add(keyOf(source));
    }
  }
  return read;
}

function memoryIds(used) {
  return new Set(
    used.flatMap(({ source }) => ("memory" in source ? [source.memory] : [])),
  );
}

/**
 * Plans a run over what no sleep has read yet. The newest batches come first
 * into the run when not all fit.
 * @param {{ id: string, now: number, used: readonly Used[] }} from
 */
export function startSleep(sleep, { id, now, used, fits = () => true }) {
  if (sleep.run) throw refusal("sleep_running", { run: sleep.run.id });
  const read = alreadyRead(sleep, memoryIds(used));
  const skipped = { secret: 0, tooLong: 0, later: 0 };
  const groups = [];
  let open = "";
  for (const { source, author, text } of used) {
    if (author === "sleep" || read.has(keyOf(source))) continue;
    const size = Buffer.byteLength(text);
    const item = { author, text };
    const bytes = Buffer.byteLength(JSON.stringify(source)) + 1;
    if (findSecret(text)) skipped.secret += 1;
    else if (size > MAX_ITEM_BYTES || !fits([item], [source])) skipped.tooLong += 1;
    else {
      const group = groups.at(-1);
      if (open === groupOf(source) && group.size + size <= BATCH_BYTES &&
          group.bytes + bytes <= BASIS_BYTES &&
          fits([...group.items, item], [...group.basis, source])) {
        group.size += size;
        group.bytes += bytes;
        group.basis.push(source);
        group.items.push(item);
      } else groups.push({ size, bytes, basis: [source], items: [item] });
      open = groupOf(source);
    }
  }
  const planned = [];
  for (const { size, bytes, basis, items } of groups) {
    const last = planned.at(-1);
    if (last && last.size + size <= BATCH_BYTES &&
        last.bytes + bytes <= BASIS_BYTES &&
        fits([...last.items, ...items], [...last.basis, ...basis])) {
      last.size += size;
      last.bytes += bytes;
      last.basis.push(...basis);
      last.items.push(...items);
    } else planned.push({ size, bytes, basis: [...basis], items: [...items] });
  }
  if (planned.length === 0) throw refusal("nothing_new", { skipped });
  const chosen = planned.slice(-MAX_BATCHES);
  skipped.later = planned
    .slice(0, -MAX_BATCHES)
    .reduce((sum, { basis }) => sum + basis.length, 0);
  const batches = chosen.map(({ basis }) => ({ basis, result: null }));
  const run = { id, startedAt: now, skipped, attempt: null, batches };
  return readSleep({ ...sleep, run });
}

/** How much of what the run reads is not in use any more. */
export function changedBasis(sleep, used) {
  const left = new Set(used.map(({ source }) => keyOf(source)));
  return running(sleep)
    .batches.flatMap(({ basis }) => basis)
    .filter((source) => !left.has(keyOf(source))).length;
}

/**
 * The first batch without a result, under a new attempt. An older attempt that
 * never came back is given up, and its result is not taken any more.
 * @param {{ attempt: string, used: readonly Used[] }} from
 */
export function nextBatch(sleep, { attempt, used }) {
  const run = running(sleep);
  const place = firstOpen(run);
  if (place === -1) throw refusal("sleep_ready");
  const texts = new Map(used.map((one) => [keyOf(one.source), one]));
  const items = run.batches[place].basis.map((source) => {
    const { author, text } = texts.get(keyOf(source));
    return { author, text };
  });
  return {
    sleep: readSleep({ ...sleep, run: { ...run, attempt } }),
    batch: place + 1,
    batches: run.batches.length,
    items,
  };
}

/** Keeps the result of a batch. This is the checkpoint. */
export function finishBatch(sleep, { attempt, result }) {
  const run = running(sleep);
  if (run.attempt === null || run.attempt !== attempt) {
    throw refusal("wrong_attempt");
  }
  const place = firstOpen(run);
  const batches = run.batches.map((batch, at) =>
    at === place ? { ...batch, result: readResult(result) } : batch,
  );
  return readSleep({ ...sleep, run: { ...run, attempt: null, batches } });
}

/** The ids are fixed, so a commit that was cut can be repeated. */
const memoryId = (run, batch, place) => `sleep-${run.id}-${batch}-${place}`;

const draftIds = (run) =>
  run.batches.flatMap(({ result }, batch) =>
    (result?.summaries ?? []).map((_, place) => memoryId(run, batch, place)),
  );

function knownIds(history) {
  const { memories } = history.toJSON().memories;
  return new Set(memories.map(({ id }) => id));
}

function end(sleep, { outcome, now, ...found }) {
  const run = running(sleep);
  const basis = run.batches.flatMap((batch) => batch.basis);
  const memories = basis.filter((source) => "memory" in source).length;
  const report = {
    run: run.id,
    startedAt: run.startedAt,
    endedAt: now,
    outcome,
    undoneAt: null,
    skipped: run.skipped,
    read: { messages: basis.length - memories, memories },
    changed: 0,
    dropped: 0,
    drift: [],
    batches: [],
    ...found,
  };
  return readSleep({
    ...sleep,
    run: null,
    reports: [...sleep.reports, report],
  });
}

/** A commit that was cut may have left summaries. They go too. */
function endWithout(sleep, history, found) {
  const known = knownIds(history);
  const left = draftIds(running(sleep)).filter((id) => known.has(id));
  return {
    sleep: end(sleep, found),
    history: left.length > 0 ? history.archive(left) : history,
    steps: [],
  };
}

/** Gives the run up and erases its drafts. */
export function cancelSleep(sleep, { now, history }) {
  return endWithout(sleep, history, { outcome: "cancelled", now });
}

/** Ends a run as refused when its basis changed. Otherwise returns null. */
export function refuseIfChanged(sleep, { now, used, history }) {
  const changed = changedBasis(sleep, used);
  if (changed === 0) return null;
  return endWithout(sleep, history, { outcome: "refused", now, changed });
}

export function evaluationRubric(bond, run, batch, history, now) {
  if (
    !bond?.enabled ||
    !bond.autoProgress ||
    !bond.stage.rubric.trim() ||
    run.startedAt < bond.scoreSince
  )
    return null;
  // A batch can split a long turn or contain two unrelated half turns.
  // Match both authors by the exact message keys of a completed exchange.
  const keys = new Set(
    batch.basis
      .filter((one) => "turn" in one)
      .map(({ session, turn }) => session + "/" + turn.split("/", 2).join("/")),
  );
  const hasPair = history.toJSON().ledger.exchanges.some((exchange) => {
    if (
      exchange.startedAt < bond.scoreSince ||
      exchange.startedAt > now ||
      !realExchange(exchange)
    )
      return false;
    const prefix =
      [exchange.lineage, exchange.turn].map(encodeURIComponent).join("/") + "/";
    return ["operator", "companion"].every((author) =>
      exchange.messages.some(
        (one) =>
          one.author === author &&
          one.text?.trim() &&
          keys.has(prefix + encodeURIComponent(one.id)),
      ),
    );
  });
  return hasPair ? bond.stage.rubric : null;
}

/**
 * Writes the summaries, unless something that the run has read is not in use
 * any more. Then nothing is written and the run ends as refused. `steps` are the
 * trait changes, each with the summaries of its batch as evidence.
 *
 * @param {object} from
 * @param {number} from.now
 * @param {readonly Used[]} from.used What is in use in `history`.
 * @param {import("../history/companion-history.mjs").CompanionHistory} from.history
 */
export function commitSleep(sleep, { now, used, history, bond }) {
  const run = running(sleep);
  const refused = refuseIfChanged(sleep, { now, used, history });
  if (refused) return refused;
  if (firstOpen(run) !== -1) throw refusal("sleep_not_ready");
  const known = knownIds(history);
  let next = history;
  let dropped = 0;
  const steps = [];
  const evaluations = [];
  const batches = run.batches.map(({ basis, result }, batch) => {
    const memories = [];
    for (const [place, text] of result.summaries.entries()) {
      const id = memoryId(run, batch, place);
      const draft = { id, author: "sleep", kind: "summary", text };
      try {
        if (!known.has(id)) next = next.remember({ ...draft, sources: basis });
        memories.push(id);
      } catch (error) {
        // The operator has forgotten these very words. The rest still holds.
        if (error.code !== "revoked_statement") throw error;
        dropped += 1;
      }
    }
    if (memories.length > 0) {
      if (
        result.bondDelta &&
        memories.length === result.summaries.length &&
        evaluationRubric(bond, run, run.batches[batch], history, now)
      ) {
        evaluations.push({
          run: run.id,
          batch: batch + 1,
          at: now,
          delta: result.bondDelta,
          memories,
        });
      }
      for (const step of result.drift) {
        steps.push({ run: run.id, ...step, memories });
      }
    }
    return { basis, memories };
  });
  const drift = steps.map(({ trait, step }) => ({ trait, step }));
  const found = { outcome: "committed", now, dropped, drift, batches };
  return { sleep: end(sleep, found), history: next, steps, evaluations };
}

/** Archives what a committed run wrote. Its trait steps lose their evidence. */
export function undoSleep(sleep, { run, now, history }) {
  const report = sleep.reports.find((one) => one.run === run);
  if (report?.outcome !== "committed") throw refusal("unknown_run");
  if (report.undoneAt !== null) throw refusal("already_undone");
  const written = report.batches.flatMap(({ memories }) => memories);
  return {
    sleep: readSleep({
      ...sleep,
      reports: sleep.reports.map((one) =>
        one === report ? { ...one, undoneAt: now } : one,
      ),
    }),
    history: written.length > 0 ? history.archive(written) : history,
  };
}

/** A report as the operator reads it, without the list of all it has read. */
export function describeReport({ batches, ...report }) {
  return { ...report, memories: batches.flatMap(({ memories }) => memories) };
}
