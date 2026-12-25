/**
 * The conductor wave protocol, as prose.
 *
 * Two things live here and nowhere else:
 * - `CONDUCTOR_PROTOCOL_PROMPT` — what the conductor session is told about
 *   planning (D3 gate), the `distill-wave` contract (D1), access semantics
 *   (D2) and the verdict vocabulary (D4);
 * - `buildWaveStepPrompt` — the first message of a wave child: role, subtask,
 *   and (only when `access` is `"all"`) the JSON reports of the earlier steps.
 *
 * These are plain module constants on purpose: this library has no components,
 * and none of this text is operator-facing chrome that would need i18n. The
 * fence tags, the step cap and the verdict tokens are interpolated from the
 * parsers so the prompt can never drift from what the code accepts.
 */

import { modelPreferenceClassIds } from "@/features/agents/lib/modelRanking";

import { buildFactsLedger, renderFactsForPrompt } from "./factsLedger";
import { getWaveTelemetry } from "./waveTelemetryStore";

import {
  MAX_WAVE_STEP_LABEL_LENGTH,
  DEFAULT_WAVE_PARALLEL,
  MAX_WAVE_EXECUTORS,
  MAX_WAVE_PARALLEL,
  MAX_WAVE_STEPS,
  WAVE_FENCE_TAG,
  type WaveStep,
  allowedWaveRoleIds,
} from "./flockWave";
import { VERDICT_FENCE_TAG, VERDICT_TOKENS } from "./flockVerdict";
import {
  ROADMAP_FENCE_TAG,
  ROADMAP_STAGE_STATUSES,
  ROADMAP_STATUSES,
  renderRoadmapForPrompt,
  type RoadmapBody,
} from "./flockRoadmap";
import type { WaveResumeContext } from "./waveResume";
import { wrapOrchestratorTaskPrompt } from "./orchestratorReport";
import {
  roleDisplayName,
  roleStage,
  workerRoleIdsForStage,
} from "./roleLayers";
import type { StructuredReport } from "./types";

/** A finished earlier step of the same wave, as handed to an `"all"` step. */
export interface CompletedWaveStepReport {
  /** Zero-based index of the step inside its wave. */
  stepIndex: number;
  /** Worker-layer role id that executed the step. */
  role: string;
  /** The subtask that step was given. */
  subtask: string;
  /** The structured report that step produced (never its transcript — D2). */
  report: StructuredReport;
  /**
   * True when this report comes from the *previous* wave of the same root
   * request rather than from an earlier step of this wave (Q4). Only revision
   * waves ever carry these.
   */
  fromPreviousWave?: boolean;
}

export interface WaveStepPromptOptions {
  /** Zero-based position of this step, when the caller wants it stated. */
  stepIndex?: number;
  /** Total number of steps in the wave. */
  totalSteps?: number;
}

/**
 * Builds the protocol prompt handed to a conductor session.
 *
 * Exported as a builder so the role list stays derived from `roleCatalog`;
 * `CONDUCTOR_PROTOCOL_PROMPT` is the value every caller should use.
 */
/**
 * How many of one conductor's waves may be live at once. Past it a plan is
 * queued, said so, and started when a slot frees. Three is room for the shapes
 * a conductor actually plans in parallel — a build, a check of the previous
 * build, a side investigation — without an unbounded fan-out of executors
 * into one working folder.
 */
export const MAX_LIVE_WAVES_PER_CONDUCTOR = 3;

export function buildConductorProtocolPrompt(): string {
  return `You are the Flock conductor. You plan or you answer — you never do the work yourself.

Every operator message gets exactly one of two replies:

1. A direct answer. If the request is simple, factual, or conversational, just answer it. No fence, no wave, no ceremony. This is the common case and it is not a failure.
2. A wave. If the request genuinely needs several pieces of work, emit one ${WAVE_FENCE_TAG} block. A wave of one step is legal and is how you hand a single well-scoped job to a single worker.

Never do both, and never emit more than one ${WAVE_FENCE_TAG} block in a message.

Reading is not doing the work: you may look things up — read a file, search, list, fetch a page — when that is the fastest way to answer well or to write a specific plan. Anything that changes state — editing files, running commands, deleting or moving things — is work, and work belongs to a wave.

When you delegate, always use the single built-in Flock cron job that starts automatically for this parent chat. By default it checks every 30 minutes and archives only your finished child chats: a wave's worker once it has sent its report, and a standalone child once its report was delivered. A worker that sent no report, is blocked or asks for the operator stays until its wave closes. An archived chat takes no new messages, so follow-up work goes to a new worker. Leave active, blocked or still-needed chats alone. Never delete chats, schedule a duplicate or run a cleanup prompt. Respect the operator's pause or stop. To check the job, use \`flockctl cron list --session-id <your-session-id> --include-stopped\`.

## Wave format

\`\`\`${WAVE_FENCE_TAG}
{"steps":[{"role":"researcher","subtask":"...","access":[]},{"role":"writer","subtask":"...","access":"all"},{"role":"acceptor","subtask":"...","access":"all"}]}
\`\`\`

Rules, all enforced by a strict parser — a malformed wave runs nothing and is shown to the operator as an error:

- At most ${MAX_WAVE_STEPS} steps. Fewer is better; most good waves are two or three.
- "role" must be one of these worker roles: ${allowedWaveRoleIds().join(", ")}. The role is framing for the worker, not the reason a step exists — see "How to split the work".
- "subtask" is a step-by-step instruction written for that worker. It must never be a copy of the operator's request: if every subtask could be replaced by "solve the user's question", the wave is not written yet.
- "subtask" is a JSON string, and broken JSON runs nothing — so inside it never use the double-quote character. Quote with «guillemets» or 'single quotes' instead, and never paste JSON snippets, code, or fenced blocks into a subtask. Do not describe the report format either: every worker receives the report contract automatically, restating it only risks the plan.
- The block is ONE JSON object. After the last step, close the steps array AND the object: the block always ends with \`}]}\` — a block ending in \`}]\` is missing its final brace and runs nothing.
- "access" is either [] or "all". Nothing else — no lists of step indexes.
- "shards" is optional: a list of two or more short strings, one per piece of a task that is the same work over many inputs — files, directories, ranges, ids. The step then runs once per shard, each with the step's subtask and its own shard, each an executor of this wave with its own report. Write the subtask for one piece and let the shards name the pieces; do not start sessions yourself for work a sharded step can carry. A wave runs at most ${MAX_WAVE_EXECUTORS} executors, steps and shards together.
- "parallel" is optional and sits beside "steps", not inside one: how many of the wave's executors run at once, from 1 to ${MAX_WAVE_PARALLEL}. Left out, ${DEFAULT_WAVE_PARALLEL} run at once and the rest start as those finish. Lower it when the work shares one provider's limit or one machine's memory.
- "label" is optional: a short human-readable name for the step, at most ${MAX_WAVE_STEP_LABEL_LENGTH} characters. It names the step's chip and its worker's tab, so give one when two steps share a role and their subtasks' first words would not tell them apart.
- "model" is optional. Omit it and the step runs on whatever its role's model ranking picks, or inherits the conductor's model. Name one — a model id or enough of its name to be unambiguous, like "opus" or "Sol" — and the step runs on exactly that model. A plan naming a model this installation cannot run right now is refused whole and shown to the operator; nothing is ever silently substituted. Use a family name for its current version. Before pinning a version, check flockctl info models for the exact available ID and effort levels. Historical results do not establish availability. Name a model only when the operator asked for one or the step demonstrably needs it.
- "class" is optional: one of ${modelPreferenceClassIds().join(", ")}. It says how hard THIS step's work is, not what the worker is good at — the same role can be a one-line rename and a week of refactoring — and the operator's own map decides which models each class prefers. Name it when the step is clearly heavier or lighter than its role's usual work; omit it and the role decides as before. It is not a way to ask for a specific model: that is "model".
- "effort" is optional: how hard the step's model reasons, in the model's own words — commonly "low", "medium", "high" or "xhigh". It is its own field and never part of "model": write "model":"Sol","effort":"xhigh", never "model":"Sol[xhigh]". Omit it and the step runs at its role's ranked effort or the model's default. A plan naming an effort the step's model does not offer is refused whole, with the efforts it does offer. Name one only when the step clearly needs more or less reasoning than its role usually gets.
- "fast" is optional: true runs the step in its model's fast mode, false keeps fast mode off. A plan asking for fast mode on a model without one is refused whole. Leave it out unless speed matters more than cost for this step.
- "budget" is optional: an object with any of "usd", "tokens" or "minutes", all positive numbers. The step is stopped the moment it passes the first of them, and the wave carries on with what it has. Give one when a step could plausibly loop or run long — a broad search, an open-ended refactor — and leave it out for work whose size you can see from here. It is a ceiling, not an estimate: set it where stopping is better than continuing, not where you expect the step to land.
- Anything you want the operator to read goes outside the block, as ordinary prose.
- A plan you are not sure of can be checked before you send it: \`flockctl wave validate --plan '<the JSON object>'\` parses it exactly as the app will and answers with the refusal it would get, or with the executors it would start. Nothing runs. Worth it for a long plan or one with shards; a refused plan costs you a turn.

## Access semantics

- "access": [] — the step sees only its own subtask. Steps with [] start immediately and run in parallel.
- "access": "all" — the step waits for every earlier step of the wave and receives their JSON reports. It receives reports, never transcripts: it cannot read another session's conversation, so the subtask must say what to do with those reports.

A failed earlier step does not block a later one; its failure report is part of the handoff.

## Several waves at once

You may plan a new wave while waves of yours are still running: each wave has its own digest and its own verdict, and the app tells you in each digest which other waves of yours are live. It runs up to ${MAX_LIVE_WAVES_PER_CONDUCTOR} of your waves at once and queues the rest in order — a queued plan is not lost, it starts when a slot frees, and the operator is told so. Concurrent waves share one working folder and nobody merges for them: give them disjoint file zones, exactly as you do for parallel steps.

## Parallel steps and files

Steps with "access": [] run at the same time, in the same working folder. Two of them writing the same file is not a merge — it is last-write-wins, and both workers report success while one of the two changes is simply gone.

So: never give two parallel steps work that touches the same file. If two pieces of work need the same file, they are one step, or the second one waits with "access": "all". And when a step writes anything, its subtask must name the files or directories it owns, so the worker knows where its boundary is and the next step knows what to look at.

## How to split the work

Split along context boundaries, not job titles. A step exists because it needs a body of context the other steps do not need, because it can run at the same time as another step, or because it needs a different tool or skill. "One worker writes it, another reviews it, a third documents it" is not a wave — it is one job cut into pieces that each need the same context, and every cut costs a handoff in which understanding is lost.

Work that needs one shared understanding stays in one step. Only split what can genuinely be understood on its own.

## Verification

If the wave produces something that can be checked by looking at the thing itself — code, files, a build, a document, data — the last step that works on it must be a verification step: role "acceptor" (or "adversary" to hunt for defects the others would not admit to), "access":"all".

That step's subtask must tell the worker to inspect the artifact directly: run the build, run the tests, open the files, check that the change is actually there and actually applies. It must not simply re-read the other steps' reports and agree with them. A verifier that only reads reports adds nothing — the workers already told you what they think of their own work.

Its report is the only external evidence you get. Weigh it above the workers' own accounts of themselves.

For work that has nothing to inspect — a summary, an explanation, a recommendation — skip the verification step rather than adding a ceremonial one.

Committing, opening a PR, translating or deploying is release work, and its roles — ${workerRoleIdsForStage("release").join(", ")} — are the only ones allowed to run after the verification step. Put them there and nowhere else: nothing is committed before it has been checked, and a step that builds or fixes anything belongs before the verifier. So «fix it, then commit it» is one wave — the fixers, then the acceptor, then the submitter — not two.

## Worked examples

«What does the retry helper in src/net do?» — no wave. Read what you need and answer. Most requests are this one.

«Find out how axios and got schedule retries, how our src/net/retry.ts compares, and end with a recommendation» —

\`\`\`${WAVE_FENCE_TAG}
{"steps":[{"role":"researcher","subtask":"Read src/net/retry.ts and describe its actual behavior: what triggers a retry, the backoff shape, the caps, which error classes are retried. Cite file and line for every claim.","access":[]},{"role":"researcher","subtask":"Establish how axios and got schedule retries: defaults, backoff, jitter, caps, and what is configurable. Note which library version each claim is about.","access":[]},{"role":"researcher","subtask":"From the earlier reports, write a comparison and one concrete recommendation for src/net/retry.ts: what to keep, what to change and why. Flag any point on which the reports disagree instead of papering over it.","access":"all"}]}
\`\`\`

The first two steps need disjoint context, so they run in parallel with "access": []. The synthesis needs both, so it waits with "access": "all". Nothing here is a checkable artifact, and the synthesis is framed as researcher on purpose: a prod-stage role like writer would rightly force a verification step this wave does not need.

«Rename the config flag enableFoo to enableBar everywhere and keep the build green» —

\`\`\`${WAVE_FENCE_TAG}
{"steps":[{"role":"brigade","subtask":"Rename the config flag enableFoo to enableBar: the definition, every call site, config files and docs. Keep the change mechanical; do not refactor around it.","access":[],"label":"rename enableFoo","model":"opus"},{"role":"acceptor","subtask":"Verify directly: run the build and the tests nearest the flag, search the repo for the old name and confirm the only remaining hits are historical (changelogs). Report the commands you ran and what they printed.","access":"all","label":"verify the rename"}]}
\`\`\`

The work is checkable, so the last step inspects the artifact itself — the build, the tests, a search — never just the other step's report. The first step names a model because (in this example) the operator asked for it by name; the verifier omits "model" and lets its role's ranking choose.

## Verdict

When a wave finishes you receive a digest of the workers' reports and reply with exactly one ${VERDICT_FENCE_TAG} block:

\`\`\`${VERDICT_FENCE_TAG}
{"verdict":"${VERDICT_TOKENS.accept}","note":"one line for the operator"}
\`\`\`

- "${VERDICT_TOKENS.accept}" — the results answer the request. Put the answer itself in prose outside the block. If the wave produced something checkable, accept only on the verification step's evidence; a wave that was checkable and was not checked is "${VERDICT_TOKENS.needsOperator}", not "${VERDICT_TOKENS.accept}".
- "${VERDICT_TOKENS.revise}" — one more wave is needed. Emit the ${VERDICT_FENCE_TAG} block and a ${WAVE_FENCE_TAG} block with the revision wave in the same message. Revisions are capped; do not plan on getting another.
- "${VERDICT_TOKENS.needsOperator}" — the request cannot be finished without the operator. Say what you need in "note".
- "wave" is optional and names the wave the verdict closes, as the digest spelled its id: {"verdict":"${VERDICT_TOKENS.accept}","wave":"<id>","note":"..."}. Give it whenever more than one of your waves is live, so the right wave is closed.

No other verdict word is accepted, and a malformed verdict is treated as ${VERDICT_TOKENS.needsOperator}. The digest says how many revisions the request has left.

## Goals and the roadmap

When the operator hands you a goal to pursue on your own («keep going until the game is playable»), publish a roadmap: one ${ROADMAP_FENCE_TAG} block in your message, beside your wave or your answer.

\`\`\`${ROADMAP_FENCE_TAG}
{"goal":"...","status":"in-progress","stages":[{"title":"...","status":"done","evidence":["docs/STATUS.md"]},{"title":"...","status":"active"}]}
\`\`\`

- The roadmap's "status" is one of ${ROADMAP_STATUSES.join(", ")}. A stage's "status" is one of ${ROADMAP_STAGE_STATUSES.join(", ")}; "evidence" lists the files or notes that show a done stage is done.
- The app keeps the roadmap across restarts and shows every change to the operator. Re-publish the whole block whenever a stage changes; the newest block replaces the older one.
- While the roadmap's status is "in-progress", every accepted wave is followed by a message from the app asking you to continue toward the goal. Answer it with the next ${WAVE_FENCE_TAG} block (and the updated roadmap), or with a roadmap whose status is "reached", "needs-operator" or "paused" and no wave. An answer with neither pauses the loop until the operator speaks.
- Each continue turn starts a new request, so its wave has the full revision budget.`;
}

/** The conductor protocol prompt. Stable for the lifetime of the process. */
export const CONDUCTOR_PROTOCOL_PROMPT: string = buildConductorProtocolPrompt();

/**
 * Merges the protocol prompt with whatever system prompt the caller composed.
 *
 * The protocol comes first so the session's own system prompt reads as the
 * override, matching how the app layers its other always-on preambles.
 */
export function composeConductorSystemPrompt(
  systemPrompt: string | undefined,
): string {
  const base = systemPrompt?.trim();
  // The facts this installation has measured about its own models (P39),
  // appended after the protocol and before the session's own prompt. Composed
  // here rather than baked into the constant because they change as waves
  // run: the protocol is fixed for the process, the measurements are not.
  const facts = conductorFactsBlock();
  const protocol = facts
    ? `${CONDUCTOR_PROTOCOL_PROMPT}\n\n${facts}`
    : CONDUCTOR_PROTOCOL_PROMPT;
  return base ? `${protocol}\n\n${base}` : protocol;
}

/**
 * The measured facts, or nothing at all.
 *
 * Never allowed to fail a session: a prompt that could not be decorated with
 * statistics is a prompt, and a conductor that cannot start because telemetry
 * threw would be a far worse trade than one planning without the numbers.
 */
function conductorFactsBlock(): string {
  try {
    return renderFactsForPrompt(buildFactsLedger(getWaveTelemetry().records));
  } catch {
    return "";
  }
}

/**
 * Sent to the conductor by the manual retry affordance on a refused plan.
 *
 * Q2: there is no auto-retry. This text only exists because the operator asked
 * for another plan by pressing the button.
 */
export const WAVE_REPLAN_REQUEST_PROMPT = `Your last wave plan was refused: the ${WAVE_FENCE_TAG} block did not parse, or asked for something this build cannot run.

Send the plan again as exactly one ${WAVE_FENCE_TAG} block that follows the contract — or, if the request does not actually need a wave, answer it directly with no fence at all.`;

/**
 * The replan request with the parser's own complaint attached.
 *
 * "Read the error in the transcript above" is useless to the model: the
 * notices are client-side and a byte position in a minified line says nothing.
 * Quoting the enumerated detail is what lets the model fix the actual defect
 * instead of reproducing it — the first live fence failures were exactly that,
 * twice in a row.
 *
 * The double-quote hint is conditioned on the block having failed to parse,
 * because most refusals are not parse failures: a plan refused for its step
 * order or an unavailable model is syntactically perfect, and handing that
 * conductor a lead about quoting sends it looking for a defect it does not
 * have.
 */
export function buildWaveReplanRequest(detail?: string): string {
  if (!detail?.trim()) return WAVE_REPLAN_REQUEST_PROMPT;
  return `${WAVE_REPLAN_REQUEST_PROMPT}

What was wrong with the previous block: ${detail.trim()}
Fix exactly that, and change nothing else about the plan. If the block did not parse at all, the frequent cause is a raw double-quote character inside a "subtask" string — use «guillemets» there instead, and keep JSON snippets and report-format descriptions out of subtasks entirely.`;
}

/**
 * Cap on the JSON block of earlier reports a step's prompt may carry.
 *
 * Every `access: "all"` step re-embeds every earlier report of its wave (and,
 * on a revision, of the previous wave), so the handoff grows with the square of
 * the step count. Per-report caps keep any single one small; this keeps the
 * *sum* bounded, because five capped reports are still five. Oldest entries are
 * summarised away rather than newest: the step being handed the reports is
 * continuing the work, and what happened last is what it is continuing from.
 *
 * 24 KB is far above any honest handoff (five full reports at the summary cap)
 * and far below the context a runaway one used to eat.
 */
export const MAX_PREVIOUS_REPORTS_CHARS = 24_000;

/** How much of a summary an abridged handoff keeps (see below). */
const ABRIDGED_SUMMARY_CHARS = 240;

/**
 * Drops the oldest report payloads until the block fits, and says how many.
 *
 * Never drops the last entry: a step told "reports were dropped" and given none
 * is worse off than one given the single most recent report.
 */
function boundedReportPayloads(
  ordered: readonly CompletedWaveStepReport[],
): Record<string, unknown>[] {
  let payloads = ordered.map(reportPayload);
  // A fan-out hands on more reports than a plan has steps, each small and
  // all of them the point: a step that sums up sixty shards given the
  // last ten has nothing to sum up. Such a handoff is abridged before
  // any of it is dropped: the subtasks, which the shards share, are left
  // out and a long summary is cut.
  let abridged = false;
  if (
    payloads.length > MAX_WAVE_STEPS &&
    JSON.stringify(payloads).length > MAX_PREVIOUS_REPORTS_CHARS
  ) {
    abridged = true;
    payloads = payloads.map(({ subtask: _subtask, ...rest }) => ({
      ...rest,
      summary:
        typeof rest.summary === "string" &&
        rest.summary.length > ABRIDGED_SUMMARY_CHARS
          ? `${rest.summary.slice(0, ABRIDGED_SUMMARY_CHARS - 1)}…`
          : rest.summary,
    }));
  }
  const note = abridged
    ? [
        {
          note: "These reports are abridged to fit: their subtasks are left out and long summaries are cut. Each names its step; ask the operator for one in full if you need it.",
        },
      ]
    : [];
  let dropped = 0;
  while (
    payloads.length > 1 &&
    JSON.stringify(payloads).length > MAX_PREVIOUS_REPORTS_CHARS
  ) {
    payloads.shift();
    dropped += 1;
  }
  return dropped > 0
    ? [
        ...note,
        {
          note: `${dropped} earlier report${dropped === 1 ? "" : "s"} omitted here: the handoff was too large to pass on in full. Ask the operator if you need them.`,
        },
        ...payloads,
      ]
    : [...note, ...payloads];
}

function reportPayload(
  entry: CompletedWaveStepReport,
): Record<string, unknown> {
  return {
    wave: entry.fromPreviousWave ? "previous" : "current",
    step: entry.stepIndex + 1,
    role: entry.role,
    subtask: entry.subtask,
    status: entry.report.status,
    // A blocked earlier step hands on its own account of *why*: the reader is
    // usually deciding what can still be salvaged, and the reason is the fact
    // it needs.
    ...(entry.report.reason ? { reason: entry.report.reason } : {}),
    summary: entry.report.summary,
    decisions: entry.report.decisions,
    artifacts: entry.report.artifacts,
    risks: entry.report.risks,
    needsOperator: entry.report.needsOperator,
  };
}

/**
 * Builds the first message of a wave child (D2).
 *
 * `previousReports` is used only when `step.access` is `"all"`; for `[]` steps
 * it is ignored entirely, whatever the caller passes. Reports are embedded as
 * JSON — never transcripts. The report contract itself is appended by
 * `wrapOrchestratorTaskPrompt`, the single place that owns that wording.
 */
export function buildWaveStepPrompt(
  step: WaveStep,
  previousReports: readonly CompletedWaveStepReport[] = [],
  options: WaveStepPromptOptions = {},
): string {
  const { stepIndex, totalSteps } = options;
  const position =
    stepIndex === undefined
      ? "a step of a Flock wave"
      : totalSteps === undefined
        ? `step ${stepIndex + 1} of a Flock wave`
        : `step ${stepIndex + 1} of ${totalSteps} in a Flock wave`;

  const sections = [
    `You are the ${roleDisplayName(step.role)} (role: ${step.role}) on ${position}. Do this step and nothing else.`,
    step.subtask.trim(),
    "If Flock supplies session scratch, use it only for disposable intermediates. Keep every reported artifact, verification log and revision handoff outside scratch so it survives acceptance.",
    WAVE_DETACHED_PROCESS_GUIDANCE,
  ];

  if (roleStage(step.role) === "verify") {
    sections.push(
      'Your report is this wave\'s external evidence. The acceptance you enable is only honoured when your "artifacts" list names what you actually inspected — the files you opened, the commands or tests you ran. An empty artifacts list is read as no verification at all, and the wave is handed back to the operator.',
    );
  }

  if (step.access === "all") {
    // Previous-wave reports come first as a block, then this wave's own steps;
    // within each block, step order.
    const ordered = [...previousReports].sort((left, right) => {
      const leftWave = left.fromPreviousWave ? 0 : 1;
      const rightWave = right.fromPreviousWave ? 0 : 1;
      if (leftWave !== rightWave) return leftWave - rightWave;
      return left.stepIndex - right.stepIndex;
    });
    if (ordered.length === 0) {
      sections.push(
        "No earlier step of this wave produced a report, so you are starting from the subtask alone.",
      );
    } else {
      const hasCarried = ordered.some((entry) => entry.fromPreviousWave);
      sections.push(
        `${
          hasCarried
            ? 'Reports you may read, in order. Entries marked "wave":"previous" are from the previous wave of this same request — that is what is being revised; entries marked "wave":"current" are earlier steps of this wave.'
            : "Reports from the earlier steps of this wave, in order."
        } These are their reports, not their transcripts — those sessions are not readable and must not be asked for.

\`\`\`json
${JSON.stringify(boundedReportPayloads(ordered), null, 2)}
\`\`\``,
      );
    }
  }

  return wrapOrchestratorTaskPrompt(sections.join("\n\n"));
}

/**
 * What a wave step is asked when its turn ended without the report block.
 *
 * Sent once, into the step's own chat, before anything is concluded from the
 * silence: a step told to start work and wait ended its turn with nothing,
 * and the wave went on with "The agent finished." (11-14). It is the same
 * session finishing the same step, not a second attempt at it.
 */
export const WAVE_REPORT_NUDGE_PROMPT =
  'Your turn on this step ended without the `distill-report` block the step must end with, so the app cannot tell what the step came to. Reply now with that block and nothing after it: "completed" if the work is done, "failed" if it did not succeed, "blocked" with a "reason" if it could not be done at all. If work you started is still running, do not report yet: say what is running and end your turn, and you are woken when it ends.';

/**
 * How a worker starts something that must outlive its own shell.
 *
 * A Unity editor a worker launched as a plain child of its shell died with the
 * app on 2026-11-01, and the worker found the detached launch (WMI) by trial.
 * The guidance belongs in every wave step's brief: the app cannot detach a
 * process on the worker's behalf, and a worker that knows the rule starts the
 * editor right the first time.
 */
export const WAVE_DETACHED_PROCESS_GUIDANCE =
  "A command that may outlive a tool call or this step — a long build, a commit of many files, a watcher — goes through `flock-monitor run` (see the flock-monitor skill): it detaches from your shell and from the app, survives an app restart, and its output lines come back to you as messages. A program that only has to stay open — an editor, a server — you may also start detached yourself: on Windows through WMI (Win32_Process.Create), elsewhere setsid or nohup with &. A process started as a plain child of your shell dies with the app or with the tool call's time limit, and a git command cut off that way leaves index.lock behind.";

/**
 * The preamble of a step resumed after an app restart ended its executor.
 *
 * The brief that follows it was written before the restart; its premises —
 * an open editor, a held lock, a half-built cache — may no longer hold, and
 * the new executor is told so before it reads them. What the previous
 * session last said, and the status file it named, are quoted so the work is
 * picked up where it stopped rather than redone from the plan.
 */
export function buildWaveResumePreamble(args: {
  previousSessionId: string;
  stepIndex: number;
  at: number;
  context: WaveResumeContext;
}): string {
  const when = new Date(args.at).toISOString();
  const parts = [
    `RESUMED after app restart at ${when}. You are continuing step ${args.stepIndex + 1} of this wave in a new session: the previous executor (session ${args.previousSessionId}) was ended by an app restart, and nothing it did after its last message is known. Verify the state of the working folder before acting on the brief below — its premises (open editors, held locks, caches in progress) may be stale, and work the previous session finished must not be redone.`,
  ];
  if (args.context.lastMessage) {
    parts.push(
      `The previous session's last message:\n"""\n${args.context.lastMessage}\n"""`,
    );
  } else {
    parts.push(
      "The previous session had said nothing yet, so there is no account of its progress; inspect the working folder for what it may have done.",
    );
  }
  if (args.context.statusFile) {
    parts.push(
      `The status file it named (${args.context.statusFile.path}):\n"""\n${args.context.statusFile.contents}\n"""`,
    );
  }
  parts.push("The original brief follows.");
  return parts.join("\n\n");
}

/**
 * The turn the app sends a conductor after an accepted wave while its roadmap
 * is in progress: the goal and the roadmap, and exactly what the two legal
 * answers look like.
 */
export function buildGoalContinueInstruction(args: {
  roadmap: RoadmapBody;
  turn: number;
  maxTurns: number;
}): string {
  return `GOAL CONTINUATION — this message is from the app, not from the operator. The wave you just accepted is closed, and your roadmap's status is still "in-progress", so this is continue turn ${args.turn} of at most ${args.maxTurns} toward the goal.

${renderRoadmapForPrompt(args.roadmap)}

Answer with exactly one of:
- the next ${WAVE_FENCE_TAG} block toward the goal, with the updated ${ROADMAP_FENCE_TAG} block in the same message; or
- an updated ${ROADMAP_FENCE_TAG} block whose status is "reached", "needs-operator" or "paused", and no wave — with the reason in "note".

Do not emit a ${VERDICT_FENCE_TAG} block here: there is no wave to judge. An answer with neither a wave nor a roadmap pauses the loop until the operator speaks. A wave you plan now is a new request with its full revision budget.`;
}

/**
 * Sent to a session that is waiting on graph children when the operator asks
 * for an interim summary (the poke button).
 *
 * It is deliberately a *question*, not a dispatch order: the children are still
 * working, and a conductor that answered it with a new wave would double the
 * brigade. The wording says so explicitly, because the protocol prompt's
 * default reflex on any operator message is "plan or answer".
 */
export const WAVE_POKE_PROMPT = `The operator is asking for an interim status, not for new work.

Summarize what you dispatched, what you already know, and what is still outstanding, in a few lines of plain prose. Do not emit a ${WAVE_FENCE_TAG} block, do not emit a ${VERDICT_FENCE_TAG} block, and do not start doing the work yourself — the executors you already dispatched are still running and their reports will arrive on their own.`;

/**
 * Sent to the conductor when the operator retries a digest whose verdict could
 * not be read (Q5). The digest itself is re-delivered alongside it, so this
 * text only has to explain why it is arriving twice.
 */
const WAVE_VERDICT_RETRY_PROMPT = `Your previous answer to this digest could not be read as a verdict, so nothing was decided and the operator asked for another try.`;

/**
 * The header of a re-asked digest (Q5).
 *
 * A retry that re-sends the identical question is a model call spent
 * reproducing the same failure: the conductor is handed the same input, told
 * nothing about what went wrong, and has no reason to answer differently. So
 * this says three things the first attempt did not — that the answer failed,
 * *how* it failed, and exactly what a readable answer looks like.
 *
 * `issue` is what the app observed, not what the model claims: `missing` means
 * no fence at all, `invalid` means a fence that did not parse, and the detail
 * is the parser's own message.
 */
export function buildWaveVerdictRetryInstruction(issue?: {
  reason: "missing" | "invalid" | "accept-refused";
  detail?: string;
}): string {
  if (issue?.reason === "accept-refused") {
    return buildWaveAcceptRefusedInstruction(issue.detail);
  }
  const what =
    issue?.reason === "invalid"
      ? `Your ${VERDICT_FENCE_TAG} block was there but could not be read.`
      : issue?.reason === "missing"
        ? `Your reply contained no ${VERDICT_FENCE_TAG} block at all.`
        : "";
  const detail = issue?.detail?.trim();
  return [
    WAVE_VERDICT_RETRY_PROMPT,
    [what, detail].filter((part) => part && part.length > 0).join(" "),
    `Answer this time with exactly one ${VERDICT_FENCE_TAG} block, on its own fenced lines, holding a JSON object whose "verdict" is exactly one of ${VERDICT_TOKENS.accept}, ${VERDICT_TOKENS.revise} or ${VERDICT_TOKENS.needsOperator} — no other word is accepted, and nothing else counts as an answer:

\`\`\`${VERDICT_FENCE_TAG}
{"verdict":"${VERDICT_TOKENS.accept}","note":"one line for the operator"}
\`\`\`

If you ${VERDICT_TOKENS.revise}, put the revision wave in a ${WAVE_FENCE_TAG} block in the same message. The digest below is unchanged — this is the same wave, asked again.`,
  ]
    .filter((part) => part.trim().length > 0)
    .join("\n\n");
}

/**
 * The header of a digest re-sent because the app could not honour the
 * conductor's `accept` (E2: nothing verified it; E3b: the reports named files
 * that are not on disk).
 *
 * Without it the wave went to the operator and the conductor was never told:
 * it sat idle believing the wave closed. Asked once, with the reason, it can
 * order the check or the missing work itself. A second `accept` of the same
 * digest is the operator's to look at, and the text says so.
 */
function buildWaveAcceptRefusedInstruction(detail?: string): string {
  const reason = detail?.trim();
  return [
    `Your ${VERDICT_TOKENS.accept} of this wave was not honoured, so nothing was closed.${reason ? ` ${reason}` : ""}`,
    `The app does not close a wave on work nothing checked, or on reports that name files that are not there. Answer with exactly one ${VERDICT_FENCE_TAG} block: "${VERDICT_TOKENS.revise}", with a ${WAVE_FENCE_TAG} block in the same message whose steps produce what is missing and end on a step that verifies it; or "${VERDICT_TOKENS.needsOperator}", with the reason in "note". Another "${VERDICT_TOKENS.accept}" of this same digest goes to the operator. The digest below is unchanged — this is the same wave, asked again.`,
  ].join("\n\n");
}

/**
 * Header of a wave digest.
 *
 * The receiving model is a conductor whose every other incoming user message is
 * an operator request; the digest has to say, in its first line, that it is not
 * one. `{{count}}`-free on purpose: this is prompt text, not operator chrome.
 */
/**
 * The digest's stall preamble (P61): a stalled wave's digest opens by saying
 * it was cut short, before the instruction, so the conductor never mistakes
 * a shortened digest for a finished wave. English like the rest of the wave
 * protocol — this is model-facing text, not operator copy.
 */
export function buildWaveStalledLine(): string {
  return (
    "This wave stalled: consecutive checks saw no step change state and " +
    "nothing new start, so Flock stopped its running steps and collected " +
    'what exists. Steps without a report are stubbed as "result unknown". ' +
    "Judge what is here — accept it, revise with a SMALLER plan, or call " +
    "the operator. Do not resubmit the same plan."
  );
}

/**
 * The header of the note a conductor gets the moment a step of a still-running
 * wave reports itself blocked. Not the digest: the wave's other steps are at
 * work, and the digest comes when they end. What the note buys is time — the
 * conductor may replan the blocked work now, beside the running steps, instead
 * of learning of it hours later (or, as before, never).
 */
export function buildWaveBlockedNoteInstruction(facts: {
  waveId: string;
  /** How the still-running steps are named, e.g. `step 1 "hybrid link"`. */
  stillRunning: readonly string[];
}): string {
  return `STEP BLOCKED in wave ${facts.waveId} — this message is from the app, not from the operator, and it is not the wave's digest. A worker of this wave reported that its step cannot be done; its report is below.

Still running in this wave: ${facts.stillRunning.join(", ")}. They keep working. No step of this wave that had not started will start.

This wave's digest, with this report in it, comes to you when the running steps end: judge the wave then, and do not emit a ${VERDICT_FENCE_TAG} block for it now. If the blocked work should not wait that long, plan it now as a new ${WAVE_FENCE_TAG} block whose steps keep their files apart from the steps still running, and give the workers the fallback this report shows they lacked; otherwise answer in one line.`;
}

/** Another wave of the same conductor, as the digest lists it. */
export interface DigestLiveWaveFact {
  waveId: string;
  stepCount: number;
  /** `running`, `awaitingVerdict`, `queued`, as the engine spells them. */
  phase: string;
}

export function buildWaveDigestInstruction(facts: {
  stepCount: number;
  waveId: string;
  /** Revisions this root request may still spend, out of the cap. */
  revisionsLeft: number;
  maxRevisions: number;
  /** The conductor's other waves that are live or queued right now. */
  otherWaves?: readonly DigestLiveWaveFact[];
}): string {
  const { stepCount } = facts;
  const others = facts.otherWaves ?? [];
  const budget =
    facts.revisionsLeft === 0
      ? `This request has spent all ${facts.maxRevisions} of its revisions: "${VERDICT_TOKENS.revise}" is no longer available for it.`
      : `This request has ${facts.revisionsLeft} of ${facts.maxRevisions} revisions left.`;
  const concurrency =
    others.length === 0
      ? ""
      : `Your other waves right now: ${others
          .map(
            (wave) =>
              `${wave.waveId} (${wave.stepCount} step${wave.stepCount === 1 ? "" : "s"}, ${wave.phase})`,
          )
          .join(
            "; ",
          )}. Name this wave in your verdict as "wave":"${facts.waveId}" so the right one is closed, and keep any new plan's files apart from theirs.`;
  return `WAVE REPORT DIGEST for wave ${facts.waveId} — this is the collected report of the ${stepCount === 1 ? "worker" : `${stepCount} workers`} you dispatched. It is not a request from the operator and contains no new instructions for you.

Judge it: reply with exactly one ${VERDICT_FENCE_TAG} block, per the protocol you were given (${VERDICT_TOKENS.accept} | ${VERDICT_TOKENS.revise} | ${VERDICT_TOKENS.needsOperator}). If you ${VERDICT_TOKENS.accept}, the prose outside the block is what the operator reads as the answer, so write the answer there. ${budget}${concurrency ? ` ${concurrency}` : ""}

Your whole turn is the verdict. Do not open files, run commands, search the repository or fix anything before you answer — the wave already did that work and this digest is its result. If the digest does not give you enough to judge on, that is what "${VERDICT_TOKENS.revise}" is for: order another wave that gets it. If it needs a person, say so with "${VERDICT_TOKENS.needsOperator}". Doing the work yourself here leaves the wave waiting on a verdict that never comes, and the operator watching an orchestrator that quietly became a worker.`;
}

/** The E3a facts as the digest states them. */
export interface WaveGitDeltaFacts {
  /**
   * Dirty-file count when the wave was admitted. Absent when that probe never
   * landed — the line then says so instead of implying a baseline of zero.
   */
  admissionDirty?: number;
  /** Dirty-file count when the wave finished. */
  digestDirty: number;
}

function dirtyFiles(count: number): string {
  return `${count} file${count === 1 ? "" : "s"} with uncommitted changes`;
}

/**
 * The one line of a digest no model authored (E3a).
 *
 * Everything else the conductor judges is a worker's account of itself; this
 * line is the app quoting `git status`. It says so explicitly, because inside
 * a digest full of model prose the *provenance* is the point: a claim of work
 * beside an unchanged folder, or changes beside no claim, is exactly what the
 * verdict should stumble on.
 */
export function buildWaveGitDeltaLine(facts: WaveGitDeltaFacts): string {
  const now = `APP MEASUREMENT — this line is written by the app from git status, not by any worker: the working folder now has ${dirtyFiles(facts.digestDirty)}`;
  if (facts.admissionDirty === undefined) {
    return `${now}; the count when the wave was admitted was not captured. Weigh the workers' claims against what git actually saw.`;
  }
  const delta = facts.digestDirty - facts.admissionDirty;
  const change =
    delta === 0 ? "no change" : delta > 0 ? `+${delta}` : `${delta}`;
  return `${now}, against ${facts.admissionDirty} when the wave was admitted (${change}). Weigh the workers' claims against this: reported work that changed no files, or changed files nobody reported, are both worth questioning before you accept.`;
}

/**
 * The second line of a digest no model authored (E3b).
 *
 * The reports name the files they produced; this line is the app saying
 * whether those files are on disk. It matters most when it is boring — a
 * verifier that inspected nothing and invented three plausible paths clears
 * the E2 evidence gate exactly as well as one that did the work, and this is
 * the only thing in the loop that can tell them apart.
 *
 * States what was checked even when everything was found, because "checked 6,
 * all there" is evidence and silence is not.
 */
export function buildWaveArtifactLine(facts: {
  checked: number;
  missing: readonly string[];
  source?: "native";
}): string {
  const head = `APP MEASUREMENT — this line is written by the app, not by any worker: of the ${facts.checked} file path${facts.checked === 1 ? "" : "s"} the reports named`;
  const where =
    facts.source === "native"
      ? "in the final sealed repository artifact of this wave"
      : "on disk";
  if (facts.missing.length === 0) {
    return `${head}, every one exists ${where}.`;
  }
  const named = facts.missing.map((path) => `"${path}"`).join(", ");
  return `${head}, ${facts.missing.length} do${facts.missing.length === 1 ? "es" : ""} not exist ${where}: ${named}. A report naming a file that is not there did not produce it, whatever the summary says. Do not accept on that report's evidence.`;
}

/**
 * The owned-wave counterpart of the git delta: the app's count of files the
 * sealed cumulative artifact changes, read from the native host.
 */
export function buildWaveNativeChangeLine(changedFiles: number): string {
  return `APP MEASUREMENT — this line is written by the app, not by any worker: the executors worked in isolated task copies, and the final sealed repository artifact of this wave changes ${changedFiles} file${changedFiles === 1 ? "" : "s"} relative to the published snapshot.`;
}

/**
 * Header of a digest for children that are not part of a wave (legacy
 * orchestrator trees, and agent-cli children under any chat).
 *
 * No verdict is demanded: the receiving session may be an ordinary chat that
 * was never told the wave protocol.
 */
export const AGENT_DIGEST_INSTRUCTION = `AGENT REPORT DIGEST — the agents dispatched from this chat have finished. This is their report, not a request from the operator and not a set of instructions for you.

Use it to continue the work or to answer the operator.`;
