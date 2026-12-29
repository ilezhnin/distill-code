// Run: node --test src/sleep/sleep.test.mjs

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CompanionHistory } from "../history/companion-history.mjs";
import {
  addCompanion,
  allowDisclosure,
  linkPersona,
  personaFingerprint,
} from "../identity/identity.mjs";
import {
  cancelSleep,
  commitSleep,
  createSleep,
  finishBatch,
  nextBatch,
  phaseOf,
  readSleep,
  refuseIfChanged,
  startSleep,
  undoSleep,
} from "./sleep.mjs";

const ID = "3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11";
const persona = {
  locator: "persona-mira",
  fingerprint: personaFingerprint({ name: "Mira", instructions: "" }),
};
const account = { provider: "provider-a", account: "account-1" };
const companions = allowDisclosure(
  linkPersona(addCompanion([], { id: ID }), {
    id: ID,
    persona,
    personas: [persona],
  }),
  { id: ID, ...account },
);

/** What is in use, as a model would be told it. */
function usedIn(history) {
  const { text, items } = history.context({
    companions,
    personas: [persona],
    ...account,
    limit: Number.MAX_SAFE_INTEGER,
  });
  const lines = text.split("\n");
  return items.map((item, place) => {
    const { author, text: said, memory } = JSON.parse(lines[place]);
    const source = "memory" in item ? { memory: item.memory } : item.source;
    return { source, author, text: memory ?? said };
  });
}

const turn = (ordinal, question, reply = "I see.") => ({
  lineage: "chat-1",
  turn: `turn-${ordinal}`,
  ordinal,
  startedAt: ordinal,
  outcome: "completed",
  messages: [
    { id: `q${ordinal}`, author: "operator", revision: 1, text: question },
    { id: `a${ordinal}`, author: "companion", revision: 1, text: reply },
  ],
});
const place = (ordinal) => ({
  lineage: "chat-1",
  turn: `turn-${ordinal}`,
  messageId: `q${ordinal}`,
});
const said = (...turns) => new CompanionHistory(ID).record(turns);
const reopen = (sleep) => readSleep(JSON.parse(JSON.stringify(sleep)));

const start = (history, sleep = createSleep(), id = "r1") =>
  startSleep(sleep, { id, now: 100, used: usedIn(history) });

/** Does one batch, with everything saved and opened again in between. */
function work(sleep, history, result, attempt = "a1") {
  const next = nextBatch(reopen(sleep), { attempt, used: usedIn(history) });
  return reopen(finishBatch(reopen(next.sleep), { attempt, result }));
}
const commit = (sleep, history) =>
  commitSleep(sleep, { now: 200, used: usedIn(history), history });

const CATS = {
  summaries: ["The operator has a cat."],
  drift: [{ trait: "warmth", step: 4 }],
};
const talk = () =>
  said(turn(1, "My cat is called Murka."), turn(2, "It rains"));
const statuses = (history) =>
  history
    .context({
      companions,
      personas: [persona],
      ...account,
      limit: Number.MAX_SAFE_INTEGER,
    })
    .items.flatMap(({ memory }) => (memory ? [memory] : []));

describe("a sleep", () => {
  it("turns what was said into memories that name what they rest on", () => {
    const history = talk();
    let sleep = start(history);
    assert.equal(phaseOf(sleep), "reading");
    const { items, batch, batches } = nextBatch(sleep, {
      attempt: "a1",
      used: usedIn(history),
    });
    assert.deepEqual([batch, batches], [1, 1]);
    assert.deepEqual(items[0], {
      author: "operator",
      text: "My cat is called Murka.",
    });
    sleep = work(sleep, history, CATS);
    assert.equal(phaseOf(sleep), "ready");
    const done = commit(sleep, history);
    assert.equal(phaseOf(done.sleep), "awake");
    const [memory] = done.history.toJSON().memories.memories;
    assert.equal(memory.author, "sleep");
    assert.deepEqual(
      memory.sources,
      usedIn(history).map(({ source }) => source),
    );
    assert.deepEqual(done.steps, [
      { run: "r1", trait: "warmth", step: 4, memories: [memory.id] },
    ]);
    const [report] = reopen(done.sleep).reports;
    assert.equal(report.outcome, "committed");
    assert.deepEqual(report.read, { messages: 4, memories: 0 });
    assert.deepEqual(report.batches[0].memories, [memory.id]);
  });

  it("keeps no copy of what it reads", () => {
    const sleep = start(talk());
    assert.doesNotMatch(JSON.stringify(sleep), /Murka|rains/);
  });

  it("goes on after a cut with the first batch that has no result", () => {
    const long = "word ".repeat(2500);
    const history = said(turn(1, long), turn(2, long), turn(3, long));
    let sleep = start(history);
    assert.equal(sleep.run.batches.length, 3);
    sleep = work(sleep, history, { summaries: ["One."] });
    // The second attempt never comes back.
    sleep = nextBatch(sleep, { attempt: "lost", used: usedIn(history) }).sleep;
    const again = nextBatch(reopen(sleep), {
      attempt: "a2",
      used: usedIn(history),
    });
    assert.equal(again.batch, 2);
    const late = { attempt: "lost", result: { summaries: ["Late."] } };
    assert.throws(() => finishBatch(again.sleep, late), {
      code: "wrong_attempt",
    });
    assert.throws(() => commit(again.sleep, history), {
      code: "sleep_not_ready",
    });
    sleep = work(sleep, history, { summaries: ["Two."] });
    sleep = work(sleep, history, { summaries: [] });
    assert.equal(statuses(commit(sleep, history).history).length, 2);
  });

  it("reads everything once, and again when a summary has fallen", () => {
    let history = talk();
    const done = commit(work(start(history), history, CATS), history);
    history = done.history;
    assert.throws(() => start(history, done.sleep, "r2"), {
      code: "nothing_new",
    });
    const more = history.record([turn(3, "I like tea.")]);
    assert.equal(start(more, done.sleep, "r2").run.batches[0].basis.length, 2);
    // Forgetting one message puts the summary out of use.
    history = history.revoke({ memories: [], messages: [place(1)] });
    assert.deepEqual(statuses(history), []);
    const { items } = nextBatch(start(history, done.sleep, "r2"), {
      attempt: "a1",
      used: usedIn(history),
    });
    assert.deepEqual(
      items.map(({ text }) => text),
      ["It rains", "I see."],
    );
  });

  it("leaves out secrets, very long texts and what does not fit", () => {
    const secret = "The password: hunter2-synthetic";
    const long = "word ".repeat(3000);
    const history = said(
      ...Array.from({ length: 10 }, (_, n) => turn(n + 1, long)),
      turn(11, secret),
      turn(12, "x ".repeat(20_000)),
    );
    const { batches, skipped } = start(history).run;
    assert.equal(batches.length, 8);
    assert.equal(skipped.secret, 1);
    assert.equal(skipped.tooLong, 1);
    assert.ok(skipped.later > 0);
  });

  it("is one at a time", () => {
    const history = talk();
    const sleep = start(history);
    assert.throws(() => start(history, sleep, "r2"), {
      code: "sleep_running",
    });
    assert.throws(() => commit(createSleep(), history), { code: "no_sleep" });
  });

  it("refuses results that are no summaries", () => {
    const history = talk();
    for (const [result, code] of [
      [{}, "invalid_input"],
      [{ summaries: ["..."] }, "invalid_input"],
      [{ summaries: ["One."], sources: [] }, "invalid_input"],
      [{ summaries: Array(6).fill("One.") }, "invalid_input"],
      [{ summaries: ["The password: hunter2-synthetic"] }, "secret"],
      [{ summaries: [], drift: CATS.drift }, "missing_evidence"],
      [
        { summaries: ["One."], drift: [{ trait: "warmth", step: 50 }] },
        "invalid_input",
      ],
    ]) {
      assert.throws(() => work(start(history), history, result), { code });
    }
  });
});

describe("what was forgotten while the sleep ran", () => {
  const refusedAfter = (change, prepare = talk) => {
    const history = prepare();
    const sleep = work(start(history), history, CATS);
    const changed = change(history);
    const { sleep: ended, history: after, steps } = commit(sleep, changed);
    assert.equal(ended.reports[0].outcome, "refused");
    assert.ok(ended.reports[0].changed > 0);
    assert.deepEqual(steps, []);
    assert.deepEqual(after.toJSON(), changed.toJSON());
    assert.doesNotMatch(JSON.stringify(ended), /cat/);
    // The next sleep reads what is left.
    assert.equal(phaseOf(start(after, ended, "r2")), "reading");
  };
  const remembered = () =>
    talk().remember({
      id: "m1",
      author: "operator",
      kind: "fact",
      text: "Likes cats.",
      sources: [],
    });

  it("refuses the whole run after a message was withdrawn or edited", () => {
    refusedAfter((history) =>
      history.revoke({ memories: [], messages: [place(1)] }),
    );
    refusedAfter((history) => {
      const edited = turn(1, "My dog is called Rex.");
      edited.messages[0].revision = 2;
      return history.record([edited]);
    });
  });

  it("refuses it after a memory was revoked or corrected", () => {
    refusedAfter(
      (history) => history.revoke({ memories: ["m1"], messages: [] }),
      remembered,
    );
    refusedAfter(
      (history) =>
        history.correct(
          {
            id: "m2",
            author: "operator",
            kind: "fact",
            text: "Likes dogs.",
            sources: [],
            replaces: ["m1"],
          },
          { messages: [] },
        ),
      remembered,
    );
  });

  it("does not mind what was said meanwhile", () => {
    const history = talk();
    const sleep = work(start(history), history, CATS);
    const more = history.record([turn(3, "I like tea.")]);
    assert.equal(refuseIfChanged(sleep, { used: usedIn(more) }), null);
    assert.equal(commit(sleep, more).sleep.reports[0].outcome, "committed");
  });

  it("drops only the words that the operator has forgotten", () => {
    let history = talk();
    let { sleep, history: after } = commit(
      work(start(history), history, CATS),
      history,
    );
    const [memory] = statuses(after);
    after = after.revoke({ memories: [memory], messages: [] });
    history = after.record([turn(3, "I like tea.")]);
    const result = { ...CATS, summaries: ["Likes tea.", ...CATS.summaries] };
    sleep = work(start(history, sleep, "r2"), history, result);
    const done = commit(sleep, history);
    assert.equal(done.sleep.reports[1].dropped, 1);
    assert.equal(statuses(done.history).length, 1);
    assert.equal(done.steps[0].memories.length, 1);
  });
});

describe("a commit that was cut", () => {
  it("can be repeated and writes nothing twice", () => {
    const history = talk();
    const sleep = work(start(history), history, CATS);
    const first = commit(sleep, history);
    const second = commit(reopen(sleep), first.history);
    assert.deepEqual(second.history.toJSON(), first.history.toJSON());
    assert.deepEqual(second.steps, first.steps);
  });

  it("leaves nothing in use when the run is given up instead", () => {
    const history = talk();
    const sleep = work(start(history), history, CATS);
    const written = commit(sleep, history).history;
    const given = cancelSleep(sleep, { now: 300, history: written });
    assert.deepEqual(statuses(given.history), []);
    assert.equal(given.sleep.reports[0].outcome, "cancelled");
    assert.doesNotMatch(JSON.stringify(given.sleep), /cat/);
  });
});

describe("undo", () => {
  it("archives the summaries and leaves the conversation alone", () => {
    const history = talk();
    const done = commit(work(start(history), history, CATS), history);
    const from = { run: "r1", now: 300, history: done.history };
    const undone = undoSleep(done.sleep, from);
    assert.deepEqual(statuses(undone.history), []);
    assert.deepEqual(usedIn(undone.history), usedIn(history));
    const saved = JSON.parse(JSON.stringify(undone.history));
    assert.deepEqual(statuses(CompanionHistory.open(saved)), []);
    const sleep = reopen(undone.sleep);
    assert.equal(sleep.reports[0].undoneAt, 300);
    assert.throws(() => undoSleep(sleep, from), { code: "already_undone" });
    assert.throws(() => undoSleep(sleep, { ...from, run: "r9" }), {
      code: "unknown_run",
    });
    // The same turns can be slept on again.
    const again = start(undone.history, sleep, "r2");
    const next = commit(work(again, history, CATS), undone.history);
    assert.equal(statuses(next.history).length, 1);
  });
});

it("bounds bond changes and requires evidence for every nonzero delta", () => {
  const history = talk();
  const run = (bondDelta, summaries = []) =>
    work(start(history), history, { summaries, bondDelta });
  assert.throws(() => run(1), { code: "missing_evidence" });
  for (const delta of [-26, 26, 0.5, "1", null])
    assert.throws(() => run(delta, ["Evidence"]), { code: "invalid_input" });
  assert.equal(phaseOf(run(0)), "ready");
  for (const delta of [-25, 25])
    assert.equal(
      run(delta, ["Evidence"]).run.batches[0].result.bondDelta,
      delta,
    );
});

it("requires one real exchange, an active rubric and automatic progression at commit", () => {
  const enabled = {
    enabled: true,
    autoProgress: true,
    scoreSince: 0,
    stage: { rubric: "Consider trust." },
  };
  const check = (history, bond) => {
    const sleep = work(start(history), history, { ...CATS, bondDelta: 3 });
    return commitSleep(sleep, {
      history,
      now: 200,
      used: usedIn(history),
      bond,
    }).evaluations;
  };
  for (const change of [
    { enabled: false },
    { autoProgress: false },
    { stage: { rubric: "" } },
    { scoreSince: 101 },
  ])
    assert.deepEqual(check(talk(), { ...enabled, ...change }), []);
  const one = turn(1, "Question");
  const two = turn(2, "Another question");
  assert.deepEqual(check(said({ ...one, outcome: "failed" }), enabled), []);
  assert.deepEqual(
    check(
      said(
        { ...one, messages: one.messages.slice(0, 1) },
        { ...two, messages: two.messages.slice(1) },
      ),
      enabled,
    ),
    [],
  );
  assert.equal(check(talk(), enabled).length, 1);
});

it("audit_c17_regression", () => {
  const used = usedIn(said(turn(1, "x".repeat(32000), "short")));
  const fits = (items) => JSON.stringify(items).length + 500 <= 32000;
  const sleep = startSleep(createSleep(), { id: "run", now: 1, used, fits });
  assert.equal(sleep.run.skipped.tooLong, 1);
  assert.deepEqual(nextBatch(sleep, { used, attempt: "one" }).items.map((one) => one.text), ["short"]);
});

it("audit_c17_control", () => {
  const used = usedIn(said(turn(1, "one", "two")));
  const fits = (items) => items.length <= 1;
  const sleep = startSleep(createSleep(), { id: "run", now: 1, used, fits });
  assert.equal(sleep.run.batches.length, 2);
  assert.equal(sleep.run.skipped.tooLong, 0);
});
