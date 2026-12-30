// Starts the real backend and talks to it over stdio as the app's host does.
// Every chat, persona, provider and account here is invented.
//
// Run: node --test backend/index.test.mjs

import assert from "node:assert/strict";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { TestHost } from "../build/test-host.mjs";
import { COMMAND_IDS } from "./commands.mjs";
import { HOST_COMMAND_IDS } from "./outreach.mjs";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const TEMPORARY = mkdtempSync(join(tmpdir(), "companions-backend-"));
after(() => rmSync(TEMPORARY, { recursive: true, force: true }));

const CHAT = "chat-1";
const PERSONAS = [
  { locator: "persona-mira", name: "Mira", instructions: "You are Mira." },
  { locator: "persona-otto", name: "Otto", instructions: "You are Otto." },
];
const ACCOUNT = { provider: "provider-a", account: "account-1" };
const PREVIEW = { personas: PERSONAS, ...ACCOUNT };

const turn = (ordinal, question, reply, revision = 1) => ({
  lineage: CHAT,
  turn: `turn-${ordinal}`,
  ordinal,
  startedAt: 1766577600000 + ordinal,
  outcome: "completed",
  messages: [
    { id: `q${ordinal}`, author: "operator", revision, text: question },
    { id: `a${ordinal}`, author: "companion", revision, text: reply },
  ],
});

let dataDir;
let hosts;
beforeEach(() => {
  dataDir = join(mkdtempSync(join(TEMPORARY, "root-")), "gen-1");
  hosts = [];
});
afterEach(() => {
  for (const host of hosts) host.process.kill();
});

async function start(settings) {
  const host = await TestHost.start(PLUGIN, dataDir, settings);
  host.chats.add(CHAT);
  hosts.push(host);
  return host;
}

/** A companion with a persona, an account and the chat. */
async function bind(host) {
  const { companion } = await host.command("companion-create", {
    name: "Mira",
  });
  await host.command(
    "companion-bind",
    {
      companion,
      persona: "persona-mira",
      personas: PERSONAS,
      bindChat: true,
    },
    CHAT,
  );
  await host.command("account-allow", ACCOUNT, CHAT);
  await host.settled();
  return companion;
}

const preview = (host) => host.command("context-preview", PREVIEW, CHAT);
const turnsOf = async (host) =>
  (await host.command("companion-list")).companions[0].turns;

describe("a companion over stdio", () => {
  it("records, remembers, corrects and forgets, also after a restart", async () => {
    let host = await start();
    const companion = await bind(host);
    const cat = turn(1, "My cat is called Murka.", "Murka is a fine name!");
    await host.endTurn(CHAT, cat);
    await host.endTurn(CHAT, turn(2, "It rains today.", "Take an umbrella."));

    let context = await preview(host);
    assert.equal(context.companion, companion);
    assert.equal(context.items.length, 4);
    const { source } = context.items[0];
    const { memory } = await host.command(
      "memory-remember",
      { text: "The cat is called Murka.", sources: [source] },
      CHAT,
    );
    assert.match((await preview(host)).text, /The cat is called Murka/);

    const corrected = await host.command(
      "memory-correct",
      { memory, text: "The cat is called Barsik." },
      CHAT,
    );
    context = await preview(host);
    assert.match(context.text, /Barsik/);
    assert.match(context.text, /umbrella/);
    assert.doesNotMatch(context.text, /Murka/);

    assert.equal(await host.stop(), 0);
    host = await start();
    // The whole chat is replayed. It undoes nothing and doubles nothing.
    await host.endTurn(CHAT, cat);
    await host.endTurn(CHAT, turn(2, "It rains today.", "Take an umbrella."));
    assert.equal(await turnsOf(host), 2);
    assert.equal((await preview(host)).text, context.text);

    await host.command("memory-forget", { memory: corrected.memory }, CHAT);
    assert.equal(await host.stop(), 0);
    host = await start();
    context = await preview(host);
    assert.doesNotMatch(context.text, /Barsik|Murka/);
    assert.match(context.text, /umbrella/);
    const { memories } = await host.command("memory-inspect", {}, CHAT);
    assert.deepEqual(
      memories.map(({ text, status }) => [text, status]),
      [
        ["The cat is called Murka.", "revoked"],
        ["The cat is called Barsik.", "revoked"],
      ],
    );
    assert.equal(await host.stop(), 0);
    assert.deepEqual(readdirSync(dataDir).sort(), [
      "companions.json",
      "histories",
    ]);
    assert.deepEqual(readdirSync(join(dataDir, "histories")), [
      `${companion}.json`,
    ]);
  });

  it("records a turn once, however often its end is told", async () => {
    const host = await start();
    const companion = await bind(host);
    const file = join(dataDir, "histories", `${companion}.json`);
    const said = turn(1, "Hello", "Hi");
    await host.endTurn(CHAT, said);
    const saved = readFileSync(file, "utf8");
    await Promise.all([host.endTurn(CHAT, said), host.endTurn(CHAT, said)]);
    host.turns.set(said.turn, said);
    host.event("feed.state", CHAT, { lastEnded: { turn: said.turn } });
    await host.settled();
    assert.equal(await turnsOf(host), 1);
    assert.equal(readFileSync(file, "utf8"), saved);
  });

  it("follows an edit and a removal in the chat", async () => {
    const host = await start();
    await bind(host);
    await host.endTurn(CHAT, turn(1, "I live in Oslo.", "Noted."));
    const { items } = await preview(host);
    await host.command(
      "memory-remember",
      { text: "Lives in the north.", sources: [items[0].source] },
      CHAT,
    );
    const edited = turn(1, "I live in Rome.", "Noted.", 2);
    host.turns.set(edited.turn, edited);
    host.event("history.changed", CHAT, { turn: edited.turn });
    await host.settled();
    const context = await preview(host);
    assert.match(context.text, /Rome/);
    assert.doesNotMatch(context.text, /Oslo|north/);
    const { memories } = await host.command("memory-inspect", {}, CHAT);
    assert.equal(memories[0].status, "stale");
    const call = (name, args) => host.command("memory-" + name, args, CHAT);
    const { memory } = await call("remember", { text: "Keep this." });
    const stale = await call("inspect", { status: "stale", query: "NortH" });
    assert.deepEqual(stale.memories, memories);
    assert.deepEqual((await call("forget", { pruneStale: true })).forgotten, [
      memories[0].id,
    ]);
    const active = await call("inspect", { status: "active" });
    assert.deepEqual(
      active.memories.map((one) => one.id),
      [memory],
    );
    assert.equal(
      (await call("inspect", { status: "revoked" })).memories.length,
      1,
    );
  });

  it("points at messages that still say what was forgotten", async () => {
    const host = await start();
    await bind(host);
    const reply = "As you said: the cat is called Murka!";
    await host.endTurn(CHAT, turn(1, "Hello", reply));
    const { memory } = await host.command(
      "memory-remember",
      { text: "The cat is called Murka." },
      CHAT,
    );
    const place = { lineage: CHAT, turn: "turn-1", messageId: "a1" };
    const { stillSaid } = await host.command("memory-forget", { memory }, CHAT);
    assert.deepEqual(stillSaid, [place]);
    await host.command("memory-forget", { messages: stillSaid }, CHAT);
    assert.doesNotMatch((await preview(host)).text, /Murka/);
  });
});

describe("autonomy over stdio", () => {
  const ASK = { personas: PERSONAS, ...ACCOUNT };
  const RESULT = {
    summaries: ["The operator has a cat."],
    drift: [{ trait: "warmth", step: 5 }],
  };
  const warmth = async (host) =>
    (await host.command("trait-show", {}, CHAT)).traits[0].score;
  /** A window of local time around now, or one that is hours away. */
  const quietHours = (isNow) => {
    const time = (hours) => {
      const date = new Date(Date.now() + hours * 3_600_000);
      return date.toTimeString().slice(0, 5);
    };
    return isNow
      ? { start: time(-2), end: time(2) }
      : { start: time(6), end: time(8) };
  };

  it("keeps the profile and tells it with the context", async () => {
    let host = await start();
    const companion = await bind(host);
    const profile = {
      role: "A patient guide",
      style: "Short and plain.",
      boundaries: ["No medical advice."],
    };
    await host.command("companion-profile", profile, CHAT);
    await host.command("trait-set", { trait: "warmth", score: 60 }, CHAT);
    assert.equal(await host.stop(), 0);
    host = await start();
    assert.deepEqual(await host.command("companion-profile", {}, CHAT), {
      companion,
      name: "Mira",
      prompt: "",
      timeAware: false,
      returnAfterMinutes: 360,
      starters: [],
      returners: [],
      goals: [],
      ...profile,
    });
    const { character } = await preview(host);
    assert.equal(character.role, profile.role);
    assert.deepEqual(character.traits[0], { trait: "warmth", score: 60 });
    assert.equal(character.intent.intent, "warm");
    assert.match(character.directive, /\[\[annotation:emotion=warm\]\]/);
    const asked = await host.command("intent-select", { intent: "sad" }, CHAT);
    assert.deepEqual(asked, {
      companion,
      type: "emotional-intent",
      version: 1,
      intent: "sad",
      basis: { cause: "requested" },
    });
    await host.command("trait-reset", { trait: "warmth" }, CHAT);
    assert.equal(await warmth(host), 0);
    assert.equal(
      await host.refusedCommand(
        "companion-profile",
        { style: "password: hunter2-synthetic" },
        CHAT,
      ),
      "secret",
    );
  });

  it("sleeps over restarts, and forgetting takes the trait back", async () => {
    let host = await start();
    await bind(host);
    await host.endTurn(CHAT, turn(1, "My cat is called Murka.", "Nice."));
    const { run } = await host.command("sleep-start", {}, CHAT);
    const { attempt, items } = await host.command("sleep-next", ASK, CHAT);
    assert.deepEqual(items[0], {
      author: "operator",
      text: "My cat is called Murka.",
    });
    assert.equal(await host.stop(), 0);
    host = await start();
    const done = { attempt, result: RESULT, usage: { tokens: 700 } };
    const { phase } = await host.command("sleep-finish", done, CHAT);
    assert.equal(phase, "ready");
    assert.equal(await host.stop(), 0);
    host = await start();
    const { report } = await host.command("sleep-commit", { run: (await host.command("sleep-show", {}, CHAT)).run.run }, CHAT);
    assert.equal(report.run, run.run);
    assert.equal(report.outcome, "committed");
    assert.equal(report.memories.length, 1);
    assert.equal(await warmth(host), 5);
    assert.match((await preview(host)).text, /has a cat/);
    const { used } = await host.command("budget-show", {}, CHAT);
    assert.deepEqual(used, { turns: 1, tokens: 700, costMicroUsd: null });

    const messages = [{ lineage: CHAT, turn: "turn-1", messageId: "q1" }];
    await host.command("memory-forget", { messages }, CHAT);
    assert.equal(await warmth(host), 0);
    assert.doesNotMatch((await preview(host)).text, /cat/);
  });

  it("undoes a sleep and keeps the conversation", async () => {
    const host = await start();
    await bind(host);
    await host.endTurn(CHAT, turn(1, "My cat is called Murka.", "Nice."));
    const before = (await preview(host)).text;
    const { run } = await host.command("sleep-start", {}, CHAT);
    const { attempt } = await host.command("sleep-next", ASK, CHAT);
    const done = { attempt, result: RESULT, usage: {} };
    await host.command("sleep-finish", done, CHAT);
    await host.command("sleep-commit", { run: (await host.command("sleep-show", {}, CHAT)).run.run }, CHAT);
    await host.command("sleep-undo", { run: run.run }, CHAT);
    assert.equal((await preview(host)).text, before);
    assert.equal(await warmth(host), 0);
    const { reports } = await host.command("sleep-show", {}, CHAT);
    assert.ok(reports[0].undoneAt > 0);
    const { memories } = await host.command("memory-inspect", {}, CHAT);
    assert.equal(memories[0].status, "archived");
  });

  it("commits nothing of a memory that was revoked while it slept", async () => {
    const host = await start();
    await bind(host);
    await host.endTurn(CHAT, turn(1, "It rains.", "Yes."));
    const { memory } = await host.command(
      "memory-remember",
      { text: "Has a cat." },
      CHAT,
    );
    await host.command("sleep-start", {}, CHAT);
    const { attempt } = await host.command("sleep-next", ASK, CHAT);
    const done = { attempt, result: RESULT, usage: { tokens: 1 } };
    await host.command("sleep-finish", done, CHAT);
    await host.command("memory-forget", { memory }, CHAT);
    const { report } = await host.command("sleep-commit", { run: (await host.command("sleep-show", {}, CHAT)).run.run }, CHAT);
    assert.equal(report.outcome, "refused");
    assert.equal(report.changed, 1);
    assert.doesNotMatch((await preview(host)).text, /cat/);
    assert.equal(await warmth(host), 0);
    const { phase } = await host.command("sleep-show", {}, CHAT);
    assert.equal(phase, "awake");
  });

  it("gives a batch only to an account that may have the context", async () => {
    const host = await start();
    await bind(host);
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    await host.command("sleep-start", {}, CHAT);
    const other = { ...ASK, account: "account-2" };
    assert.equal(
      await host.refusedCommand("sleep-next", other, CHAT),
      "disclosure_not_allowed",
    );
    const { used } = await host.command("budget-show", {}, CHAT);
    assert.equal(used.turns, 0);
  });

  it("pauses autonomous work by name and never the operator's chat", async () => {
    const host = await start();
    await bind(host);
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    await host.command("sleep-start", {}, CHAT);
    const pausedBy = async (limits, maximum) => {
      await host.command("budget-set", limits, CHAT);
      const args = { ...ASK, maximum };
      return (await host.command("sleep-next", args, CHAT)).paused;
    };
    const quiet = await pausedBy({ quietHours: quietHours(true) });
    assert.equal(quiet.reason, "quiet_hours");
    assert.ok(quiet.until > Date.now());
    const capped = await pausedBy({ quietHours: null, tokens: 100 });
    assert.deepEqual(capped, {
      reason: "bound_missing",
      metric: "tokens",
      until: null,
    });
    const full = await pausedBy({ turns: 0 }, { tokens: 50 });
    assert.equal(full.reason, "cap_reached");
    // The chat goes on under every one of them.
    await host.endTurn(CHAT, turn(2, "Still there?", "Yes."));
    assert.equal(await turnsOf(host), 2);
    assert.match((await preview(host)).text, /Still there/);

    await host.command("budget-set", { turns: 5 }, CHAT);
    const args = { ...ASK, maximum: { tokens: 50 } };
    const { attempt } = await host.command("sleep-next", args, CHAT);
    const done = { attempt, result: { summaries: [] }, usage: {} };
    await host.command("sleep-finish", done, CHAT);
    let budget = await host.command("budget-show", {}, CHAT);
    assert.equal(budget.paused.reason, "usage_unknown");
    const usage = { tokens: 40 };
    budget = await host.command("budget-settle", { attempt, usage }, CHAT);
    assert.equal(budget.paused.reason, "bound_missing");
    assert.equal(budget.paused.metric, "tokens");
    assert.equal(budget.used.tokens, 40);
  });

  it("speaks first only when it is on, due and not stopped", async () => {
    let host = await start();
    const companion = await bind(host);
    const claim = () => host.command("initiative-claim", {}, CHAT);
    const pause = async () => (await claim()).paused?.reason;
    await host.command("budget-set", { quietHours: quietHours(false) }, CHAT);
    assert.equal(await pause(), "initiative_off");
    const { next } = await host.command(
      "initiative-set",
      { enabled: true, everyMinutes: 15 },
      CHAT,
    );
    assert.ok(next > Date.now());
    assert.equal(await pause(), "not_due");

    // Turned on a day ago, as far as the file knows.
    const file = join(dataDir, "autonomy", `${companion}.json`);
    const age = async () => {
      assert.equal(await host.stop(), 0);
      const saved = JSON.parse(readFileSync(file, "utf8"));
      saved.initiative.enabledAt -= 86_400_000;
      if (saved.initiative.lastAt) saved.initiative.lastAt -= 86_400_000;
      if (saved.initiative.stoppedAt) saved.initiative.stoppedAt -= 7_200_000;
      writeFileSync(file, JSON.stringify(saved));
      host = await start();
    };
    await age();
    const claimed = await claim();
    assert.equal(claimed.chat, CHAT);
    assert.equal(claimed.intent.type, "emotional-intent");
    assert.equal(await pause(), "not_due");

    // A Stop in the chat, then a turn without the operator, then their message.
    host.event("turn.stopping", CHAT, { turn: "turn-1" });
    await host.settled();
    await age();
    assert.equal(await pause(), "operator_stop");
    const now = Date.now();
    const own = turn(1, "Hm", "Hello?");
    own.messages.shift();
    await host.endTurn(CHAT, { ...own, startedAt: now - 3_600_000 });
    assert.equal(await pause(), "operator_stop");
    const reply = { ...turn(2, "Hi", "Hi"), startedAt: now - 3_000_000 };
    await host.endTurn(CHAT, reply);
    assert.equal(await pause(), undefined);
    const { stopped } = await host.command("initiative-stop", {}, CHAT);
    assert.equal(stopped, true);
    assert.equal(await pause(), "operator_stop");
  });

  it("does not take a replayed Stop for a new one", async () => {
    const host = await start();
    await bind(host);
    host.event("turn.stopping", CHAT, { turn: "turn-1", replay: true });
    await host.settled();
    const show = () => host.command("initiative-show", {}, CHAT);
    assert.equal((await show()).stopped, false);
    const cut = { ...turn(1, "Hello", "Hi"), outcome: "cancelled" };
    await host.endTurn(CHAT, cut);
    assert.equal((await show()).stopped, true);
    await host.endTurn(CHAT, turn(2, "Go on", "Yes"));
    assert.equal((await show()).stopped, false);
  });
});

describe("refusals", () => {
  it("keeps secrets out of memories, names and contexts", async () => {
    const host = await start();
    await bind(host);
    const secret = "password: hunter2-synthetic";
    const remember = { text: `The router ${secret}` };
    const refused = await host.request("command.invoke", {
      command: "memory-remember",
      args: remember,
      chat: CHAT,
    });
    assert.equal(refused.error.data.code, "secret");
    assert.doesNotMatch(JSON.stringify(refused), /hunter2/);
    assert.equal(
      await host.refusedCommand("companion-create", { name: secret }),
      "secret",
    );
    await host.endTurn(CHAT, turn(1, `Mind the ${secret}`, "I will."));
    const context = await preview(host);
    assert.doesNotMatch(JSON.stringify(context), /hunter2/);
    assert.match(context.text, /I will/);
    assert.deepEqual(context.withheld, [
      { lineage: CHAT, turn: "turn-1", messageId: "q1", secret: "password" },
    ]);
    assert.doesNotMatch(host.stderr, /hunter2/);
  });

  it("refuses evidence that was revoked and memories nobody has", async () => {
    const host = await start();
    await bind(host);
    await host.endTurn(CHAT, turn(1, "My cat is called Murka.", "Nice."));
    const { source } = (await preview(host)).items[0];
    const messages = [{ lineage: CHAT, turn: "turn-1", messageId: "q1" }];
    await host.command("memory-forget", { messages }, CHAT);
    const again = { text: "The cat is called Murka.", sources: [source] };
    assert.equal(
      await host.refusedCommand("memory-remember", again, CHAT),
      "unknown_passage",
    );
    for (const [command, args] of [
      ["memory-forget", { memory: "m0" }],
      ["memory-correct", { memory: "m0", text: "Anything" }],
    ]) {
      assert.equal(
        await host.refusedCommand(command, args, CHAT),
        "unknown_memory",
      );
    }
  });

  it("gives no context without the persona and the account", async () => {
    const host = await start();
    await bind(host);
    const refused = (args) =>
      host.refusedCommand("context-preview", { ...PREVIEW, ...args }, CHAT);
    assert.equal(
      await refused({ account: "account-2" }),
      "disclosure_not_allowed",
    );
    assert.equal(await refused({ personas: [] }), "persona_missing");
    const changed = [{ ...PERSONAS[0], instructions: "You are not Mira." }];
    assert.equal(await refused({ personas: changed }), "persona_changed");
    assert.equal(await refused({ contextBytes: 192001 }), "invalid_params");
    await host.command("account-withdraw", ACCOUNT, CHAT);
    assert.equal(await refused({}), "disclosure_not_allowed");
  });

  it("binds a chat to one companion until it is released", async () => {
    const host = await start();
    await bind(host);
    const { companion } = await host.command("companion-create", {
      name: "Otto",
    });
    const bindOtto = ["companion-bind", { companion }, CHAT];
    assert.equal(await host.refusedCommand(...bindOtto), "chat_taken");
    await host.command("companion-unbind", { release: "chat" }, CHAT);
    await host.until(({ method }) => method === "chat.unsubscribe");
    await host.command(...bindOtto);
    assert.equal(
      await host.refusedCommand("memory-inspect", {}, "chat-2"),
      "companion_required",
    );
    assert.equal(
      await host.refusedCommand("memory-inspect", { companion: "nobody" }),
      "unknown_companion",
    );
  });

  it("refuses what it does not know, by the codes of JSON-RPC", async () => {
    const host = await start();
    const { error } = await host.request("unrecognized", {});
    assert.equal(error.code, -32601);
    const wrong = await host.request("command.invoke", {
      command: "companion-create",
      args: { name: "Mira", nmae: "Mira" },
    });
    assert.equal(wrong.error.code, -32602);
    assert.equal(wrong.error.data.argument, "nmae");
    assert.equal(await host.refusedCommand("toString"), "unknown_command");
    host.process.stdin.write("not json\n[]\n\n");
    host.write({ jsonrpc: "2.0", method: "$/cancel", params: { id: 1 } });
    assert.deepEqual(await host.call("ping"), { active: true });
  });
});

describe("a command without an open chat", () => {
  // The app leaves the chat out. An older one can send an empty one.
  for (const [title, place] of [
    ["left out", {}],
    ["empty", { chat: "" }],
  ]) {
    const invoke = (host, command, args) =>
      host.call("command.invoke", { command, args, ...place });
    const refused = (host, command, args) =>
      host.request("command.invoke", { command, args, ...place });

    it(`works on all companions and on a named one: ${title}`, async () => {
      const host = await start();
      assert.deepEqual(await invoke(host, "companion-list"), {
        items: [],
        companions: [],
      });
      const { companion } = await invoke(host, "companion-create", {
        name: "Mira",
      });
      const profile = await invoke(host, "companion-profile", {
        companion: "Mira",
        role: "A patient guide",
      });
      assert.equal(profile.companion, companion);
      assert.equal(profile.role, "A patient guide");
      const { memory } = await invoke(host, "memory-remember", {
        companion,
        text: "Likes tea.",
      });
      const { memories } = await invoke(host, "memory-inspect", { companion });
      assert.deepEqual(
        memories.map(({ id, text }) => [id, text]),
        [[memory, "Likes tea."]],
      );
      await invoke(host, "account-allow", { companion, ...ACCOUNT });
      const { items, companions } = await invoke(host, "companion-list");
      assert.equal(items.length, 1);
      assert.equal(items[0].subtitle, "A patient guide");
      assert.equal(companions[0].memoryCount, 1);
      assert.equal(companions[0].accounts.length, 1);
      assert.equal(items[0].chatId, null);
      await host.settled();
      assert.deepEqual(host.calls, []);
    });

    it(`is refused in words when it needs the chat: ${title}`, async () => {
      const host = await start();
      const { companion } = await invoke(host, "companion-create", {
        name: "Mira",
      });
      for (const args of [{ companion }, { companion, bindChat: true }]) {
        const { error } = await refused(host, "companion-bind", args);
        assert.equal(error.data.code, "invalid_params");
        assert.equal(error.data.argument, "bindChat");
        assert.match(error.message, /No chat is open/);
      }
      const codeOf = async (...asked) =>
        (await refused(host, ...asked)).error.data.code;
      assert.equal(await codeOf("companion-profile"), "companion_required");
      assert.equal(
        await codeOf("companion-unbind", { release: "chat" }),
        "chat_unbound",
      );
      const { error } = await host.request("command.invoke", {
        command: "enabled",
        on: true,
        ...place,
      });
      assert.equal(error.data.code, "invalid_params");
      assert.equal(error.data.field, "chat");
      const { items, companions } = await invoke(host, "companion-list");
      assert.equal(items[0].chatId, null);
    });
  }

  it("still refuses a chat that is no text", async () => {
    const host = await start();
    for (const chat of [null, 1, {}]) {
      assert.equal(
        await host.refusal("command.invoke", {
          command: "companion-list",
          chat,
        }),
        "invalid_params",
      );
    }
  });

  it("leads to a chat of the companion once one is started", async () => {
    const host = await start();
    const { companion } = await host.command("companion-create", {
      name: "Mira",
    });
    await host.call("command.invoke", {
      command: "enabled",
      chat: CHAT,
      on: true,
    });
    // The operator can press the button twice.
    for (const _ of [1, 2]) {
      assert.deepEqual(
        await host.command(
          "companion-bind",
          { companion, bindChat: true },
          CHAT,
        ),
        { companion, persona: null, inThisChat: true },
      );
    }
    await host.settled();
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    const { items } = await host.command("companion-list");
    assert.equal(items[0].chatId, CHAT);
    assert.equal(items[0].count, 2);
  });
});

describe("the host's own protocol", () => {
  const statuses = (host) =>
    host.calls
      .filter(({ method }) => method === "ui.setState")
      .map(({ params }) => params);
  const status = (visible, text, tone = "neutral") => ({
    contribution: "status",
    chat: CHAT,
    visible,
    text,
    tone,
  });
  const count = (host, wanted) =>
    host.calls.filter(({ method }) => method === wanted).length;
  const toggle = (host, on, chat = CHAT) =>
    host.call("command.invoke", { command: "enabled", chat, on });

  it("goes through the supervisor's handshake, a chat and the end", async () => {
    const host = new TestHost(PLUGIN);
    hosts.push(host);
    host.chats.add(CHAT);
    const hello = {
      hostApi: "1.0",
      dataDir,
      cacheDir: join(TEMPORARY, "cache"),
      settings: { contextBytes: 64000 },
    };
    assert.deepEqual(await host.call("initialize", hello), {
      id: "companions",
      version: "0.5.4",
      hostApi: "^1.5",
    });
    assert.deepEqual(await host.call("activate", {}), { active: true });
    assert.deepEqual(await host.call("ping", {}), { active: true });
    await bind(host);
    for (let n = 1; n <= 9; n += 1) {
      const said = turn(n, `Question ${n} ${"x".repeat(200)}`, "Yes");
      host.turns.set(said.turn, said);
      host.event("turn.ended", CHAT, {
        turn: said.turn,
        outcome: "completed",
        replay: false,
      });
    }
    await host.settled();
    assert.equal(await turnsOf(host), 9);
    assert.equal((await preview(host)).omitted.exchanges, 0);
    host.notify("settings.changed", { key: "contextBytes", value: 1000 });
    assert.ok((await preview(host)).omitted.exchanges > 0);
    assert.deepEqual(statuses(host), [status(true, "Mira")]);

    assert.equal(await toggle(host, false), null);
    await host.settled();
    assert.equal(host.calls.at(-1).method, "chat.unsubscribe");
    assert.deepEqual(statuses(host).at(-1), status(false, ""));
    assert.equal(await toggle(host, true), null);
    await host.settled();
    assert.deepEqual(statuses(host).at(-1), status(true, "Mira"));
    assert.equal(count(host, "chat.subscribe"), 2);

    assert.equal(await host.stop(), 0);
    assert.deepEqual(readdirSync(dataDir).sort(), [
      "companions.json",
      "histories",
    ]);
    assert.equal(host.stderr, "");
  });

  it("lets activate name another folder and other settings", async () => {
    const host = new TestHost(PLUGIN);
    hosts.push(host);
    const settings = { contextBytes: 10 };
    await host.call("initialize", { dataDir: "relative", settings });
    assert.equal(await host.refusal("activate", {}), "invalid_params");
    const other = { dataDir, settings: { contextBytes: 2000 } };
    await host.call("activate", other);
    assert.deepEqual(readdirSync(dataDir), ["histories"]);
  });

  it("answers no notice and passes over the kinds it has no use for", async () => {
    const host = await start();
    await bind(host);
    const before = host.calls.length;
    const at = { turn: "turn-1", message: "m1", segment: 0, replay: false };
    for (const kind of [
      "turn.started",
      "segment.open",
      "text.delta",
      "segment.closed",
      "turn.stopping",
      "feed.gap",
      "feed.reset",
      "no.such.kind",
      "toString",
    ]) {
      host.event(kind, CHAT, at);
    }
    host.event("feed.state", CHAT, { turn: null });
    await host.settled();
    assert.equal(host.calls.length, before);
    assert.equal(host.stderr, "");
    // What does not fit is noted, and the next event is still served.
    host.event("turn.ended", CHAT);
    host.notify("chat.event", { chat: CHAT });
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    assert.equal(await turnsOf(host), 1);
  });

  it("opens the feed of a chat that is switched on, bound or not", async () => {
    const host = await start();
    // The supervisor carries out no call before it has its own answer.
    const { promise, resolve } = Promise.withResolvers();
    host.gate = promise;
    assert.equal(await toggle(host, true), null);
    await host.until(({ method }) => method === "chat.subscribe");
    host.gate = null;
    resolve();
    await toggle(host, true);
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    assert.deepEqual(host.calls, [
      { method: "chat.subscribe", params: { chat: CHAT } },
    ]);
    await bind(host);
    assert.deepEqual(statuses(host), [status(true, "Mira")]);
    await host.endTurn(CHAT, turn(2, "Hello again", "Hi"));
    assert.equal(await turnsOf(host), 1);
    assert.equal(count(host, "chat.subscribe"), 1);
  });

  it("stays away from a chat that is switched off", async () => {
    const host = await start();
    await bind(host);
    const { promise, resolve } = Promise.withResolvers();
    host.gate = promise;
    host.turns.set("turn-1", turn(1, "Hello", "Hi"));
    host.event("turn.ended", CHAT, { turn: "turn-1" });
    await host.until(({ method }) => method === "chat.readTurn");
    await toggle(host, false);
    host.gate = null;
    resolve();
    host.event("turn.ended", CHAT, { turn: "turn-1" });
    await host.settled();
    assert.equal(await turnsOf(host), 0);
    assert.equal(count(host, "chat.readTurn"), 1);
    assert.equal(count(host, "chat.subscribe"), 1);
    assert.equal(count(host, "chat.unsubscribe"), 1);
    assert.deepEqual(statuses(host).at(-1), status(false, ""));
  });

  it("ignores the late answer to a feed that was given up", async () => {
    const host = await start();
    await bind(host);
    await toggle(host, false);
    await host.settled();
    const shown = statuses(host).length;
    const { promise, resolve } = Promise.withResolvers();
    host.gate = promise;
    await toggle(host, true);
    await toggle(host, false);
    host.gate = null;
    resolve();
    await host.settled();
    assert.deepEqual(statuses(host).at(-1), status(false, ""));
    assert.ok(statuses(host).length <= shown + 2);
  });

  it("refuses a switch without its chat or its position", async () => {
    const host = await start();
    for (const params of [{ on: true }, { chat: CHAT }, { chat: CHAT, on: 1 }])
      assert.equal(
        await host.refusal("command.invoke", { command: "enabled", ...params }),
        "invalid_params",
      );
    await host.settled();
    assert.deepEqual(host.calls, []);
  });
});

describe("the life of the process", () => {
  it("serves nothing before it is active", async () => {
    const host = new TestHost(PLUGIN);
    hosts.push(host);
    assert.equal(
      await host.refusal("activate", { dataDir }),
      "not_initialized",
    );
    assert.deepEqual(await host.call("initialize"), {
      id: "companions",
      version: "0.5.4",
      hostApi: "^1.5",
    });
    assert.deepEqual(await host.call("ping"), { active: false });
    assert.equal(await host.refusedCommand("companion-list"), "not_active");
    assert.equal(await host.refusal("activate", {}), "invalid_params");
    for (const [folder, code] of [
      ["relative", "invalid_data_dir"],
      [join(PLUGIN, "data"), "data_dir_in_package"],
    ]) {
      assert.equal(await host.refusal("activate", { dataDir: folder }), code);
    }
    await host.call("activate", { dataDir });
    assert.equal(await host.refusal("activate", { dataDir }), "already_active");
    assert.equal(await host.stop(), 0);
  });

  it("ends when the host is gone", async () => {
    const host = await start();
    host.process.stdin.end();
    assert.equal((await host.exit)[0], 0);
  });

  it("uses the settings it is given and refuses others", async () => {
    const host = await start({ contextBytes: 1000 });
    await bind(host);
    for (let n = 1; n <= 9; n += 1) {
      await host.endTurn(
        CHAT,
        turn(n, `Question ${n} ${"x".repeat(200)}`, "Yes"),
      );
    }
    const small = await preview(host);
    assert.ok(Buffer.byteLength(small.text) <= 1000);
    assert.ok(small.omitted.exchanges > 0);
    const change = { key: "contextBytes", value: 64000 };
    host.notify("settings.changed", change);
    assert.equal((await preview(host)).omitted.exchanges, 0);
    for (const bad of [
      { ...change, value: 10 },
      { ...change, value: null },
      { key: "contextBytes" },
      { key: "contextBites", value: 2000 },
      { settings: { contextBytes: 2000 } },
      {},
    ]) {
      // The host sends no id with it. With one, the refusal can be read.
      assert.equal(
        await host.refusal("settings.changed", bad),
        "invalid_params",
      );
    }
    assert.equal((await preview(host)).omitted.exchanges, 0);
  });

  it("drops a turn that was being read when its chat was switched off", async () => {
    const host = await start();
    await bind(host);
    const { promise, resolve } = Promise.withResolvers();
    host.gate = promise;
    host.turns.set("turn-1", turn(1, "Hello", "Hi"));
    host.event("turn.ended", CHAT, { turn: "turn-1" });
    await host.until(({ method }) => method === "chat.readTurn");
    host.notify("chat.revoked", { chat: CHAT });
    await host.call("ping");
    resolve();
    host.chats.delete(CHAT);
    await host.settled();
    assert.equal(await turnsOf(host), 0);
    // Switched on again, it goes on with the same companion.
    host.gate = null;
    host.chats.add(CHAT);
    await host.settled(); // Wait for a new subscription after revocation.
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    assert.equal(await turnsOf(host), 1);
  });

  it("opens the feed of its chats again after a restart", async () => {
    let host = await start();
    await bind(host);
    await host.stop();
    host = await start();
    host.chats.delete(CHAT);
    await host.settled();
    host.chats.add(CHAT);
    await host.call("ping");
    await host.until(
      ({ method, params }) =>
        method === "ui.setState" && params.text === "Mira",
    );
  });

  it("shows in the chat that a turn could not be saved", async () => {
    const host = await start();
    await bind(host);
    host.event("turn.ended", CHAT, { turn: "gone" });
    const { params } = await host.until(
      ({ params: { tone } }) => tone === "error",
    );
    assert.equal(params.contribution, "status");
    assert.equal(params.text, "The companion could not save the last turn");
    // The host's word goes to whoever runs the plugin by hand.
    assert.match(host.stderr, /not_available/);
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    assert.equal(host.calls.at(-1).params.tone, "neutral");
  });

  it("saves an annotated reply and still refuses other unknown fields", async () => {
    const host = await start();
    const companion = await bind(host);
    const said = turn(1, "Hello", "Hi");
    const withReply = (extra) => ({
      ...said,
      messages: [said.messages[0], { ...said.messages[1], ...extra }],
    });
    // A status that did not change is not sent again.
    const status = () =>
      host.calls.findLast(({ method }) => method === "ui.setState").params;

    const annotations = [{ key: "emotion", value: "warm" }];
    await host.endTurn(CHAT, withReply({ annotations }));
    assert.equal(status().text, "Mira");
    assert.equal(await turnsOf(host), 1);
    assert.equal((await preview(host)).items.length, 2);
    const file = join(dataDir, "histories", `${companion}.json`);
    assert.doesNotMatch(readFileSync(file, "utf8"), /annotations|emotion/);

    await host.endTurn(CHAT, withReply({ mood: "warm" }));
    assert.equal(status().text, "The companion could not save the last turn");
  });

  it("keeps nothing of a chat without a companion", async () => {
    const host = await start();
    await host.command("companion-create", { name: "Mira" });
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    assert.equal(await turnsOf(host), 0);
    assert.deepEqual(host.calls, []);
  });

  it("offers every command in its manifest and no other", () => {
    const manifest = JSON.parse(readFileSync(join(PLUGIN, "plugin.json")));
    assert.deepEqual(
      manifest.contributes.command.map(({ id }) => id).sort(),
      [...COMMAND_IDS, ...HOST_COMMAND_IDS].sort(),
    );
  });
});
