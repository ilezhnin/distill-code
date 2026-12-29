// Run: node --test src/council/sharing.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { changeMembers } from "./control.mjs";
import {
  ask,
  at,
  entriesIn,
  MIRA,
  member,
  NOW,
  OTTO,
  publish,
  hold,
  round,
  share,
  speak,
  start,
  VERA,
} from "../../build/test-council.mjs";
import { revokeShare } from "./sharing.mjs";
import { change } from "./state.mjs";

const SOIL = "The soil is sour, LIMEWORD.";
const textFor = (council, companion, fields) =>
  ask(council, "probe", { companion, ...fields }).request.text;

describe("a share", () => {
  it("reaches the members it names and its owner, and nobody else", () => {
    const council = share(start(), "g1", "mira", SOIL, { to: ["otto"] });
    assert.match(textFor(council, "mira"), /LIMEWORD/);
    assert.match(textFor(council, "otto"), /LIMEWORD/);
    assert.doesNotMatch(textFor(council, "vera"), /LIMEWORD/);
  });

  it("does not reach another council", () => {
    const first = share(start(), "g1", "mira", SOIL);
    const second = start({ id: "council-2" });
    assert.match(textFor(first, "otto"), /LIMEWORD/);
    assert.doesNotMatch(textFor(second, "otto"), /LIMEWORD/);
    // Not even when its record is carried over.
    assert.throws(() => change(second, { grants: first.grants }), {
      code: "invalid_input",
    });
  });

  it("hides what was made of it from who may not have it", () => {
    let council = share(start(), "g1", "mira", SOIL, { to: ["otto"] });
    council = speak(council, "t1", "mira", "Sour, so LIMEWORD it is.");
    council = speak(council, "t2", "otto");
    // Vera was not given the memory, so her entry is for everybody.
    council = speak(council, "t3", "vera");
    assert.equal(council.round, 2);
    assert.deepEqual(entriesIn(ask(council, "x", { companion: "vera" })), [
      "topic-1",
      "t3",
    ]);
    assert.deepEqual(entriesIn(ask(council, "x", { companion: "otto" })), [
      "topic-1",
      "t1",
      "t2",
      "t3",
    ]);
  });

  it("is for one account, and a member that moved has to be named again", () => {
    let council = share(start(), "g1", "mira", SOIL);
    council = changeMembers(council, {
      members: [MIRA, member("otto", "account-2"), VERA],
      now: NOW,
    });
    assert.doesNotMatch(textFor(council, "otto"), /LIMEWORD/);
    assert.match(textFor(council, "vera"), /LIMEWORD/);
    council = share(council, "g2", "mira", SOIL, { memory: "m-g1" });
    assert.match(textFor(council, "otto"), /LIMEWORD/);
    // Two shares of one memory are one line.
    assert.equal(textFor(council, "vera").match(/LIMEWORD/g).length, 1);
  });

  it("ends with its time, with its owner and only once by hand", () => {
    let council = share(start(), "g1", "mira", SOIL, { expiresAt: at(5) });
    assert.match(textFor(council, "otto", { now: at(5) - 1 }), /LIMEWORD/);
    assert.doesNotMatch(textFor(council, "otto", { now: at(5) }), /LIMEWORD/);
    const left = changeMembers(council, { members: [OTTO, VERA], now: NOW });
    assert.equal(left.grants[0].ended.cause, "owner_left");
    council = revokeShare(council, { grant: "g1", now: NOW });
    assert.doesNotMatch(JSON.stringify(council), /LIMEWORD/);
    assert.throws(() => revokeShare(council, { grant: "g1", now: NOW }), {
      code: "grant_ended",
    });
    assert.throws(() => revokeShare(council, { grant: "g9", now: NOW }), {
      code: "unknown_grant",
    });
  });

  it("names members, each once, and a time to come", () => {
    for (const fields of [
      { to: [] },
      { to: ["otto", "otto"] },
      { expiresAt: NOW },
    ]) {
      assert.throws(() => share(start(), "g1", "mira", SOIL, fields), {
        code: "invalid_input",
      });
    }
    assert.throws(() => share(start(), "g1", "mira", SOIL, { to: ["nina"] }), {
      code: "not_a_member",
    });
    assert.throws(() => share(start(), "g1", "nina", SOIL), {
      code: "not_a_member",
    });
  });
});

describe("a relationship", () => {
  it("rests on its entry and goes out of use with it", () => {
    let council = share(start(), "g1", "vera", SOIL, { to: ["mira"] });
    council = speak(council, "t1", "mira", "Hello.", {
      relations: [{ toward: "otto", note: "Otto is careful, OAKWORD." }],
    });
    council = speak(council, "t2", "otto");
    council = speak(council, "t3", "vera");
    assert.deepEqual(council.relations[0].evidence, ["t1"]);
    assert.match(textFor(council, "mira"), /OAKWORD/);
    council = revokeShare(council, { grant: "g1", now: NOW });
    assert.doesNotMatch(textFor(council, "mira"), /OAKWORD/);
  });

  it("is replaced by a later one, and is about another member", () => {
    const relate = (toward, note) => ({ relations: [{ toward, note }] });
    let council = speak(start(), "t1", "mira", "Hi.", relate("otto", "Slow."));
    council = speak(council, "t2", "otto");
    council = speak(council, "t3", "vera");
    const asked = ask(council, "t4", { companion: "mira" });
    council = publish(
      hold(asked.council, "t4", "Hm.", relate("otto", "Thorough.")),
      "t4",
    );
    council = speak(council, "t5", "otto");
    council = speak(council, "t6", "vera");
    const text = textFor(council, "mira");
    assert.match(text, /Thorough/);
    assert.doesNotMatch(text, /Slow/);
    const { council: open } = ask(round(start(), "r1"), "t9");
    for (const toward of ["mira", "nina"]) {
      assert.throws(() => hold(open, "t9", "Hm.", relate(toward, "Odd.")));
    }
  });
});

it("requires full evidence for a relation even after text coverage", () => {
  const held = hold(ask(start(), "note").council, "note", "Public", {
    relations: [{ toward: "otto", note: "Private" }],
  });
  const room = publish(held, "note", { audience: held.members });
  const copy = structuredClone(room);
  copy.relations[0].note = "Changed";
  assert.throws(() => change(room, copy), { code: "invalid_input" });
});
