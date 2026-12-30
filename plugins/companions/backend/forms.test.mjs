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

import { buildPack, presenceKey, presenceOf } from "./context-pack.mjs";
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
    const { report } = submit("sleep-commit", { companion, run: submit("sleep-show", { companion }).run.run });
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

  it("keeps the explicitly selected chat first across restart without dropping older bindings", () => {
    const folder = mkdtempSync(join(TEMPORARY, "rebind-"));
    store = CompanionStore.open(folder);
    add("Mira");
    add("Otto");
    submit("companion-bind", { companion: "Mira", bindChat: true });
    submit("companion-bind", { companion: "Mira", bindChat: true }, "new");
    store = CompanionStore.open(folder);
    assert.equal(list().items[0].chatId, "new");
    assert.deepEqual(list().companions[0].chats, ["new", CHAT]);
    assert.throws(() => submit("companion-bind", { companion: "Otto", bindChat: true }, "new"), { code: "chat_taken" });
    submit("companion-bind", { companion: "Mira", bindChat: true });
    assert.deepEqual(list().companions[0].chats, [CHAT, "new"]);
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
        count: 0,
        quiet: false,
        primary: true,
        chatId: CHAT,
      },
      {
        id: otto.id,
        name: "Otto",
        subtitle: "",
        count: 0,
        quiet: false,
        primary: false,
        chatId: null,
      },
    ]);
    assert.deepEqual(companions[0], {
      ...items[0],
      memoryCount: 0,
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
    assert.equal(item.count, 5);
    assert.equal(list().companions[0].memoryCount, 3);

    record(exchange(2, ["Bye", null], 2));
    submit("memory-forget", { companion: "Mira", memory: tea });
    const text = "Has two cats.";
    submit("memory-correct", { companion: "Mira", memory: cat, text });
    [item] = list().items;
    assert.equal(item.count, 4);
    assert.equal(list().companions[0].memoryCount, 2);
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
      assert.equal(list().items[0].quiet, isQuiet, quietTimes);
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
    assert.equal(items[0].count, 3);
    assert.equal(items[0].quiet, true);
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
    assert.deepEqual(fieldsOf(listCommand), ["after"]);
    for (const action of ["detail", "avatar", "primary", "delete"]) {
      const id = view[action + "Command"];
      assert.equal(id, "companion-" + action);
      assert.deepEqual(fieldsOf(id), action === "avatar" ? [itemArg, "avatar"] : [itemArg]);
    }
    assert.deepEqual(fieldsOf(createCommand), [
      "name",
      "role",
      "style",
      "prompt",
      "goalList",
      "boundaryList",
      "timeAware",
      "returnAfterMinutes",
      "starterList",
      "returnerList",
    ]);
    const start = fieldsOf(startChatCommand);
    assert.ok(start.includes(itemArg) && start.includes("bindChat"));
    assert.deepEqual(
      view.configureSections.map(({ title }) => title),
      [
        "Profile",
        "Memories",
        "Traits and limits",
        "Accounts",
        "Councils",
        "Bond",
      ],
    );
    assert.equal(view.configureSections[0].commands[0], "companion-overview");
    assert.ok(
      view.configureSections.every(({ commands }) => commands.length <= 12),
    );
    assert.deepEqual(view.configureSections.at(-1).commands, [
      "bond-show",
      "bond-set",
      "bond-reset",
    ]);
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
  it("enables multiline input only for the intended command strings", () => {
    const profile = ["style", "prompt", "goalList", "boundaryList", "starterList", "returnerList"];
    const expected = {
      "companion-create": profile,
      "companion-profile": profile,
      "bond-set": ["rulesJson"],
      "memory-remember": ["text"],
      "memory-correct": ["text"],
      "memory-forget": ["memoryIds"],
      "council-create": ["personaInstructions"],
      "council-run": ["personaInstructions"],
      "council-round": ["personaInstructions", "sources"],
    };
    for (const { id, fields = [] } of COMMANDS) {
      const multiline = fields.filter((field) => "multiline" in field);
      assert.deepEqual(multiline.map(({ key }) => key), expected[id] ?? [], id);
      for (const field of multiline) {
        assert.equal(field.type, "string");
        assert.equal(field.multiline, true);
        assert.ok(!("fileExtensions" in field));
      }
      assert.ok(fields.every((field) => !("visibleWhen" in field)));
    }
    const { fields } = manifest.contributes["settings.schema"][0];
    assert.ok(fields.every((field) => !("multiline" in field)));
    const { min, max, step, default: initial } = fields[0];
    assert.deepEqual([min, max, step, initial], [1000, 192000, 1000, 96000]);
  });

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
        if (field.key !== "personaInstructions" && (id !== "bond-set" || field.key !== "rulesJson"))
          assert.doesNotMatch(JSON.stringify(field), /json/i);
      }
    }
  });

  it("keep the steps of machinery behind the everyday commands", () => {
    const advanced = COMMANDS.filter((one) => one.advanced).map(({ id }) => id);
    assert.deepEqual(advanced, [
      "companion-detail",
      "companion-avatar",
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
      ["Memory", "contextBytes", 96000],
      ["Autonomy", "initiativePollSeconds", 60],
      ["Autonomy", "autoSleepInQuietHours", false],
    ],
  );
});

it("reads live flat values and saves the four seeded forms independently", () => {
  const profile = {
    name: "North",
    role: "Guide",
    style: "Brief\nDirect",
    prompt: "Listen\nAsk",
    goalList: "Plan\nReview",
    boundaryList: "No advice\nNo news",
    timeAware: true,
    returnAfterMinutes: 35,
    starterList: "Hello\nHi",
    returnerList: "Welcome\nBack again",
  };
  const { companion } = submit("companion-create", profile);
  const detail = () => submit("companion-detail", { companion });
  const initial = detail().values;
  assert.equal(initial.bondEnabled, false);
  assert.equal(initial.enabled, false);
  assert.equal(initial.turns, 10);
  assert.ok(!("costUsd" in initial) && !("tokens" in initial));
  assert.equal(submit("bond-show", { companion }).bond, null);
  const budget = { turns: 4, tokens: 0, costUsd: 0.123456, quietTimes: "22:00-08:00" };
  const initiative = { enabled: false, deliver: "notice", everyMinutes: 85 };
  const bond = { bondEnabled: true, score: 39, xp: 55, autoProgress: false, decayEnabled: true };
  submit("budget-set", { companion, ...budget });
  submit("initiative-set", { companion, ...initiative });
  submit("bond-set", { companion, ...bond, rulesJson: '{"dailyXp":7}' });
  const { rulesJson } = detail().values;
  assert.equal(JSON.parse(rulesJson).dailyXp, 7);
  assert.deepEqual(detail(), {
    values: { ...profile, ...bond, stage: "Familiar", level: 2, rulesJson, ...budget, ...initiative },
  });
  const save = (command, edits) => {
    const { fields } = COMMANDS.find(({ id }) => id === command);
    const { values } = detail();
    const args = { companion };
    for (const { key } of fields) if (key in values) args[key] = values[key];
    return submit(command, { ...args, ...edits });
  };
  save("bond-set", { bondEnabled: false, stage: "Close" });
  assert.equal(detail().values.score, 70);
  assert.equal(detail().values.xp, 55);
  save("initiative-set", { enabled: true });
  assert.equal(detail().values.bondEnabled, false);
  assert.equal(detail().values.enabled, true);
  save("bond-set", { score: 2, xp: 210 });
  assert.equal(detail().values.level, 3);
  assert.equal(detail().values.stage, "New");
  save("budget-set", { quietTimes: "" });
  assert.equal(detail().values.quietTimes, "");
  assert.equal(detail().values.costUsd, budget.costUsd);
  save("budget-set", { clearTokens: true, clearCost: true });
  assert.ok(!("tokens" in detail().values) && !("costUsd" in detail().values));
  save("companion-profile", { role: "", prompt: "", boundaryList: "", starterList: "" });
  submit("companion-profile", { companion, goalList: "", returnerList: "" });
  for (const key of ["role", "prompt", "boundaryList", "starterList", "goalList", "returnerList"])
    assert.equal(detail().values[key], "");
  assert.equal(detail().values.style, profile.style);
  assert.equal(detail().values.timeAware, true);
  refuses("invalid_input", "companion-profile", { companion, name: "" });
  const context = { store, now: NOW };
  assert.throws(() => runCommand(context, "bond-set", {
    companion, enabled: true, bondEnabled: false,
  }), { code: "invalid_params" });
  runCommand(context, "bond-set", { companion, enabled: true });
  assert.equal(detail().values.bondEnabled, true);
});

it("shows profile, presence, memory, limits and direct stage and level changes together", () => {
  const { companion } = submit("companion-create", {
    name: "North",
    prompt: "a.".repeat(4000),
    starterList: "Hello; there\r\nHi",
    returnerList: "Welcome back",
    timeAware: true,
    returnAfterMinutes: 15,
  });
  const overview = () => submit("companion-overview", { companion });
  assert.equal(overview().bond, null);
  assert.deepEqual(overview().profile.starters, ["Hello; there", "Hi"]);
  assert.equal(overview().profile.returnAfterMinutes, 15);
  const cleared = submit("companion-profile", {
    companion,
    starterList: "off",
    returnerList: " Off ",
  });
  assert.deepEqual(cleared.returners, []);
  assert.deepEqual(cleared.starters, []);
  assert.equal(cleared.timeAware, true);
  submit("memory-remember", { companion, text: "Tea on Fridays." });
  submit("account-allow", { companion, provider: "local", account: "home" });
  const rules = {
    stages: [
      { min: 0, name: "First" },
      { min: 75, name: "Trusted", guidance: "Be candid." },
    ],
    milestones: [{ xp: 100, level: 5, label: "Five" }],
  };
  const changes = {
    companion,
    stage: "trusted",
    level: 5,
    rulesJson: JSON.stringify(rules),
    bondEnabled: true,
    autoProgress: false,
    decayEnabled: false,
  };
  const { bond } = submit("bond-set", changes);
  assert.equal(bond.score, 75);
  assert.equal(bond.xp, 100);
  assert.equal(bond.level, 5);
  const snapshot = overview();
  assert.deepEqual(snapshot.bond, bond);
  assert.deepEqual(
    snapshot.bond.stages.map(({ name, min }) => [name, min]),
    [
      ["First", 0],
      ["Trusted", 75],
    ],
  );
  assert.equal(snapshot.memory.active, 1);
  assert.equal(snapshot.context.shared, true);
  assert.equal(snapshot.accounts[0].account, "home");
  assert.equal(snapshot.traits.length, 5);
  assert.equal(snapshot.presence.absence, "first meeting");
  assert.ok(snapshot.budget.limits);
  assert.equal(snapshot.initiative.enabled, false);
  for (const wrong of [
    { score: 0 },
    { xp: 0 },
    { stage: "missing" },
    { level: 7 },
  ])
    refuses("invalid_input", "bond-set", { ...changes, ...wrong });
  refuses("invalid_params", "bond-set", { companion, rulesJson: "{" });
  assert.deepEqual(submit("bond-show", { companion }).bond, bond);
  assert.equal(submit("bond-reset", { companion }).bond, null);
});

it("filters memory pages and validates a whole set before forgetting it", () => {
  const { companion } = submit("companion-create", { name: "North" });
  const ids = ["Tea", "Tea time", "Tea shop", "Other"].map(
    (text, i) =>
      submit("memory-remember", {
        companion,
        text,
        kind: i ? "event" : "preference",
      }).memory,
  );
  const inspect = (args) => submit("memory-inspect", { companion, ...args });
  const result = inspect({
    query: "tEa",
    status: "active",
    kind: "event",
    after: ids[1],
  });
  assert.deepEqual(
    result.memories.map((one) => one.id),
    [ids[2]],
  );
  assert.equal(result.more, false);
  refuses("unknown_memory", "memory-forget", {
    companion,
    memoryIds: ids[0] + ",missing",
  });
  assert.equal(inspect().memories.length, 4);
  const { forgotten } = submit("memory-forget", {
    companion,
    memory: ids[0],
    memoryIds: ids[1] + ", " + ids[2] + ";\n" + ids[0],
  });
  assert.deepEqual(forgotten, ids.slice(1, 3).concat(ids[0]));
  assert.equal(inspect({ status: "revoked", kind: "all" }).memories.length, 3);
  assert.equal(inspect({ status: "active" }).memories[0].id, ids[3]);
});

it("selects a stable greeting and refreshes the local date even within the night", () => {
  const { companion } = submit("companion-create", {
    name: "Guide",
    starterList: "Hello\nWelcome",
    timeAware: true,
  });
  submit("account-allow", { companion, provider: "p", account: "a" });
  const at = (hour) => new Date(2026, 11, 22, hour).getTime();
  const key = (hour) => presenceKey(store, companion, at(hour));
  assert.notEqual(key(23), key(24));
  assert.equal(key(0), key(4));
  for (const [hour, period] of [
    [0, "night"],
    [5, "morning"],
    [12, "afternoon"],
    [18, "evening"],
    [22, "night"],
  ]) {
    const now = at(hour);
    const data = presenceOf(store, companion, now);
    assert.equal(data.period, period);
    const { blocks } = buildPack(
      store,
      companion,
      { contextBytes: 24000 },
      now,
    );
    const { text } = blocks.find((one) => one.label === "Current context");
    assert.ok(text.includes(data.greeting));
    assert.equal(text.match(/Hello|Welcome/g).length, 1);
    assert.equal(data.greeting, presenceOf(store, companion, now + 1).greeting);
  }
});

it("audit_c16_regression", () => {
  const style = "葉".repeat(1500);
  for (let n = 0; n < 16; n++) submit("companion-create", { name: "Tree" + n, style });
  const result = submit("companion-list");
  assert.equal(result.items.length, 16);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 256 * 1024);
  for (const { id, subtitle } of result.items) {
    assert.ok([...subtitle].length <= 80);
    assert.equal(submit("companion-detail", { companion: id }).values.style, style);
  }
});

it("audit_c16_control", () => {
  add("Tree");
  refuses("invalid_params", "companion-list", { after: "missing" });
  const [item] = submit("companion-list").items;
  assert.ok(item.primary && !item.quiet);
  assert.equal(item.count, 0);
});

it("audit_c25_regression", () => {
  const { companion } = submit("companion-create", { name: "Tree" });
  submit("account-allow", { companion, provider: "p", account: "a" });
  submit("companion-profile", { companion, timeAware: false, starterList: "Marker" });
  submit("bond-set", { companion, bondEnabled: true });
  const { text } = submit("context-preview", { companion });
  assert.match(text, /Stage/);
  assert.doesNotMatch(text, /Marker|Absence|Local time/);
  assert.equal(presenceKey(store, companion, NOW), presenceKey(store, companion, NOW + 3600000 * 7));
});

it("audit_c25_control", () => {
  const { companion } = submit("companion-create", { name: "Tree" });
  submit("account-allow", { companion, provider: "p", account: "a" });
  submit("companion-profile", { companion, timeAware: true, starterList: "Marker" });
  assert.match(submit("context-preview", { companion }).text, /Marker/);
});

it("audit_c27_regression", () => {
  const { companion } = submit("companion-create", { name: "Tree" });
  const before = store.history(companion);
  assert.deepEqual(submit("memory-forget", { companion, pruneStale: true }).forgotten, []);
  assert.equal(store.history(companion), before);
});

it("audit_c27_control", () => {
  const { companion } = submit("companion-create", { name: "Tree" });
  refuses("invalid_params", "memory-forget", { companion });
  const { memory } = submit("memory-remember", { companion, text: "Pears" });
  assert.deepEqual(submit("memory-forget", { companion, memory, pruneStale: true }).forgotten, [memory]);
});

it("audit_c28_regression", () => {
  add("Tree");
  const companion = "Tree";
  submit("memory-remember", { companion, text: "Pears" });
  const { run: { run } } = submit("sleep-start", { companion });
  const { attempt } = submit("sleep-next", { companion, personaInstructions: "Be kind.", provider: "provider-Tree", account: "main" });
  submit("sleep-finish", { companion, attempt, summary: "Pears grow here" });
  const { report } = submit("sleep-commit", { companion, run });
  const [memory] = report.memories;
  submit("sleep-undo", { companion, run });
  assert.equal(submit("memory-inspect", { companion, status: "archived" }).memories[0].id, memory);
  assert.equal(submit("memory-inspect", { companion, status: "active" }).memories.length, 1);
});

it("audit_c28_control", () => {
  const { companion } = submit("companion-create", { name: "Tree" });
  assert.throws(() => runCommand({ store }, "memory-inspect", { companion, status: "bogus" }), { code: "invalid_params" });
});

it("audit_c31_regression", () => {
  const { companion } = submit("companion-create", { name: "Tree" });
  const { memory } = submit("memory-remember", { companion, text: "Café noir" });
  store.saveHistory(companion, store.history(companion).record([{
    lineage: CHAT, turn: "one", ordinal: 1, outcome: "completed", startedAt: 1,
    messages: [{ id: "m", author: "operator", revision: 1, text: "CAFE\u0301  NOIR" }],
  }]));
  assert.equal(submit("memory-forget", { companion, memory }).stillSaid.length, 1);
});

it("audit_c31_control", () => {
  const { companion } = submit("companion-create", { name: "Tree" });
  const { memory } = submit("memory-remember", { companion, text: "Noir" });
  assert.deepEqual(submit("memory-forget", { companion, memory }).stillSaid, []);
});

it("audit_c23_regression", () => {
  add("Mira");
  add("Otto");
  const { council } = submit("council-create", { memberNames: "Mira, Otto", rounds: 1, topic: "Trees" });
  let first;
  for (const companion of ["Mira", "Otto", "Mira"]) {
    const { request } = submit("council-round", { council, action: "next", companion, personaInstructions: "Be kind." });
    first ??= request.turn;
    const step = { council, turn: request.turn };
    submit("council-round", { ...step, action: "hold", answerText: "Trees", ...(request.kind === "synthesis" && { sources: first }) });
    submit("council-round", { ...step, action: "publish" });
  }
  assert.deepEqual(submit("council-status", { council }).entries.at(-1).sources, [first]);
});

it("audit_c23_control", () => {
  for (const sources of ["", "one,one", "one,\ntwo"]) {
    assert.throws(() => fromForm(store, { answerText: "Hello", sources }, CommandError), { code: "invalid_params" });
  }
});

it("uses a single projection for repeated fitting of a large history", () => {
  add("Mira");
  const [{ id }] = store.index.companions;
  const records = Array.from({ length: 100 }, (_, ordinal) => ({
    lineage: CHAT, turn: "turn-" + ordinal, ordinal, outcome: "completed", startedAt: ordinal,
    messages: [{ id: "question-" + ordinal, revision: 1, author: "operator",
      text: "New " + ordinal + " " + "long line ".repeat(405) }],
  }));
  const history = store.history(id).record(records);
  store.saveHistory(id, history);
  const original = history.project.bind(history);
  let calls = 0;
  history.project = (...args) => {
    calls++;
    return original(...args);
  };
  const { blocks, omitted } = buildPack(store, id, { contextBytes: 192000 }, NOW, { api: [1, 5] });
  assert.equal(calls, 1);
  const rows = blocks.filter((block) => block.label.startsWith("Recent"))
    .flatMap(({ text }) => text.split("\n").map((line) => JSON.parse(line).text));
  assert.equal(omitted.exchanges + rows.length, 100);
  assert.equal(rows.at(-1), records[99].messages[0].text);
});
