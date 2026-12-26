// The character of one companion: its profile, its trait scores, and the
// emotional intent that a reply is meant to carry.
//
// - The operator writes the profile and can set, pin or reset a trait.
// - Sleep moves a trait by a small step, and names the memories that say why. A
//   step counts only while every one of them is in use, so forgetting a memory
//   takes its step back. That is worked out each time and never saved.
// - The intent is one word of a fixed vocabulary. It is asked for by name, or
//   follows from the strongest trait. It is never guessed from a text. A reply
//   carries it as a leading marker, which the prompt asks for.
//
// Everything here is frozen plain data, and every change returns new data.

import { findSecret } from "../memory/secrets.mjs";
import {
  invalid,
  Refusal,
  readFlag,
  readId,
  readList,
  readObject,
  readOneOf,
  readVersion,
  readWhole,
} from "../refusal.mjs";

const VERSION = 1;

export const TRAITS = Object.freeze([
  "warmth",
  "playfulness",
  "curiosity",
  "directness",
  "seriousness",
]);
/** A score goes from -MAX_SCORE to MAX_SCORE. 0 is no leaning. */
export const MAX_SCORE = 100;
/** The most that one sleep can move a trait, whatever its steps add up to. */
export const MAX_STEP = 10;

export const INTENTS = Object.freeze([
  "neutral",
  "warm",
  "excited",
  "serious",
  "sad",
  "playful",
]);
/** No trait leads to "sad": it has to be asked for. */
const LEANINGS = {
  warmth: "warm",
  playfulness: "playful",
  curiosity: "excited",
  seriousness: "serious",
};
const LEANS_FROM = 40;

export function readText(value, name, max, multiline = false) {
  if (multiline && typeof value === "string")
    value = value.replaceAll("\r\n", "\n");
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!multiline && value !== value.trim()) ||
    !value.isWellFormed() ||
    /\p{Cc}/u.test(multiline ? value.replaceAll("\n", "") : value) ||
    (!multiline && /[\u2028\u2029]/u.test(value))
  ) {
    throw invalid(name);
  }
  const secret = findSecret(value);
  if (secret) {
    throw new Refusal("secret", "The text carries a secret.", {
      field: name,
      secret,
    });
  }
  return value;
}

/**
 * Who the companion is, in the operator's words. Only the name is needed.
 */
export function readProfile(value) {
  const {
    name,
    avatar = null,
    role = "",
    style = "",
    prompt = "",
    goals = [],
    boundaries = [],
    timeAware = false,
    returnAfterMinutes = 360,
    starters = [],
    returners = [],
  } = readObject(value, "profile", [
    "name",
    "avatar",
    "role",
    "style",
    "prompt",
    "goals",
    "boundaries",
    "timeAware",
    "returnAfterMinutes",
    "starters",
    "returners",
  ]);
  if (name === "") throw invalid("name");
  if (
    avatar !== null &&
    (typeof avatar !== "string" ||
      !/^user-avatar:[a-z0-9][a-z0-9_-]{0,63}$/.test(avatar))
  )
    throw invalid("avatar");
  return Object.freeze({
    name: readText(name, "name", 80),
    ...(avatar !== null && { avatar }),
    role: readText(role, "role", 200),
    style: readText(style, "style", 1500, true),
    prompt: readText(prompt, "prompt", 8000, true),
    goals: lines(goals, "goals"),
    boundaries: lines(boundaries, "boundaries"),
    timeAware: readFlag(timeAware, "timeAware"),
    returnAfterMinutes: readWhole(
      returnAfterMinutes,
      "returnAfterMinutes",
      15,
      43200,
    ),
    starters: lines(starters, "starters", 200),
    returners: lines(returners, "returners", 200),
  });
}

function lines(values, field, max = 300) {
  return readList(
    values,
    field,
    (one) => {
      if (one === "") throw invalid(field);
      return readText(one, field, max);
    },
    20,
  );
}

const readScore = (value) => readWhole(value, "score", -MAX_SCORE, MAX_SCORE);

/** One step of sleep, still without its evidence. */
export function readStep(value) {
  const { trait, step } = readObject(value, "drift", ["trait", "step"]);
  readOneOf(trait, "trait", TRAITS);
  if (readWhole(step, "step", -MAX_STEP, MAX_STEP) === 0) throw invalid("step");
  return Object.freeze({ trait, step });
}

function readDrift(value) {
  const { run, memories, ...step } = readObject(value, "drift", [
    "run",
    "trait",
    "step",
    "memories",
  ]);
  const evidence = readList(memories, "memories", (id) =>
    readId(id, "memories"),
  );
  if (evidence.length === 0) {
    throw new Refusal(
      "missing_evidence",
      "A trait moves only with a memory that says why.",
    );
  }
  return Object.freeze({
    run: readId(run, "run"),
    ...readStep(step),
    memories: evidence,
  });
}

/**
 * `set` holds what the operator decided, by trait, and `drift` the steps of
 * sleep, oldest first.
 */
export function readTraits(saved) {
  const { version, set, drift } = readObject(saved, "traits", [
    "version",
    "set",
    "drift",
  ]);
  const decided = Object.entries(readObject(set, "set", TRAITS)).map(
    ([trait, value]) => {
      const { score, pinned } = readObject(value, trait, ["score", "pinned"]);
      return [
        trait,
        Object.freeze({
          score: readScore(score),
          pinned: readFlag(pinned, "pinned"),
        }),
      ];
    },
  );
  return Object.freeze({
    version: readVersion(version, VERSION),
    set: Object.freeze(Object.fromEntries(decided)),
    drift: readList(drift, "drift", readDrift),
  });
}

export const createTraits = () =>
  readTraits({ version: VERSION, set: {}, drift: [] });

/**
 * The operator's own score. It replaces whatever sleep made of the trait, and a
 * pinned one does not move any more.
 */
export function setTrait(traits, { trait, score, pinned = false }) {
  const cleared = resetTrait(traits, { trait });
  return readTraits({
    ...cleared,
    set: { ...cleared.set, [trait]: { score, pinned } },
  });
}

/** Back to 0, free to move, without the steps so far. */
export function resetTrait(traits, { trait }) {
  readOneOf(trait, "trait", TRAITS);
  const { [trait]: _, ...set } = traits.set;
  return readTraits({
    ...traits,
    set,
    drift: traits.drift.filter((one) => one.trait !== trait),
  });
}

/**
 * Adds the steps of one sleep. A pinned trait takes none, and `skipped` names it.
 * @param {readonly { run: string, trait: string, step: number, memories: readonly string[] }[]} steps
 */
export function addDrift(traits, steps) {
  const isPinned = ({ trait }) => traits.set[trait]?.pinned === true;
  return {
    traits: readTraits({
      ...traits,
      drift: [...traits.drift, ...steps.filter((one) => !isPinned(one))],
    }),
    skipped: [...new Set(steps.filter(isPinned).map(({ trait }) => trait))],
  };
}

const clamp = (value, most) => Math.min(most, Math.max(-most, value));

/**
 * Every trait as it is now, with the memories it rests on.
 * @param {ReadonlySet<string>} inUse The ids of the memories in use.
 */
export function scoresOf(traits, inUse) {
  return TRAITS.map((trait) => {
    const { score: start = 0, pinned = false } = traits.set[trait] ?? {};
    const holds = traits.drift.filter(
      (one) => one.trait === trait && one.memories.every((id) => inUse.has(id)),
    );
    let score = start;
    for (const steps of Map.groupBy(holds, ({ run }) => run).values()) {
      const sum = steps.reduce((total, { step }) => total + step, 0);
      score = clamp(score + clamp(sum, MAX_STEP), MAX_SCORE);
    }
    const evidence = [...new Set(holds.flatMap(({ memories }) => memories))];
    return { trait, score, pinned, evidence };
  });
}

/**
 * The emotional intent of the next reply, as data for whoever shows it.
 * @param {{ scores: ReturnType<typeof scoresOf>, requested?: string }} from
 */
export function selectIntent({ scores, requested }) {
  const emit = (intent, basis) => ({
    type: "emotional-intent",
    version: 1,
    intent,
    basis,
  });
  if (requested !== undefined) {
    return emit(readOneOf(requested, "intent", INTENTS), {
      cause: "requested",
    });
  }
  let strongest = null;
  for (const { trait, score } of scores) {
    if (!Object.hasOwn(LEANINGS, trait) || score < LEANS_FROM) continue;
    if (score > (strongest?.score ?? 0)) strongest = { trait, score };
  }
  return strongest
    ? emit(LEANINGS[strongest.trait], { cause: "trait", ...strongest })
    : emit("neutral", { cause: "default" });
}

/** The marker that tells the app the intent of a message, by its word. */
export const formatIntentMarker = (intent) =>
  `[[annotation:emotion=${readOneOf(intent, "intent", INTENTS)}]]`;

/**
 * The line of a prompt that makes a model put the marker into its reply. It
 * goes first, so the app knows the intent before any of the text.
 */
export function intentDirective({ intent, basis }) {
  if (basis?.cause !== "requested") {
    return `Begin every reply with [[annotation:emotion=<slug>]]. Choose the best-fitting emotion for this reply from ${INTENTS.join(", ")}. Use ${formatIntentMarker(intent)} as the natural baseline when no stronger emotion fits. Write the reply immediately after the marker without mentioning it.`;
  }
  return `Begin your reply with ${formatIntentMarker(intent)} and write the text right after it. The app removes this marker, so do not mention it. Let the wording carry the same emotion.`;
}
