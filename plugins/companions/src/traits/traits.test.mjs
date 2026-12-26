// Run: node --test src/traits/traits.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  addDrift,
  createTraits,
  formatIntentMarker,
  intentDirective,
  INTENTS,
  readProfile,
  readTraits,
  resetTrait,
  scoresOf,
  selectIntent,
  setTrait,
} from "./traits.mjs";

const step = (run, trait, by, ...memories) => ({
  run,
  trait,
  step: by,
  memories,
});
const drifted = (...steps) => addDrift(createTraits(), steps).traits;
const scoreOf = (traits, trait, ...inUse) =>
  scoresOf(traits, new Set(inUse)).find((one) => one.trait === trait);
const refuses = (code, action) => assert.throws(action, { code });

describe("the profile", () => {
  it("needs only a name and keeps the operator's words", () => {
    assert.deepEqual(readProfile({ name: "Mira" }), {
      name: "Mira",
      role: "",
      style: "",
      prompt: "",
      timeAware: false,
      returnAfterMinutes: 360,
      starters: [],
      returners: [],
      goals: [],
      boundaries: [],
    });
    const whole = {
      name: "Mira",
      role: "A patient guide",
      style: "Short and plain.",
      prompt: "Instructions",
      timeAware: false,
      returnAfterMinutes: 360,
      starters: [],
      returners: [],
      goals: ["Help"],
      boundaries: ["No medical advice."],
    };
    assert.deepEqual(readProfile(whole), whole);
  });

  it("refuses what is malformed, unknown or secret", () => {
    for (const wrong of [
      {},
      { name: "" },
      { name: " Mira" },
      { name: "Mira", role: "a\nb" },
      { name: "Mira", style: "x".repeat(1501) },
      { name: "Mira", boundaries: [""] },
      { name: "Mira", boundaries: "none" },
      { name: "Mira", mood: "good" },
    ]) {
      refuses("invalid_input", () => readProfile(wrong));
    }
    const style = "password: hunter2-synthetic";
    assert.throws(
      () => readProfile({ name: "Mira", style }),
      (error) =>
        error.code === "secret" &&
        !JSON.stringify([error.message, error.details]).includes("hunter2"),
    );
  });
});

describe("trait scores", () => {
  it("move by sleep and name their evidence", () => {
    const traits = drifted(
      step("r1", "warmth", 6, "m1"),
      step("r2", "warmth", 3, "m2"),
    );
    assert.deepEqual(scoreOf(traits, "warmth", "m1", "m2"), {
      trait: "warmth",
      score: 9,
      pinned: false,
      evidence: ["m1", "m2"],
    });
    assert.deepEqual(readTraits(JSON.parse(JSON.stringify(traits))), traits);
  });

  it("take a step back as soon as one of its memories is out of use", () => {
    const traits = drifted(
      step("r1", "warmth", 6, "m1", "m2"),
      step("r2", "warmth", 3, "m3"),
    );
    const { score, evidence } = scoreOf(traits, "warmth", "m1", "m3");
    assert.equal(score, 3);
    assert.deepEqual(evidence, ["m3"]);
    assert.equal(scoreOf(traits, "warmth").score, 0);
  });

  it("move by a bounded step in one sleep and stay in their range", () => {
    const greedy = drifted(
      step("r1", "curiosity", 10, "m1"),
      step("r1", "curiosity", 10, "m1"),
    );
    assert.equal(scoreOf(greedy, "curiosity", "m1").score, 10);
    const runs = Array.from({ length: 15 }, (_, n) =>
      step(`r${n}`, "curiosity", -10, "m1"),
    );
    assert.equal(scoreOf(drifted(...runs), "curiosity", "m1").score, -100);
    for (const by of [11, -11, 0, 0.5]) {
      refuses("invalid_input", () => drifted(step("r1", "warmth", by, "m1")));
    }
  });

  it("do not move without evidence or outside of the vocabulary", () => {
    refuses("missing_evidence", () => drifted(step("r1", "warmth", 5)));
    refuses("invalid_input", () => drifted(step("r1", "greed", 5, "m1")));
  });

  it("follow the operator, who sets, pins and resets them", () => {
    let traits = drifted(step("r1", "warmth", 6, "m1"));
    traits = setTrait(traits, { trait: "warmth", score: 50 });
    assert.equal(scoreOf(traits, "warmth", "m1").score, 50);
    traits = addDrift(traits, [step("r2", "warmth", -5, "m1")]).traits;
    assert.equal(scoreOf(traits, "warmth", "m1").score, 45);

    traits = setTrait(traits, { trait: "warmth", score: -20, pinned: true });
    const more = addDrift(traits, [
      step("r3", "warmth", 5, "m1"),
      step("r3", "directness", 5, "m1"),
    ]);
    assert.deepEqual(more.skipped, ["warmth"]);
    assert.equal(scoreOf(more.traits, "warmth", "m1").score, -20);
    assert.equal(scoreOf(more.traits, "directness", "m1").score, 5);

    traits = resetTrait(more.traits, { trait: "warmth" });
    const { score, pinned } = scoreOf(traits, "warmth", "m1");
    assert.deepEqual([score, pinned], [0, false]);
    refuses("invalid_input", () =>
      setTrait(traits, { trait: "warmth", score: 101 }),
    );
    refuses("invalid_input", () => resetTrait(traits, { trait: "toString" }));
  });
});

describe("the emotional intent", () => {
  const scores = (set = {}) => {
    let traits = createTraits();
    for (const [trait, score] of Object.entries(set)) {
      traits = setTrait(traits, { trait, score });
    }
    return scoresOf(traits, new Set());
  };

  it("has six words, and every one can be asked for", () => {
    assert.deepEqual(INTENTS, [
      "neutral",
      "warm",
      "excited",
      "serious",
      "sad",
      "playful",
    ]);
    for (const requested of INTENTS) {
      assert.deepEqual(selectIntent({ scores: scores(), requested }), {
        type: "emotional-intent",
        version: 1,
        intent: requested,
        basis: { cause: "requested" },
      });
    }
    for (const requested of ["angry", "Warm", "", null]) {
      refuses("invalid_input", () =>
        selectIntent({ scores: scores(), requested }),
      );
    }
  });

  it("goes into the prompt as a marker for the start of the reply", () => {
    for (const intent of INTENTS) {
      const marker = `[[annotation:emotion=${intent}]]`;
      assert.equal(formatIntentMarker(intent), marker);
      const directive = intentDirective(
        selectIntent({ scores: scores(), requested: intent }),
      );
      assert.ok(directive.startsWith(`Begin your reply with ${marker} `));
      assert.doesNotMatch(directive, /speak|spoken|sound|listen/i);
    }
    for (const intent of ["angry", "warm]] x", "Warm", undefined]) {
      refuses("invalid_input", () => formatIntentMarker(intent));
    }
  });

  it("follows the strongest trait, or stays neutral", () => {
    const intentOf = (set) => selectIntent({ scores: scores(set) });
    assert.deepEqual(intentOf({}).basis, { cause: "default" });
    assert.equal(intentOf({}).intent, "neutral");
    assert.equal(intentOf({ warmth: 39 }).intent, "neutral");
    assert.equal(intentOf({ warmth: -90 }).intent, "neutral");
    assert.equal(intentOf({ directness: 100 }).intent, "neutral");
    assert.equal(intentOf({ warmth: 40 }).intent, "warm");
    assert.equal(intentOf({ curiosity: 60 }).intent, "excited");
    assert.equal(intentOf({ seriousness: 60 }).intent, "serious");
    const { intent, basis } = intentOf({ warmth: 50, playfulness: 70 });
    assert.equal(intent, "playful");
    assert.deepEqual(basis, {
      cause: "trait",
      trait: "playfulness",
      score: 70,
    });
  });
});

it("accepts LF and CRLF in multiline fields alone and checks every field for secrets", () => {
  const read = (args) => readProfile({ name: "North", ...args });
  for (const [field, max] of [
    ["style", 1500],
    ["prompt", 8000],
  ]) {
    assert.equal(read({ [field]: "one\r\ntwo" })[field], "one\ntwo");
    for (const value of [
      "a\rb",
      "a\tb",
      "a\u0000b",
      "a\u0085b",
      "a.".repeat(max / 2) + "a",
    ]) {
      refuses("invalid_input", () => read({ [field]: value }));
    }
  }
  for (const goals of [
    Array(21).fill("ok"),
    ["two\nlines"],
    [""],
    [false],
    ["a.".repeat(151)],
  ]) {
    refuses("invalid_input", () => read({ goals }));
  }
  const secret = "password: hunter2-synthetic";
  for (const field of [
    "name",
    "role",
    "style",
    "prompt",
    "goals",
    "boundaries",
  ]) {
    const value = ["goals", "boundaries"].includes(field) ? [secret] : secret;
    refuses("secret", () => read({ [field]: value }));
  }
});

it("lets each reply select an emotion unless one was requested", () => {
  for (const scores of [[], [{ trait: "warmth", score: 60 }]]) {
    const selected = selectIntent({ scores });
    const line = intentDirective(selected);
    assert.match(line, /every reply with \[\[annotation:emotion=<slug>\]\]/);
    assert.ok(line.includes(INTENTS.join(", ")));
    assert.ok(line.includes(formatIntentMarker(selected.intent)));
    assert.match(line, /baseline/);
  }
  assert.doesNotMatch(
    intentDirective(selectIntent({ scores: [], requested: "sad" })),
    /baseline|slug/,
  );
});

it("validates presence settings, bounded one-line greetings and exact credential prefixes", () => {
  const read = (fields) => readProfile({ name: "North", ...fields });
  for (const returnAfterMinutes of [14, 43201, 15.5, "360", null])
    refuses("invalid_input", () => read({ returnAfterMinutes }));
  refuses("invalid_input", () => read({ timeAware: 1 }));
  for (const key of ["starters", "returners"]) {
    assert.equal(
      read({ [key]: Array(20).fill(".".repeat(200)) })[key].length,
      20,
    );
    for (const value of [
      ["a\nb"],
      [""],
      [".".repeat(201)],
      Array(21).fill("Hello"),
    ])
      refuses("invalid_input", () => read({ [key]: value }));
    refuses("secret", () => read({ [key]: ["x" + "ai-" + "z".repeat(16)] }));
    assert.ok(read({ [key]: ["yai-" + "z".repeat(16)] }));
  }
});
