// Run: node --test src/council/control.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  changeMembers,
  endCouncil,
  pauseAfterRestart,
  pauseCouncil,
  ranFor,
  resumeCouncil,
  sayAsOperator,
  touch,
} from "./control.mjs";
import {
  ask,
  at,
  drop,
  entriesIn,
  entryOf,
  hold,
  linesOf,
  MIRA,
  member,
  NOW,
  OTTO,
  publish,
  round,
  speak,
  start,
  turnOf,
  VERA,
} from "../../build/test-council.mjs";
import { requestTurn } from "./room.mjs";

const say = (council, id, text, fields) =>
  sayAsOperator(council, { id, text, now: NOW, ...fields });
const stateOf = ({ control }) => [control.status, control.reason];

describe("what the operator says", () => {
  it("stands first in the next request of everybody", () => {
    let council = round(start(), "r1");
    council = say(council, "s1", "Think of the birds.");
    for (const id of ["t1", "t2", "t3"]) {
      const asked = ask(council, id);
      assert.equal(linesOf(asked)[0].entry, "s1");
      assert.equal(linesOf(asked)[0].from, "operator");
      council = asked.council;
    }
    council = drop(council, "t1");
    // The turn that failed did not count: Mira is given it again.
    assert.equal(linesOf(ask(council, "t4"))[0].entry, "s1");
  });

  it("goes to the member it names before anybody else is asked", () => {
    let council = speak(start(), "t1", "mira");
    council = say(council, "s1", "Vera, what of the frost?", { to: "vera" });
    assert.throws(() => ask(council, "t2", { companion: "otto" }), {
      code: "operator_first",
    });
    const asked = ask(council, "t2");
    assert.equal(asked.request.companion, "vera");
    assert.equal(asked.request.kind, "opening");
    assert.deepEqual(entriesIn(asked), ["topic-1", "s1"]);
    assert.ok(linesOf(asked)[2].task);
    // Given to Vera, it holds nobody up any more.
    assert.equal(ask(asked.council, "t3").request.companion, "otto");
  });

  it("gets an extra turn from a member that has spoken, blind in round one", () => {
    let council = speak(start(), "t1", "mira", "FENCEWORD");
    council = speak(council, "t2", "otto", "HILLWORD");
    council = say(council, "s1", "Mira, are you sure?", { to: "mira" });
    const asked = ask(council, "t3");
    assert.deepEqual(
      [asked.request.companion, asked.request.kind],
      ["mira", "reply"],
    );
    assert.match(asked.request.text, /FENCEWORD/);
    assert.doesNotMatch(asked.request.text, /HILLWORD/);
    council = publish(hold(asked.council, "t3", "I am."), "t3");
    assert.equal(council.round, 1);
    assert.equal(ask(council, "t4").request.companion, "vera");
  });

  it("waits for the open turn of its member, and so does everybody", () => {
    let { council } = ask(start(), "t1", { companion: "mira" });
    council = say(council, "s1", "Mira, wait.", { to: "mira" });
    assert.deepEqual(ask(council, "t2").waiting, { reason: "turns_open" });
    council = drop(council, "t1");
    assert.deepEqual(entriesIn(ask(council, "t2")), ["topic-1", "s1"]);
  });

  it("sends a synthesis back that did not see it", () => {
    let council = round(start({ limits: { rounds: 1 } }), "r1");
    council = hold(ask(council, "sum").council, "sum", "The well.", {
      sources: ["r1-otto"],
    });
    council = say(council, "s1", "Forget the well.");
    assert.equal(turnOf(council, "sum").reason, "steered");
    assert.throws(() => publish(council, "sum"), { code: "turn_discarded" });
    assert.equal(entriesIn(ask(council, "sum2"))[0], "s1");
  });

  it("can turn the topic, also while the council is paused", () => {
    let council = pauseCouncil(round(start(), "r1"), NOW);
    council = say(council, "s1", "A pear tree then?", { isTopic: true });
    assert.throws(() => ask(council, "t1"), { code: "council_paused" });
    council = resumeCouncil(council, NOW);
    assert.equal(entriesIn(ask(council, "t1"))[0], "s1");
    assert.equal(entryOf(council, "s1").kind, "topic");
  });
});

describe("the end of a council", () => {
  it("comes by the operator, with what was open", () => {
    let { council } = ask(start(), "t1");
    council = endCouncil(council, "operator", NOW);
    assert.deepEqual(stateOf(council), ["ended", "operator"]);
    assert.equal(turnOf(council, "t1").fenced, true);
    for (const act of [
      () => ask(council, "t2"),
      () => say(council, "s1", "Wait."),
      () => resumeCouncil(council, NOW),
      () => endCouncil(council, "operator", NOW),
    ]) {
      assert.throws(act, { code: "council_ended" });
    }
    assert.throws(() => hold(council, "t1", "Late."), {
      code: "turn_discarded",
    });
  });

  it("comes with the turns of a member", () => {
    let council = start({ limits: { turnsPerMember: 2 } });
    council = drop(ask(council, "t1").council, "t1");
    council = drop(ask(council, "t2").council, "t2");
    const { council: ended, request } = ask(council, "t3");
    assert.equal(request, undefined);
    assert.deepEqual(stateOf(ended), ["ended", "turns_reached"]);
  });

  it("comes with the budget, once nothing is open that still fits", () => {
    let council = start({ limits: { tokens: 100 } });
    const maximum = { tokens: 60 };
    assert.deepEqual(ask(council, "t1").waiting, {
      reason: "bound_missing",
      metric: "tokens",
    });
    ({ council } = ask(council, "t1", { maximum }));
    assert.deepEqual(ask(council, "t2", { maximum }).waiting, {
      reason: "turns_open",
    });
    // Nobody told what it used, so all that was reserved counts.
    council = publish(hold(council, "t1", "Yes."), "t1");
    assert.deepEqual(stateOf(ask(council, "t2", { maximum }).council), [
      "ended",
      "budget_reached",
    ]);
    assert.ok(ask(council, "t2", { maximum: { tokens: 40 } }).request);
  });

  it("comes with the time, for an answer that is held too", () => {
    let council = start({ limits: { minutes: 10 } });
    council = hold(ask(council, "t1").council, "t1", "Yes.");
    assert.ok(publish(council, "t1", { now: at(10) - 1 }));
    assert.throws(() => publish(council, "t1", { now: at(10) }), {
      code: "turn_discarded",
    });
    const { council: ended } = requestTurn(council, { id: "t2", now: at(10) });
    assert.deepEqual(stateOf(ended), ["ended", "time_reached"]);
  });
});

describe("a restart", () => {
  it("pauses the council until the operator resumes it", () => {
    let council = hold(ask(start(), "t1").council, "t1", "Kept.");
    ({ council } = ask(council, "t2"));
    council = pauseAfterRestart(touch(council, at(5)));
    assert.deepEqual(stateOf(council), ["paused", "restarted"]);
    assert.throws(() => ask(council, "t3"), { code: "council_paused" });
    assert.throws(() => publish(council, "t1"), { code: "council_paused" });
    // Nobody will answer what was asked before. What was held is still there.
    assert.equal(turnOf(council, "t2").reason, "restarted");
    assert.equal(turnOf(council, "t1").status, "held");
    // The night in between does not count.
    assert.equal(ranFor(council, at(600)), 5 * 60_000);
    council = resumeCouncil(council, at(600));
    assert.ok(publish(council, "t1", { now: at(601) }));
    assert.equal(ranFor(council, at(601)), 6 * 60_000);
  });

  it("leaves a paused and an ended council what they are", () => {
    const paused = pauseCouncil(start(), NOW);
    assert.deepEqual(stateOf(pauseAfterRestart(paused)), [
      "paused",
      "operator",
    ]);
    const ended = endCouncil(start(), "operator", NOW);
    assert.equal(pauseAfterRestart(ended), ended);
  });
});

describe("a change of the members", () => {
  it("closes who left and lets the round go on without it", () => {
    let council = speak(start(), "t1", "mira");
    council = speak(council, "t2", "otto");
    ({ council } = ask(council, "t3"));
    council = changeMembers(council, { members: [MIRA, OTTO], now: NOW });
    assert.equal(turnOf(council, "t3").reason, "member_changed");
    assert.equal(council.round, 2);
    assert.throws(() => ask(council, "t4", { companion: "vera" }), {
      code: "not_a_member",
    });
  });

  it("takes another account for another member", () => {
    const { council } = ask(start(), "t1");
    const moved = changeMembers(council, {
      members: [member("mira", "account-2"), OTTO, VERA],
      now: NOW,
    });
    assert.equal(turnOf(moved, "t1").status, "discarded");
    assert.throws(
      () => changeMembers(council, { members: council.members, now: NOW }),
      { code: "invalid_input" },
    );
  });
});

it("audit_c01_regression", () => {
  const room = say(start(), "sealed", "orchid", { to: "mira" });
  const first = speak(room, "private", "mira", "derived");
  assert.doesNotMatch(ask(first, "second").request.text, /sealed|orchid/);
  const next = speak(speak(first, "public", "otto"), "other", "vera");
  const later = speak(next, "child", "mira", "descendant");
  assert.doesNotMatch(ask(later, "again").request.text, /orchid|derived|descendant/);
});

it("audit_c01_control", () => {
  const room = say(start(), "sealed", "orchid", { to: "mira" });
  assert.deepEqual(entriesIn(ask(room, "first")), ["topic-1", "sealed"]);
  assert.ok(entriesIn(ask(round(room, "one"), "second", { companion: "otto" })).includes("one-vera"));
});

it("rejects empty room estimates before asking", () => {
  for (const metric of ["tokens", "costMicroUsd"]) {
    const room = start({ limits: { [metric]: 0 } });
    assert.equal(ask(room, "first", { maximum: { [metric]: 0 } }).waiting.reason, "bound_missing");
  }
});
