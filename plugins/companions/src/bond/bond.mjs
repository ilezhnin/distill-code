// The ledger supplies activity. Only sleep summaries still in use support a
// change in score. Neither today's score nor its derived level is persisted.
import {
  invalid,
  readFlag,
  readId,
  readList,
  readObject,
  readWhole,
} from "../refusal.mjs";
import { readText } from "../traits/traits.mjs";

const defaults = {
  stages: [
    {
      min: 0,
      name: "New",
      guidance: "Get to know the operator without assuming familiarity.",
    },
    {
      min: 30,
      name: "Familiar",
      guidance: "Draw on shared interests when relevant.",
    },
    {
      min: 70,
      name: "Close",
      guidance: "Speak with ease and respect established boundaries.",
    },
  ].map((stage) => ({
    ...stage,
    rubric:
      "Reward mutual understanding and respect for boundaries. Use zero for routine exchanges. Never reward time spent or pressure to return.",
  })),
  milestones: [
    { xp: 0, level: 1, label: "Beginning" },
    { xp: 50, level: 2, label: "Regular" },
    { xp: 200, level: 3, label: "Established" },
  ],
  dailyXp: 10,
  graceDays: 7,
  decayPerDay: 1,
};

function title(value, key) {
  if (value === "") throw invalid(key);
  return readText(value, key, 40);
}

function readStages(values) {
  const names = new Set();
  let previous = -1;
  const stages = readList(values, "stages", (one) => {
    const {
      min,
      name,
      guidance = "",
      rubric = "",
    } = readObject(one, "stage", ["min", "name", "guidance", "rubric"]);
    previous = readWhole(min, "min", previous + 1, 100);
    const key = title(name, "name").toLowerCase();
    if (names.has(key)) throw invalid("name");
    names.add(key);
    return Object.freeze({
      min,
      name,
      guidance: readText(guidance, "guidance", 512, true),
      rubric: readText(rubric, "rubric", 1500, true),
    });
  });
  if (stages[0]?.min !== 0) throw invalid("stages");
  return stages;
}

function readMilestones(values) {
  let lastXp = -1;
  let lastLevel = -1;
  return readList(values, "milestones", (one) => {
    const { xp, level, label } = readObject(one, "milestone", [
      "xp",
      "level",
      "label",
    ]);
    lastXp = readWhole(xp, "xp", lastXp + 1);
    lastLevel = readWhole(level, "level", lastLevel + 1);
    return Object.freeze({ xp, level, label: title(label, "label") });
  });
}

function readEvaluation(value) {
  const { run, batch, at, delta, memories } = readObject(value, "evaluation", [
    "run",
    "batch",
    "at",
    "delta",
    "memories",
  ]);
  const evidence = readList(memories, "memories", (id) => readId(id, "memory"));
  if (!evidence.length) throw invalid("memories");
  return Object.freeze({
    run: readId(run, "run"),
    batch: readWhole(batch, "batch", 1),
    at: readWhole(at, "at", 0),
    delta: readWhole(delta, "delta", -25, 25),
    memories: evidence,
  });
}

export function readBond(value) {
  if (value === null) return null;
  const {
    enabled,
    autoProgress = true,
    decayEnabled = true,
    since,
    scoreSince = since,
    xpSince = since,
    baseScore,
    baseXp,
    evaluations,
    stages,
    milestones,
    dailyXp,
    graceDays,
    decayPerDay,
  } = readObject(value, "bond", [
    "enabled",
    "autoProgress",
    "decayEnabled",
    "since",
    "scoreSince",
    "xpSince",
    "baseScore",
    "baseXp",
    "evaluations",
    ...Object.keys(defaults),
  ]);
  return Object.freeze({
    enabled: readFlag(enabled, "enabled"),
    autoProgress: readFlag(autoProgress, "autoProgress"),
    decayEnabled: readFlag(decayEnabled, "decayEnabled"),
    since: readWhole(since, "since", 0),
    scoreSince: readWhole(scoreSince, "scoreSince", since),
    xpSince: readWhole(xpSince, "xpSince", since),
    baseScore: readWhole(baseScore, "baseScore", 0, 100),
    baseXp: readWhole(baseXp, "baseXp", 0),
    stages: readStages(stages),
    milestones: readMilestones(milestones),
    dailyXp: readWhole(dailyXp, "dailyXp", 0, 1000),
    graceDays: readWhole(graceDays, "graceDays", 0, 365),
    decayPerDay: readWhole(decayPerDay, "decayPerDay", 0, 25),
    evaluations: readList(evaluations, "evaluations", readEvaluation),
  });
}

export function setBond(current, changes, now) {
  const {
    stage,
    score,
    xp,
    level,
    rules = {},
    ...flags
  } = readObject(changes, "changes", [
    "stage",
    "score",
    "xp",
    "level",
    "rules",
    "enabled",
    "autoProgress",
    "decayEnabled",
  ]);
  if (!Object.keys(changes).length) throw invalid("changes");
  if (stage !== undefined && score !== undefined) throw invalid("score");
  if (level !== undefined && xp !== undefined) throw invalid("xp");
  const initial = current ?? {
    ...defaults,
    enabled: true,
    since: now,
    baseScore: 0,
    baseXp: 0,
    evaluations: [],
  };
  const next = {
    ...readBond({
      ...initial,
      ...readObject(rules, "rules", Object.keys(defaults)),
      ...flags,
    }),
  };
  // Independent anchors keep a level jump from erasing the evidence for a
  // score, and a score jump from changing XP or the calendar streak.
  if (stage !== undefined || score !== undefined) {
    const name =
      stage === undefined ? null : title(stage, "stage").toLowerCase();
    const picked = next.stages.find((one) => one.name.toLowerCase() === name);
    if (name && !picked) throw invalid("stage");
    next.baseScore = picked ? picked.min : score;
    next.scoreSince = now;
    next.evaluations = [];
  }
  if (level !== undefined || xp !== undefined) {
    const picked = next.milestones.find((one) => one.level === level);
    if (level !== undefined && !picked) throw invalid("level");
    next.baseXp = picked ? picked.xp : xp;
    next.xpSince = now;
  }
  return readBond(next);
}

// Map local dates to consecutive day numbers even across 23/25-hour days.
export function localDay(at) {
  const d = new Date(at);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
}

export function realExchange({ outcome, messages }) {
  return (
    outcome === "completed" &&
    ["operator", "companion"].every((role) =>
      messages.some(({ author, text }) => author === role && text?.trim()),
    )
  );
}

export function bondStatus(bond, exchanges, used, now) {
  if (!bond) return null;
  const days = new Set();
  const earned = new Set();
  let last = bond.scoreSince;
  for (const exchange of exchanges) {
    const at = exchange.startedAt;
    if (at < bond.since || at > now || !realExchange(exchange)) continue;
    const day = localDay(at);
    days.add(day);
    if (at >= bond.xpSince) earned.add(day);
    last = Math.max(last, at);
  }
  const today = localDay(now);
  let streak = 0;
  let cursor = days.has(today) ? today : today - 1;
  while (days.has(cursor--)) streak++;
  const earnedXp = earned.size * bond.dailyXp;
  const xp = Math.min(Number.MAX_SAFE_INTEGER, bond.baseXp + earnedXp);
  const milestone = bond.milestones.findLast((one) => one.xp <= xp) ?? null;
  const idleDays = Math.max(0, today - localDay(last));
  const decay = bond.decayEnabled
    ? Math.max(0, idleDays - bond.graceDays) * bond.decayPerDay
    : 0;
  const { evaluations, ...settings } = bond;
  let score = bond.baseScore;
  for (const { at, delta, memories } of evaluations) {
    if (
      at >= bond.scoreSince &&
      at <= now &&
      memories.every((id) => used.has(id))
    )
      score += delta;
  }
  score = Math.min(100, Math.max(0, score - decay));
  const stage = bond.stages.findLast((one) => one.min <= score);
  return {
    ...settings,
    activeDays: days.size,
    streak,
    earnedXp,
    xp,
    milestone,
    level: milestone?.level ?? 0,
    idleDays,
    decay,
    score,
    stage,
  };
}
