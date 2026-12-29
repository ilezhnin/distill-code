// Every combination of what a speaker can have for an emotion.
//
// Run: node --test emotion.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EMOTIONS, resolveClip } from "./emotion.mjs";

const isIntact = ({ intact }) => intact;
const clip = (emotion, intact = true, id = emotion) => ({
  id,
  emotion,
  intact,
});
/** The clips for one emotion in one state. */
const slot = (emotion, state) =>
  state === "absent" ? [] : [clip(emotion, state === "valid")];
const resolve = (clips, emotion) =>
  resolveClip({ speaker: { clips }, emotion, isIntact });

const STATES = ["valid", "absent", "corrupt"];
const OTHERS = EMOTIONS.filter((emotion) => emotion !== "neutral");

it("ranks an exact match independently of the library readiness gate", () => {
  const warm = clip("warm", true);
  const result = resolve([warm, clip("neutral", false)], "warm");
  assert.equal(result.clip, warm);
  assert.equal(result.error, null);
});

it("knows six emotions", () => {
  assert.deepEqual(EMOTIONS, [
    "neutral",
    "warm",
    "excited",
    "serious",
    "sad",
    "playful",
  ]);
});

for (const emotion of OTHERS)
  describe(`a request for ${emotion}`, () => {
    // Clips that must never be used, whatever else is missing.
    const foreign = OTHERS.filter((other) => other !== emotion).map((other) =>
      clip(other),
    );
    for (const own of STATES)
      for (const neutral of STATES)
        it(`with its clip ${own} and neutral ${neutral}`, () => {
          const result = resolve(
            [...foreign, ...slot("neutral", neutral), ...slot(emotion, own)],
            emotion,
          );
          const used =
            own === "valid" ? emotion : neutral === "valid" ? "neutral" : null;
          const skipped = [own, own === "valid" ? "" : neutral].filter(
            (state) => state === "corrupt",
          );
          assert.deepEqual(result, {
            requested: emotion,
            used,
            clip: used && clip(used),
            error: used ? null : `${neutral}-neutral`,
            cause: own === "valid" ? null : `${own}-emotion`,
            unknownLabel: false,
            corruptSkipped: skipped.length,
          });
        });
  });

describe("a request for neutral", () => {
  const foreign = OTHERS.map((other) => clip(other));
  for (const state of STATES)
    it(`with its clip ${state}`, () => {
      const isValid = state === "valid";
      assert.deepEqual(
        resolve([...foreign, ...slot("neutral", state)], "neutral"),
        {
          requested: "neutral",
          used: isValid ? "neutral" : null,
          clip: isValid ? clip("neutral") : null,
          error: isValid ? null : `${state}-neutral`,
          cause: null,
          unknownLabel: false,
          // One damaged clip is one, although it answers two questions.
          corruptSkipped: state === "corrupt" ? 1 : 0,
        },
      );
    });
});

describe("the choice", () => {
  it("takes the oldest intact clip and counts the damaged ones", () => {
    const clips = [
      clip("sad", false, "first"),
      clip("neutral", true, "neutral"),
      clip("sad", true, "second"),
      clip("sad", true, "third"),
    ];
    const { clip: used, corruptSkipped } = resolve(clips, "sad");
    assert.equal(used.id, "second");
    assert.equal(corruptSkipped, 1);
  });

  it("takes an unknown label for neutral and says so", () => {
    for (const label of ["angry", "", "Sad", "toString", undefined]) {
      const result = resolve([clip("sad"), clip("neutral")], label);
      assert.equal(result.used, "neutral", label);
      assert.equal(result.requested, label);
      assert.equal(result.unknownLabel, true);
      assert.equal(result.cause, null);
    }
    const silent = resolve([clip("sad")], "angry");
    assert.equal(silent.clip, null);
    assert.equal(silent.error, "absent-neutral");
  });

  it("is silent for a speaker without clips", () => {
    assert.equal(resolve([], "warm").error, "absent-neutral");
  });
});
