// The commands as the app's forms send them: with names, plain texts, numbers
// and switches only. And the forms themselves, held to what the host shows.
//
// Run: node --test backend/forms.test.mjs

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { fromForm } from "./forms.mjs";
import { CommandError, runCommand } from "./commands.mjs";
import { CompanionStore } from "./store.mjs";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const TEMPORARY = mkdtempSync(join(tmpdir(), "companions-forms-"));
after(() => rmSync(TEMPORARY, { recursive: true, force: true }));

const manifest = JSON.parse(readFileSync(join(PLUGIN, "plugin.json"), "utf8"));
const COMMANDS = manifest.contributes.command;
const NOW = new Date(2026, 11, 24, 12).getTime();
const CHAT = "chat-1";

/** The host's own check of a form, in `plugin_host/manager.rs`. */
function checkArgs(command, args) {
  const { fields = [] } = COMMANDS.find(({ id }) => id === command);
  const known = new Map(fields.map((field) => [field.key, field]));
  for (const { key, required } of fields) {
    assert.ok(!required || key in args, `${command} requires ${key}`);
  }
  for (const [key, value] of Object.entries(args)) {
    const field = known.get(key);
    assert.ok(field, `${command} has no field ${key}`);
    const type = field.type === "select" ? "string" : field.type;
    assert.equal(typeof value, type, `${command}: ${key}`);
    if (field.options) {
      assert.ok(field.options.some((option) => option.value === value));
    }
  }
}

let store;
beforeEach(() => {
  store = CompanionStore.open(join(mkdtempSync(join(TEMPORARY, "r-")), "data"));
});

function submit(command, args = {}, chat = CHAT) {
  checkArgs(command, args);
  const context = {
    store,
    now: NOW,
    settings: { contextBytes: 8000 },
    limits: { max: 64000 },
  };
  return JSON.parse(JSON.stringify(runCommand(context, command, args, chat)));
}
const refuses = (code, command, args) =>
  assert.throws(() => submit(command, args), { code });

function add(name, provider = `provider-${name}`) {
  submit("companion-create", { name });
  submit("companion-bind", {
    companion: name,
    bindChat: false,
    persona: name,
    personaInstructions: "Be kind.",
  });
  submit("account-allow", { companion: name, provider, account: "main" });
}

describe("a form", () => {
  it("runs a council from the members to a published answer", () => {
    add("Mira");
    add("Otto");
    const { council } = submit("council-create", {
      topic: "Where to plant?",
      memberNames: "Mira, Otto",
      rounds: 2,
      minutes: 30,
    });
    const step = { council, personaInstructions: "Be kind." };
    refuses("persona-changed", "council-round", {
      ...step,
      action: "next",
      personaInstructions: "Be rude.",
    });
    const { request } = submit("council-round", {
      ...step,
      action: "next",
      companion: "mira",
      maxTokens: 500,
    });
    assert.equal(request.name, "Mira");
    const { turn } = request;
    submit("council-round", {
      council,
      action: "hold",
      turn,
      answerText: "By the wall.",
      dissent: "Not in the shade.",
      usedTokens: 40,
    });
    submit("council-round", { council, action: "publish", turn });
    const { entries } = submit("council-status", { council });
    assert.equal(entries.at(-1).text, "By the wall.");
    const said = submit("council-steer", {
      council,
      action: "say",
      text: "Otto first.",
      to: "Otto",
    });
    assert.equal(said.status, "running");
    const { used } = submit("budget-show", { companion: "Mira" });
    assert.equal(used.tokens, 40);

    const { memory } = submit("memory-remember", {
      companion: "Mira",
      text: "Likes tea.",
    });
    const { to } = submit("council-grant", {
      council,
      companion: "Mira",
      memory,
      sharedWith: "Otto",
    });
    assert.equal(to.length, 2);
  });

  it("asks which account a member uses when it has several, or none", () => {
    add("Mira");
    add("Otto");
    submit("companion-create", { name: "Vera" });
    const create = (memberNames) =>
      submit("council-create", { topic: "Tea?", memberNames });
    assert.throws(() => create("Mira, Vera"), { code: "account_required" });
    assert.throws(() => create("Mira, Nobody"), { code: "unknown_companion" });
    const other = { provider: "provider-b", account: "second" };
    submit("account-allow", { companion: "Otto", ...other });
    assert.throws(() => create("Mira, Otto"), { code: "account_ambiguous" });
    const { members } = create("Mira, Otto @ provider-b/second");
    assert.deepEqual(
      { provider: members[1].provider, account: members[1].account },
      other,
    );
  });

  it("sets limits, quiet hours and boundaries from plain text", () => {
    add("Mira");
    const companion = "Mira";
    const budget = submit("budget-set", {
      companion,
      turns: 3,
      quietTimes: "22:00 - 08:00",
    });
    assert.deepEqual(budget.quietHours, { start: "22:00", end: "08:00" });
    const lifted = submit("budget-set", { companion, quietTimes: "off" });
    assert.equal(lifted.quietHours, null);
    refuses("invalid_input", "budget-set", { companion, quietTimes: "late" });
    const { boundaries } = submit("companion-profile", {
      companion,
      boundaryList: "No advice; No news;",
    });
    assert.deepEqual(boundaries, ["No advice", "No news"]);
  });

  it("clears daily caps independently and keeps unchecked limits", () => {
    const { companion } = submit("companion-create", { name: "North" });
    const set = (args) => submit("budget-set", { companion, ...args }).limits;
    const limits = set({ turns: 3, tokens: 100, costUsd: 0.25 });
    assert.deepEqual(set({ clearTokens: true, clearCost: false }), {
      ...limits,
      tokens: null,
    });
    assert.deepEqual(set({ tokens: 100, clearTokens: false, clearCost: true }), {
      ...limits,
      costMicroUsd: null,
    });
    set({ costUsd: 0.25 });
    set({ clearTokens: true, clearCost: true });
    assert.deepEqual(submit("budget-show", { companion }).limits, {
      turns: 3,
      tokens: null,
      costMicroUsd: null,
    });
  });

  it("refuses setting and clearing the same daily cap together", () => {
    const { companion } = submit("companion-create", { name: "North" });
    const args = { companion, tokens: 40, costUsd: 1 };
    const { limits } = submit("budget-set", args);
    refuses("invalid_params", "budget-set", {
      companion,
      tokens: 0,
      clearTokens: true,
    });
    refuses("invalid_params", "budget-set", {
      companion,
      costUsd: 0,
      clearCost: true,
    });
    assert.deepEqual(submit("budget-show", { companion }).limits, limits);
  });

  it("carries a sleep from its start to its memories", () => {
    add("Mira");
    const companion = "Mira";
    submit("memory-remember", { companion, text: "Likes tea." });
    submit("sleep-start", { companion });
    const { attempt } = submit("sleep-next", {
      companion,
      provider: "provider-Mira",
      account: "main",
      personaInstructions: "Be kind.",
    });
    const summary = "Prefers tea to coffee.";
    submit("sleep-finish", { companion, attempt, summary, usedTokens: 9 });
    const { report } = submit("sleep-commit", { companion });
    assert.equal(report.outcome, "committed");
  });

  it("says which name does not say enough", () => {
    add("Mira");
    submit("companion-create", { name: "mira" });
    refuses("ambiguous_companion", "trait-show", { companion: "MIRA" });
    refuses("unknown_companion", "trait-show", { companion: "Otto" });
    assert.throws(
      () => submit("companion-bind", { companion: "Nobody", persona: "x" }),
      { code: "unknown_companion" },
    );
    const { id } = store.index.profiles[0];
    assert.throws(
      () => submit("companion-bind", { companion: id, persona: "New" }),
      { message: '"personaInstructions" is missing or not valid.' },
    );
  });
});

describe("the list of companions", () => {
  const list = () => submit("companion-list");
  const exchange = (ordinal, texts, revision = 1) => ({
    lineage: CHAT,
    turn: `turn-${ordinal}`,
    ordinal,
    startedAt: NOW + ordinal,
    outcome: "completed",
    messages: texts.map((text, place) => ({
      id: `m${ordinal}-${place}`,
      author: place === 0 ? "operator" : "companion",
      revision,
      text,
    })),
  });

  it("has what a view shows, beside all that it had before", () => {
    add("Mira", "provider-a");
    submit("companion-create", { name: "Otto" });
    submit("companion-profile", { companion: "Mira", style: "Short." });
    submit("companion-bind", { companion: "Mira" });
    submit("companion-bind", { companion: "Mira" }, "chat-2");
    const { items, companions } = list();
    const [mira, otto] = store.index.profiles;
    assert.deepEqual(items, [
      {
        id: mira.id,
        name: "Mira",
        subtitle: "Short.",
        role: "",
        style: "Short.",
        messageCount: 0,
        count: 0,
        memoryCount: 0,
        quietMode: false,
        quiet: false,
        primary: true,
        chatId: CHAT,
        allowedAccountsCount: 1,
      },
      {
        id: otto.id,
        name: "Otto",
        subtitle: "",
        role: "",
        style: "",
        messageCount: 0,
        count: 0,
        memoryCount: 0,
        quietMode: false,
        quiet: false,
        primary: false,
        chatId: null,
        allowedAccountsCount: 0,
      },
    ]);
    assert.deepEqual(companions[0], {
      ...items[0],
      companion: mira.id,
      persona: "Mira",
      accounts: [{ provider: "provider-a", account: "main" }],
      chats: [CHAT, "chat-2"],
      turns: 0,
      memories: 0,
    });
    submit("companion-profile", { companion: "Mira", role: "A guide" });
    assert.equal(list().items[0].subtitle, "A guide");
  });

  it("counts the messages that are there and the memories in use", () => {
    add("Mira", "provider-a");
    const [{ id }] = store.index.profiles;
    const record = (...turns) =>
      store.saveHistory(id, store.history(id).record(turns));
    record(exchange(1, ["Hello", "Hi", "Yes?"]), exchange(2, ["Bye", "Bye"]));
    const remember = (text) =>
      submit("memory-remember", { companion: "Mira", text }).memory;
    const tea = remember("Likes tea.");
    const cat = remember("Has a cat.");
    remember("Lives by the sea.");
    let [item] = list().items;
    assert.equal(item.messageCount, 5);
    assert.equal(item.memoryCount, 3);

    record(exchange(2, ["Bye", null], 2));
    submit("memory-forget", { companion: "Mira", memory: tea });
    const text = "Has two cats.";
    submit("memory-correct", { companion: "Mira", memory: cat, text });
    [item] = list().items;
    assert.equal(item.messageCount, 4);
    assert.equal(item.memoryCount, 2);
    const { turns, memories } = list().companions[0];
    assert.deepEqual([turns, memories], [2, 4]);
  });

  it("tells who has quiet hours at this moment", () => {
    add("Mira", "provider-a");
    // It is noon.
    for (const [quietTimes, isQuiet] of [
      ["11:00-13:00", true],
      ["22:00-07:00", false],
      ["22:00-12:01", true],
      ["11:00-12:00", false],
      ["off", false],
    ]) {
      submit("budget-set", { companion: "Mira", quietTimes });
      assert.equal(list().items[0].quietMode, isQuiet, quietTimes);
    }
  });

  it("names the fields as the app's sidebar reads them", () => {
    add("Mira", "provider-a");
    submit("companion-profile", { companion: "Mira", role: "A guide" });
    submit("companion-bind", { companion: "Mira" });
    submit("budget-set", { companion: "Mira", quietTimes: "11:00-13:00" });
    const [{ id }] = store.index.profiles;
    const said = exchange(1, ["Hello", "Hi", "Yes?"]);
    store.saveHistory(id, store.history(id).record([said]));
    // `readSidebarItems` of the app takes these and passes over the others.
    const read = ({ id, name, subtitle, primary, count, quiet, chatId }) => ({
      id,
      name,
      subtitle,
      primary,
      count,
      quiet,
      chatId,
    });
    const { items, companions } = list();
    const wanted = {
      id,
      name: "Mira",
      subtitle: "A guide",
      primary: true,
      count: 3,
      quiet: true,
      chatId: CHAT,
    };
    assert.deepEqual(items.map(read), [wanted]);
    assert.deepEqual(companions.map(read), [wanted]);
    assert.equal(items[0].messageCount, 3);
    assert.equal(items[0].quietMode, true);
  });
});

describe("the view of the manifest", () => {
  const [view, ...others] = manifest.contributes["sidebar.view"];

  it("is one that an app without such views passes over", () => {
    assert.deepEqual(others, []);
    assert.equal(view.id, "companions-directory");
    assert.equal(view.optional, true);
    assert.equal(view.previewInSidebar, true);
  });

  it("names only commands that are there and can be filled in", () => {
    const { listCommand, createCommand, startChatCommand, itemArg } = view;
    const fieldsOf = (wanted) => {
      const command = COMMANDS.find(({ id }) => id === wanted);
      assert.ok(command, wanted);
      return (command.fields ?? []).map(({ key }) => key);
    };
    assert.deepEqual(fieldsOf(listCommand), []);
    assert.deepEqual(fieldsOf(createCommand), [
      "name",
      "role",
      "style",
      "prompt",
      "goalList",
      "boundaryList",
    ]);
    const start = fieldsOf(startChatCommand);
    assert.ok(start.includes(itemArg) && start.includes("bindChat"));
    assert.deepEqual(
      view.configureSections.map(({ title }) => title),
      ["Profile", "Memories", "Traits and limits", "Accounts", "Councils"],
    );
    const configured = view.configureSections.flatMap((one) => one.commands);
    assert.equal(new Set(configured).size, configured.length);
    // A council has members of its own, so its commands take no one companion.
    assert.deepEqual(
      configured.filter((command) => !fieldsOf(command).includes(itemArg)),
      [
        "council-status",
        "council-create",
        "council-steer",
        "council-run",
        "council-revoke",
      ],
    );
  });
});

describe("the forms of the manifest", () => {
  it("fit what the host reads and shows", () => {
    assert.ok(manifest.name.length <= 64);
    assert.ok(manifest.description.length <= 200);
    assert.ok(Buffer.byteLength(JSON.stringify(manifest, null, 2)) < 64 * 1024);
    for (const {
      id,
      label,
      description,
      group,
      advanced,
      ...rest
    } of COMMANDS) {
      const { optional, fields = [], requiresChatOn, ...unknown } = rest;
      assert.deepEqual(unknown, {}, id);
      assert.equal(optional, true);
      assert.ok(label && description && group.length <= 40, id);
      assert.equal(typeof advanced, "boolean");
      assert.ok(fields.length <= 12, id);
      assert.equal(new Set(fields.map(({ key }) => key)).size, fields.length);
      for (const field of fields) {
        assert.ok(field.label, `${id}: ${field.key}`);
        assert.ok(
          ["string", "number", "boolean", "select"].includes(field.type),
        );
        assert.equal(field.type === "select", Array.isArray(field.options));
        assert.doesNotMatch(JSON.stringify(field), /json/i);
      }
    }
  });

  it("keep the steps of machinery behind the everyday commands", () => {
    const advanced = COMMANDS.filter((one) => one.advanced).map(({ id }) => id);
    assert.deepEqual(advanced, [
      "intent-select",
      "budget-settle",
      "sleep-start",
      "sleep-next",
      "sleep-finish",
      "sleep-commit",
      "sleep-cancel",
      "sleep-undo",
      "sleep-show",
      "initiative-claim",
      "council-round",
      "council-reauthorize",
    ]);
  });
});

describe("USD inputs", () => {
  it("converts exact amounts and accepts legacy units", () => {
    const { companion } = submit("companion-create", { name: "North" });
    for (const [costUsd, units] of [
      [0, 0],
      [0.000001, 1],
      [1.000001, 1000001],
      [2.05, 2050000],
    ]) {
      assert.equal(
        submit("budget-set", { companion, costUsd }).limits.costMicroUsd,
        units,
      );
    }
    assert.deepEqual(
      fromForm(
        store,
        {
          usedCostUsd: 0.0625,
          maxCostUsd: 0.125,
          maxTokens: 50,
        },
        CommandError,
      ),
      {
        usage: { costMicroUsd: 62500 },
        maximum: { costMicroUsd: 125000, tokens: 50 },
      },
    );
    assert.deepEqual(
      fromForm(
        store,
        { usedCostMicroUsd: 3, maxCostMicroUsd: 7 },
        CommandError,
      ),
      { usage: { costMicroUsd: 3 }, maximum: { costMicroUsd: 7 } },
    );
  });

  it("refuses conflicts, overflow and fractional micro-units", () => {
    for (const args of [
      { costUsd: 1, costMicroUsd: 0 },
      { costMicroUsd: 1, clearCost: true },
      { clearTokens: "true" },
      { clearCost: 1 },
      { maxCostUsd: 1, maxCostMicroUsd: 1 },
      { usedCostUsd: 1, usedCostMicroUsd: 1 },
      { maxCostUsd: 1, maximum: {} },
      { usedCostUsd: 1, usage: {} },
      { costUsd: 0.0000001 },
      { costUsd: -1 },
      { costUsd: Number.MAX_SAFE_INTEGER },
      { costUsd: "1" },
      { goalList: "one", goals: [] },
    ])
      assert.throws(() => fromForm(store, args, CommandError), {
        code: "invalid_params",
      });
  });
});

it("declares chat requirements, groups and valid command fields", () => {
  const rules = Object.fromEntries(
    COMMANDS.filter((one) => one.requiresChatOn).map(
      ({ id, requiresChatOn }) => [id, requiresChatOn],
    ),
  );
  assert.deepEqual(rules, {
    "history-import": true,
    "companion-bind": { key: "bindChat", is: true },
    "companion-unbind": { key: "release", is: "chat" },
    "initiative-claim": { key: "deliver", is: "chat" },
  });
  for (const [command, rule] of Object.entries(rules)) {
    if (rule !== true)
      checkArgs(command, {
        ...(command === "companion-bind" && { companion: "North" }),
        [rule.key]: rule.is,
      });
  }
  const fields = manifest.contributes["settings.schema"][0].fields;
  assert.deepEqual(
    fields.map(({ group, key, default: value }) => [group, key, value]),
    [
      ["Memory", "contextBytes", 8000],
      ["Autonomy", "initiativePollSeconds", 60],
      ["Autonomy", "autoSleepInQuietHours", false],
    ],
  );
});
