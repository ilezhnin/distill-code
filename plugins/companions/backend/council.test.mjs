// Councils by command: what is saved, what an answer tells, and what the other
// parts of a companion, its memories, accounts and budget, do to a council.
//
// Run: node --test backend/council.test.mjs

import assert from "node:assert/strict";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { TestHost } from "../build/test-host.mjs";
import { runCommand } from "./commands.mjs";
import { CompanionStore } from "./store.mjs";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const TEMPORARY = mkdtempSync(join(tmpdir(), "companions-council-"));
after(() => rmSync(TEMPORARY, { recursive: true, force: true }));

// Noon, so that no run of the tests falls on two days of a budget.
const NOW = new Date(2026, 11, 24, 12).getTime();
const NAMES = ["Mira", "Otto", "Vera"];
const PERSONAS = NAMES.map((name) => ({
  locator: `persona-${name}`,
  name,
  instructions: `You are ${name}.`,
}));
const USAGE = { tokens: 10, costMicroUsd: 1 };

let dataDir;
let store;
let now;
let members;
beforeEach(() => {
  dataDir = join(mkdtempSync(join(TEMPORARY, "root-")), "gen-1");
  store = CompanionStore.open(dataDir);
  now = NOW;
  members = NAMES.map((name) => {
    const { companion } = run("companion-create", { name });
    const persona = `persona-${name}`;
    run("companion-bind", { companion, persona, personas: PERSONAS });
    const account = { provider: `provider-${name}`, account: "account-1" };
    run("account-allow", { companion, ...account });
    return { companion, ...account };
  });
});

function run(command, args = {}) {
  const context = {
    store,
    now,
    settings: { contextBytes: 8000 },
    limits: { max: 64000 },
  };
  // What goes over the pipe is JSON.
  return JSON.parse(JSON.stringify(runCommand(context, command, args)));
}

const refuses = (code, command, args) =>
  assert.throws(() => run(command, args), { code });

const restart = () => {
  store = CompanionStore.open(dataDir);
};

const create = (fields = {}) =>
  run("council-create", { topic: "Where to plant?", members, ...fields })
    .council;
const next = (council, fields = {}) =>
  run("council-round", {
    council,
    action: "next",
    personas: PERSONAS,
    ...fields,
  });
const hold = (council, turn, text, fields = {}) =>
  run("council-round", {
    council,
    action: "hold",
    turn,
    answer: { text, ...fields },
    usage: USAGE,
  });
const publish = (council, turn) =>
  run("council-round", { council, action: "publish", turn });
const status = (council, fields = {}) =>
  run("council-status", { council, ...fields });

function speak(council, text = "Yes.", fields) {
  const { turn } = next(council).request;
  hold(council, turn, text, fields);
  publish(council, turn);
  return turn;
}

const remember = (place, text) =>
  run("memory-remember", { companion: members[place].companion, text }).memory;

const share = (council, place, memory, fields = {}) =>
  run("council-grant", {
    council,
    companion: members[place].companion,
    memory,
    ...fields,
  }).grant;

describe("a council by command", () => {
  it("runs from the topic to the synthesis with its dissent", () => {
    const council = create({ limits: { rounds: 2 } });
    const words = "  No. It floods —\nI said so.";
    const [, dissenter] = [
      speak(council),
      speak(council, "The hill.", { dissent: words }),
      speak(council),
    ];
    for (let left = 3; left > 0; left -= 1) speak(council);
    const { request } = next(council);
    assert.equal(request.kind, "synthesis");
    assert.equal(request.companion, members[0].companion);
    hold(council, request.turn, "The well.", { sources: [dissenter] });
    const ended = publish(council, request.turn);
    assert.deepEqual([ended.status, ended.reason], ["ended", "rounds_reached"]);
    const { entries } = status(council);
    assert.equal(entries.length, 8);
    assert.deepEqual(entries.at(-1).dissents, [
      { entry: dissenter, companion: members[1].companion, text: words },
    ]);
  });

  it("gives a request the character with its marker, and no memories", () => {
    const { companion } = members[0];
    remember(0, "PRIVATEWORD is mine.");
    run("companion-profile", { companion, role: "Gardener" });
    const { request } = next(create(), { intent: "serious" });
    assert.equal(request.name, "Mira");
    assert.equal(request.character.role, "Gardener");
    assert.match(
      request.character.directive,
      /\[\[annotation:emotion=serious\]\]/,
    );
    assert.doesNotMatch(JSON.stringify(request), /PRIVATEWORD/);
  });

  it("shows a held answer only to who asks for that turn", () => {
    const council = create();
    const { turn } = next(council).request;
    const held = hold(council, turn, "HELDWORD");
    assert.deepEqual(held.turn, { turn, status: "held", reason: null });
    assert.doesNotMatch(JSON.stringify(held), /HELDWORD/);
    assert.doesNotMatch(JSON.stringify(status(council)), /HELDWORD/);
    assert.equal(status(council, { turn }).answer.text, "HELDWORD");
    restart();
    assert.equal(status(council, { turn }).answer.text, "HELDWORD");
  });

  it("needs companions, their accounts and their personas", () => {
    const [mira, otto, vera] = members;
    refuses("disclosure-not-allowed", "council-create", {
      topic: "Hm?",
      members: [mira, { ...otto, account: "account-2" }],
    });
    refuses("unknown_companion", "council-create", {
      topic: "Hm?",
      members: [mira, { ...otto, companion: "nobody" }],
    });
    refuses("invalid_params", "council-create", { topic: "Hm?", members: 1 });
    assert.equal(existsSync(join(dataDir, "councils")), false);
    const council = create();
    run("account-withdraw", mira);
    const args = { council, action: "next", personas: PERSONAS };
    refuses("disclosure-not-allowed", "council-round", args);
    refuses("persona-missing", "council-round", {
      ...args,
      companion: vera.companion,
      personas: [],
    });
    assert.equal(status(council).turns.length, 0);
  });

  it("refuses what it does not know", () => {
    const council = create();
    refuses("unknown_council", "council-status", { council: "gone" });
    refuses("invalid_params", "council-round", { council, action: "skip" });
    refuses("invalid_params", "council-round", {
      council,
      action: "publish",
      turn: "t",
      force: true,
    });
    refuses("invalid_params", "council-steer", { council, action: "say" });
    refuses("invalid_params", "council-steer", {
      council,
      action: "toString",
    });
    refuses("invalid_params", "council-status", { council, after: "gone" });
  });
});

describe("a share by command", () => {
  it("stays in the council it was given in, also after a restart", () => {
    const memory = remember(0, "The soil is sour, LIMEWORD.");
    const [first, second] = [create(), create()];
    share(first, 0, memory);
    restart();
    for (const council of [first, second]) {
      run("council-steer", { council, action: "resume" });
    }
    const { companion } = members[1];
    assert.match(next(first, { companion }).request.text, /LIMEWORD/);
    assert.doesNotMatch(next(second, { companion }).request.text, /LIMEWORD/);
    const saved = readFileSync(join(dataDir, "councils", `${second}.json`));
    assert.doesNotMatch(String(saved), /LIMEWORD/);
    refuses("unknown_grant", "council-revoke", {
      council: second,
      grant: status(first).grants[0].id,
    });
  });

  it("is of a memory in use of that companion", () => {
    const council = create();
    const memory = remember(0, "The soil is sour.");
    refuses("memory_not_in_use", "council-grant", {
      council,
      companion: members[1].companion,
      memory,
    });
    run("memory-forget", { companion: members[0].companion, memory });
    refuses("memory_not_in_use", "council-grant", {
      council,
      companion: members[0].companion,
      memory,
    });
  });

  it("tells which sessions to close when it is revoked", () => {
    const council = create();
    const grant = share(council, 0, remember(0, "The soil is sour."));
    const published = speak(council, "Sour.");
    const { turn: held } = next(council).request;
    hold(council, held, "Sour, yes.");
    const told = run("council-revoke", { council, grant });
    assert.deepEqual(told.excluded, [published]);
    assert.deepEqual(told.discarded, [held]);
    assert.deepEqual(told.fenced, [published, held]);
    restart();
    refuses("turn_discarded", "council-round", {
      council,
      action: "publish",
      turn: held,
    });
    const [, entry] = status(council).entries;
    assert.equal(entry.text, "Sour.");
    assert.equal(entry.note, "shared context later revoked");

    run("council-steer", { council, action: "resume" });
    const args = { council, entry: published, hash: entry.hash };
    refuses("invalid_params", "council-reauthorize", {
      council,
      entry: published,
    });
    run("council-reauthorize", args);
    assert.equal(status(council).entries[1].excluded, false);
    run("council-reauthorize", { council, entry: published, withdraw: true });
    assert.equal(status(council).entries[1].excluded, true);
  });

  it("ends with the memory, before an answer from it is published", () => {
    const { companion } = members[0];
    for (const [command, fields] of [
      ["memory-forget", {}],
      ["memory-correct", { text: "The soil is fine." }],
    ]) {
      const council = create();
      const memory = remember(0, "The soil is sour.");
      share(council, 0, memory);
      const { turn } = next(council).request;
      hold(council, turn, "Sour.");
      run(command, { companion, memory, ...fields });
      refuses("turn_discarded", "council-round", {
        council,
        action: "publish",
        turn,
      });
      assert.equal(status(council).grants[0].ended.cause, "forgotten");
    }
  });

  it("is asked for when an answer repeats a memory", () => {
    const council = create();
    const memory = remember(0, "Grandmother hid the key.");
    const { turn } = next(council).request;
    hold(council, turn, "Grandmother hid the key!");
    const args = { council, action: "publish", turn };
    refuses("private_words", "council-round", args);
    share(council, 0, memory);
    assert.equal(publish(council, turn).entry, turn);
  });
});

describe("the bounds by command", () => {
  it("count every turn in the budget of its companion", () => {
    const { companion } = members[0];
    run("budget-set", { companion, turns: 1 });
    const council = create();
    speak(council);
    assert.equal(run("budget-show", { companion }).used.tokens, 10);
    const second = create();
    const { paused, request } = next(second);
    assert.equal(request, undefined);
    assert.equal(paused.reason, "cap_reached");
    assert.equal(status(second).turns.length, 0);
    // The others can go on.
    const { companion: other } = members[1];
    assert.ok(next(second, { companion: other }).request);
  });

  it("pause when nobody can say what a turn used", () => {
    const { companion } = members[0];
    run("budget-set", { companion, tokens: 1000 });
    const council = create();
    assert.equal(next(council).paused.reason, "bound_missing");
    const { turn } = next(council, { maximum: { tokens: 100 } }).request;
    run("council-round", {
      council,
      action: "discard",
      turn,
      usage: { tokens: null },
    });
    const { paused } = next(council, { maximum: { tokens: 100 } });
    assert.equal(paused.reason, "usage_unknown");
  });

  it("end the council in the file, whichever command finds it", () => {
    const council = create({ limits: { minutes: 1 } });
    next(council);
    now += 60_000;
    const { councils } = run("council-status");
    assert.equal(councils[0].reason, "time_reached");
    refuses("council_ended", "council-round", {
      council,
      action: "next",
      personas: PERSONAS,
    });
    restart();
    assert.equal(status(council).reason, "time_reached");
  });
});

describe("the operator by command", () => {
  it("says, turns, pauses, resumes, changes members and ends", () => {
    const council = create();
    const steer = (action, fields) =>
      run("council-steer", { council, action, ...fields });
    steer("say", { text: "Vera first.", to: members[2].companion });
    refuses("operator_first", "council-round", {
      council,
      action: "next",
      personas: PERSONAS,
      companion: members[0].companion,
    });
    const { request } = next(council);
    assert.equal(request.companion, members[2].companion);
    steer("topic", { text: "What to plant?" });
    assert.equal(status(council).topic, "What to plant?");
    assert.equal(steer("pause").status, "paused");
    assert.equal(steer("resume").status, "running");
    const { discarded } = steer("members", { members: members.slice(0, 2) });
    assert.deepEqual(discarded, [request.turn]);
    assert.equal(steer("end").reason, "operator");
  });
});

describe("the files of the councils", () => {
  it("pause what ran, and are never written over when damaged", () => {
    const council = create();
    speak(council);
    const before = status(council).entries;
    restart();
    assert.deepEqual(
      [status(council).status, status(council).reason],
      ["paused", "restarted"],
    );
    assert.deepEqual(status(council).entries, before);
    refuses("council_paused", "council-round", {
      council,
      action: "next",
      personas: PERSONAS,
    });
    const file = join(dataDir, "councils", `${council}.json`);
    const saved = readFileSync(file, "utf8");
    writeFileSync(`${file}.tmp`, "{");
    restart();
    assert.deepEqual(readdirSync(join(dataDir, "councils")), [
      `${council}.json`,
    ]);
    const spoiled = saved.replace("Yes.", "No.");
    writeFileSync(file, spoiled);
    assert.throws(restart, { code: "store_damaged" });
    assert.equal(readFileSync(file, "utf8"), spoiled);
    writeFileSync(file, saved.replace('"version":1', '"version":2'));
    assert.throws(restart, { code: "newer_version" });
  });
});

describe("a council over stdio", () => {
  it("goes on with the saved state and names a refusal by its code", async () => {
    let host = await TestHost.start(PLUGIN, dataDir);
    try {
      const topic = "Куда посадить яблоню?";
      const { council } = await host.command("council-create", {
        topic,
        members,
      });
      const args = { council, action: "next", personas: PERSONAS };
      const { request } = await host.command("council-round", args);
      assert.match(request.text, /яблоню/);
      assert.equal(await host.stop(), 0);
      host = await TestHost.start(PLUGIN, dataDir);
      assert.equal(
        await host.refusedCommand("council-round", args),
        "council_paused",
      );
      await host.command("council-steer", { council, action: "resume" });
      const again = await host.command("council-round", args);
      assert.notEqual(again.request.turn, request.turn);
      assert.equal(await host.stop(), 0);
      assert.doesNotMatch(host.stderr, /яблоню/);
    } finally {
      host.process.kill();
    }
  });
});

it("audit_c15_regression", () => {
  const ids = Array.from({ length: 14 }, () => create({ topic: "葉".repeat(3950) }));
  const first = run("council-status");
  assert.ok(first.more && first.nextAfter);
  const last = run("council-status", { after: first.nextAfter });
  assert.equal(last.more, false);
  assert.deepEqual([...first.councils, ...last.councils].map((one) => one.council), ids.reverse());
});

it("audit_c15_control", () => {
  create();
  refuses("invalid_params", "council-status", { after: "missing" });
  refuses("invalid_params", "council-status", { turn: "missing" });
  assert.equal(run("council-status").nextAfter, undefined);
});
