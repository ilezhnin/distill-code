// Run: node --test src/council/confidentiality.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  excludedEntries,
  reauthorize,
  settleShares,
  withdrawReauthorization,
} from "./confidentiality.mjs";
import { changeMembers, pauseAfterRestart, resumeCouncil } from "./control.mjs";
import {
  ask,
  at,
  entriesIn,
  entryOf,
  hold,
  MIRA,
  member,
  NOW,
  OTTO,
  publish,
  share,
  speak,
  start,
  turnOf,
  VERA,
} from "../../build/test-council.mjs";
import { describeEntry } from "./room.mjs";
import { revokeShare } from "./sharing.mjs";
import { change } from "./state.mjs";

const SOIL = "The soil is sour, LIMEWORD.";
const revoke = (council, grant = "g1") =>
  revokeShare(council, { grant, now: NOW });
const excluded = (council, now = NOW) => [...excludedEntries(council, now)];
const letIn = (council, entry, fields = {}) =>
  reauthorize(council, {
    id: `c-${council.seq}`,
    entry,
    hash: entryOf(council, entry).hash,
    now: NOW,
    ...fields,
  });

/** Mira's memory is shared, and Mira is asked with it. */
const asked = () =>
  ask(share(start(), "g1", "mira", SOIL, { to: ["mira"] }), "t1").council;

/**
 * Round one: E1 has the memory, E2 and E3 do not. Round two: Mira answers with
 * all of it as D1, and Otto with D1 as well, as D2.
 */
function built() {
  let council = share(start(), "g1", "mira", SOIL);
  council = publish(hold(ask(council, "e1").council, "e1", "LIMEWORD!"), "e1");
  // Shared with everybody, it is in all of round one. So the others are asked
  // before it is shared in `mixed`.
  council = speak(council, "e2", "otto");
  return speak(council, "e3", "vera");
}

/** E1 rests on the memory. E2 and E3 were asked before it was shared. */
function mixed() {
  let { council } = ask(start(), "e2", { companion: "otto" });
  ({ council } = ask(council, "e3", { companion: "vera" }));
  council = share(council, "g1", "mira", SOIL);
  council = speak(council, "e1", "mira", "It is sour, says LIMEWORD.");
  council = publish(hold(council, "e2", "The hill."), "e2");
  return publish(hold(council, "e3", "The well."), "e3");
}

describe("a revocation before the publication", () => {
  it("discards the turn that was asked and closes its session", () => {
    const council = revoke(asked());
    const { status, reason, fenced } = turnOf(council, "t1");
    assert.deepEqual([status, reason, fenced], ["discarded", "revoked", true]);
    assert.throws(() => hold(council, "t1", "LIMEWORD!"), {
      code: "turn_discarded",
    });
  });

  it("discards an answer that is held, and nothing reaches the room", () => {
    const held = hold(asked(), "t1", "LIMEWORD!");
    const council = revoke(held);
    assert.throws(() => publish(council, "t1"), {
      code: "turn_discarded",
      details: { turn: "t1", reason: "revoked" },
    });
    assert.deepEqual(council.entries, held.entries);
    assert.doesNotMatch(JSON.stringify(council), /LIMEWORD/);
    // It is done again without the memory, and counts against the bounds.
    const again = ask(council, "t2", { companion: "mira" });
    assert.doesNotMatch(again.request.text, /LIMEWORD/);
    assert.equal(again.council.turns.length, 2);
  });

  it("leaves a turn alone that was not given the memory", () => {
    let { council } = ask(asked(), "t2", { companion: "otto" });
    council = revoke(council);
    assert.equal(turnOf(council, "t2").status, "asked");
    assert.ok(publish(hold(council, "t2", "The hill."), "t2"));
  });

  it("holds for a share that runs out while the answer is held", () => {
    let council = share(start(), "g1", "mira", SOIL, { expiresAt: at(5) });
    council = hold(ask(council, "t1").council, "t1", "LIMEWORD!");
    assert.ok(publish(council, "t1", { now: at(4) }));
    assert.throws(() => publish(council, "t1", { now: at(5) }), {
      code: "turn_discarded",
    });
  });
});

describe("the check at the publication", () => {
  it("looks at the basis itself, and not only at the state of the turn", () => {
    const held = hold(asked(), "t1", "LIMEWORD!");
    const ended = { seq: held.seq, at: NOW, cause: "revoked" };
    const [grant] = held.grants;
    // No command leaves a turn open here. A state that did must not publish.
    const odd = change(held, { grants: [{ ...grant, text: null, ended }] });
    assert.equal(turnOf(odd, "t1").status, "held");
    assert.throws(() => publish(odd, "t1"), { code: "basis_revoked" });
  });
});

describe("a revocation after the publication", () => {
  it("keeps the entry as it is, with a mark, and out of later rounds", () => {
    const before = mixed();
    const council = revoke(before);
    assert.deepEqual(council.entries, before.entries);
    const told = describeEntry(council, entryOf(council, "e1"), NOW);
    assert.equal(told.text, "It is sour, says LIMEWORD.");
    assert.equal(told.note, "shared context later revoked");
    assert.equal(told.excluded, true);
    assert.equal(turnOf(council, "e1").fenced, true);
    assert.equal(turnOf(council, "e2").fenced, false);
    const next = ask(council, "t1", { companion: "otto" });
    assert.doesNotMatch(next.request.text, /LIMEWORD/);
    // The control: the filter takes what rests on it, and not the room.
    assert.deepEqual(entriesIn(next), ["topic-1", "e2", "e3"]);
  });

  it("is told apart from one before it by the order of the two", () => {
    const council = revoke(mixed());
    assert.ok(council.grants[0].ended.seq > entryOf(council, "e1").seq);
    assert.equal(council.marks[0].seq, council.grants[0].ended.seq);
  });

  it("reaches all that was made of it, however far away", () => {
    let council = mixed();
    // D1 has E1, D2 has D1, and Vera is asked with both.
    council = speak(council, "d1", "otto", "Then the hill.");
    council = speak(council, "d2", "mira", "As Otto says.");
    council = hold(
      ask(council, "d3", { companion: "vera" }).council,
      "d3",
      "So be it.",
    );
    council = revoke(council);
    assert.deepEqual(excluded(council), ["e1", "d1", "d2"]);
    assert.equal(turnOf(council, "d3").status, "discarded");
    assert.equal(turnOf(council, "d1").fenced, true);

    // Also when the plugin was away in between.
    council = JSON.parse(JSON.stringify(council));
    council = resumeCouncil(pauseAfterRestart(council), NOW);
    const next = ask(council, "d4", { companion: "vera" });
    assert.deepEqual(entriesIn(next), ["topic-1", "e2", "e3"]);
  });

  it("is not undone by sharing the memory again", () => {
    let council = revoke(mixed());
    council = share(council, "g2", "mira", SOIL, { memory: "m-g1" });
    const next = ask(council, "t1", { companion: "otto" });
    assert.match(next.request.text, /sharedBy/);
    assert.deepEqual(entriesIn(next), ["topic-1", "e2", "e3"]);
  });

  it("follows when the owner forgot the memory", () => {
    const isInUse = (owner, memory) => !(owner === "mira" && memory === "m-g1");
    const council = settleShares(mixed(), { now: NOW, isInUse });
    assert.equal(council.grants[0].ended.cause, "forgotten");
    assert.deepEqual(excluded(council), ["e1"]);
  });

  it("takes a dissent out of the synthesis with its entry", () => {
    let council = share(start({ limits: { rounds: 1 } }), "g1", "mira", SOIL, {
      to: ["mira"],
    });
    council = speak(council, "e1", "mira", "Hm.", { dissent: "LIMEWORD!" });
    council = speak(council, "e2", "otto", "Ah.", { dissent: "Never." });
    council = revoke(speak(council, "e3", "vera"));
    council = hold(ask(council, "sum").council, "sum", "So.", {
      sources: ["e2"],
    });
    council = publish(council, "sum");
    assert.deepEqual(entryOf(council, "sum").dissents, ["e2"]);
  });

  it("marks a synthesis for a dissent its author was not given", () => {
    let council = share(start({ limits: { rounds: 1 } }), "g1", "vera", SOIL, {
      to: ["vera"],
    });
    council = speak(council, "e1", "mira");
    council = speak(council, "e2", "otto");
    council = speak(council, "e3", "vera", "Ah.", { dissent: "Never." });
    council = ask(council, "sum").council;
    assert.equal(
      turnOf(council, "sum").inputs.some(({ entry }) => entry === "e3"),
      false,
    );
    council = publish(hold(council, "sum", "So.", { sources: ["e2"] }), "sum");
    assert.deepEqual(entryOf(council, "sum").dissents, ["e3"]);
    assert.deepEqual(excluded(revoke(council)), ["e3", "sum"]);
  });
});

describe("the reauthorization of one entry", () => {
  /** E1, D1 and D2 are out of use. */
  function revoked() {
    let council = speak(mixed(), "d1", "otto", "Then the hill.");
    council = speak(council, "d2", "mira", "As Otto says.");
    return revoke(council);
  }

  it("lets in that entry alone, not the memory or what was made of it", () => {
    const council = letIn(revoked(), "e1");
    const next = ask(council, "t1", { companion: "vera" });
    assert.deepEqual(entriesIn(next), ["topic-1", "e1", "e2", "e3"]);
    assert.doesNotMatch(next.request.text, /sharedBy/);
    assert.deepEqual(excluded(council), ["d1", "d2"]);
    // What was made of an excluded entry can be let in without that entry.
    const other = ask(letIn(revoked(), "d2"), "t1", { companion: "vera" });
    assert.deepEqual(entriesIn(other), ["topic-1", "e2", "e3", "d2"]);
  });

  it("is for the members it names", () => {
    const council = letIn(revoked(), "e1", { to: ["vera"] });
    const { council: later } = ask(council, "t1", { companion: "vera" });
    const next = publish(hold(later, "t1", "Sour, then."), "t1");
    assert.equal(next.round, 3);
    assert.ok(entriesIn(ask(next, "x", { companion: "vera" })).includes("t1"));
    // Otto may have neither the entry nor what Vera made of it.
    const otto = entriesIn(ask(next, "x", { companion: "otto" }));
    assert.deepEqual(otto, ["topic-1", "e2", "e3"]);
  });

  it("takes one entry that is out of use, and the hash of its text", () => {
    const council = revoked();
    const { hash } = entryOf(council, "e1");
    assert.throws(() => letIn(council, "e2"), { code: "not_excluded" });
    assert.throws(() => letIn(council, "e1", { hash: "sha256:0" }), {
      code: "text_not_confirmed",
    });
    const both = { id: "c1", entry: ["e1", "d1"], hash, now: NOW };
    assert.throws(() => reauthorize(council, both), { code: "invalid_input" });
    assert.throws(() => letIn(council, "e1", { to: ["nina"] }), {
      code: "not_a_member",
    });
    assert.throws(() => letIn(letIn(council, "e1"), "e1"), {
      code: "already_reauthorized",
    });
  });

  /** E1 is let in again and Vera has written N1 from it. */
  function continued(fields) {
    const council = letIn(revoked(), "e1", fields);
    return speak(council, "n1", "vera", "Sour, then.");
  }

  it("keeps the ancestry: another revocation finds what came after", () => {
    let council = continued();
    assert.deepEqual(excluded(council), ["d1", "d2"]);
    council = share(council, "g2", "mira", SOIL, { memory: "m-g1" });
    council = revoke(council, "g2");
    assert.deepEqual(excluded(council), ["e1", "d1", "d2", "n1"]);
    assert.equal(council.coverages[0].ended.cause, "revoked");
    assert.equal(turnOf(council, "n1").fenced, true);
  });

  it("ends with its time, also when nobody was there", () => {
    const council = continued({ expiresAt: at(5) });
    assert.ok(!excluded(council).includes("n1"));
    const { council: open } = ask(council, "t1", { companion: "otto" });
    const later = settleShares(open, { now: at(5) });
    assert.deepEqual(excluded(later, at(5)), ["e1", "d1", "d2", "n1"]);
    assert.equal(turnOf(later, "t1").status, "discarded");
    assert.deepEqual(
      entriesIn(ask(council, "t2", { companion: "otto", now: at(5) })),
      ["topic-1", "e2", "e3"],
    );
  });

  it("ends when the members change or one gets another account", () => {
    for (const members of [
      [MIRA, OTTO],
      [MIRA, OTTO, VERA, member("nina")],
      [MIRA, OTTO, member("vera", "account-2")],
    ]) {
      const council = changeMembers(continued(), { members, now: NOW });
      assert.equal(council.coverages[0].ended.cause, "members_changed");
      assert.deepEqual(excluded(council), ["e1", "d1", "d2", "n1"]);
    }
  });

  it("ends when it is withdrawn, and a new one brings nothing else back", () => {
    let council = withdrawReauthorization(continued(), {
      entry: "e1",
      now: NOW,
    });
    assert.deepEqual(excluded(council), ["e1", "d1", "d2", "n1"]);
    council = letIn(council, "e1");
    assert.deepEqual(excluded(council), ["d1", "d2", "n1"]);
    assert.equal(council.coverages[1].marks.length, 1);
    assert.throws(
      () => withdrawReauthorization(council, { entry: "d1", now: NOW }),
      { code: "not_reauthorized" },
    );
  });

  it("leaves an entry in that has one of its own", () => {
    let council = letIn(continued(), "d1");
    council = withdrawReauthorization(council, { entry: "e1", now: NOW });
    assert.deepEqual(excluded(council), ["e1", "d2", "n1"]);
  });
});

describe("an answer with private words", () => {
  const own = [{ memory: "m-own", text: "Grandmother hid the key." }];
  const said = "You know: GRANDMOTHER hid, the key!";

  it("stays held until the memory is shared, and then rests on it", () => {
    let council = hold(ask(start(), "t1").council, "t1", said);
    assert.throws(() => publish(council, "t1", { own }), {
      code: "private_words",
      details: { turn: "t1", memories: ["m-own"] },
    });
    assert.equal(turnOf(council, "t1").status, "held");
    council = share(council, "g1", "mira", own[0].text, { memory: "m-own" });
    council = publish(council, "t1", { own });
    assert.deepEqual(entryOf(council, "t1").inputs.at(-1), { grant: "g1" });
    assert.deepEqual(excluded(revoke(council)), ["t1"]);
  });

  it("is found in a dissent and in a note, and short words are not", () => {
    const { council } = ask(start(), "t1");
    for (const fields of [
      { dissent: said },
      { relations: [{ toward: "otto", note: said }] },
    ]) {
      const held = hold(council, "t1", "No.", fields);
      assert.throws(() => publish(held, "t1", { own }), {
        code: "private_words",
      });
    }
    const short = [{ memory: "m-tea", text: "Tea." }];
    assert.ok(publish(hold(council, "t1", "Tea?"), "t1", { own: short }));
  });

  it("may repeat a memory that it was given by way of the room", () => {
    const council = share(start(), "g1", "mira", own[0].text, {
      memory: "m-own",
    });
    const held = hold(ask(council, "t1").council, "t1", said);
    assert.ok(publish(held, "t1", { own }));
  });
});

describe("the round that everybody was given the memory in", () => {
  it("goes out of use as a whole", () => {
    assert.deepEqual(excluded(revoke(built())), ["e1", "e2", "e3"]);
  });
});

function withNote() {
  const held = hold(asked(), "t1", "Main text", {
    dissent: "Secret dissent", relations: [{ toward: "otto", note: "Secret note" }],
  });
  return speak(speak(publish(held, "t1"), "t2", "otto"), "t3", "vera");
}

it("audit_c02_regression", () => {
  const room = letIn(revoke(withNote()), "t1");
  const text = ask(room, "next").request.text;
  assert.match(text, /Main text/);
  assert.doesNotMatch(text, /Secret|LIMEWORD/);
});

it("audit_c02_control", () => {
  const room = withNote();
  assert.match(ask(room, "next").request.text, /Secret note/);
  assert.match(ask(room, "next").request.text, /Secret dissent/);
  assert.throws(() => letIn(revoke(room), "t1", { hash: "wrong" }), { code: "text_not_confirmed" });
});

it("a covered text cannot silently restore its old memory grant", () => {
  const room = letIn(revoke(withNote()), "t1");
  const held = hold(ask(room, "next").council, "next", SOIL);
  assert.throws(() => publish(held, "next", {
    own: [{ memory: "m-g1", text: SOIL }],
  }), { code: "private_words" });
});
