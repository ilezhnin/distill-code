// What the plugin does with a host of API 1.2: it keeps the history of a chat
// and hands over its context pack, sends, notifies and reads earlier turns. And
// what it leaves alone when the host is older or the package asks for less.
// Every chat, persona, provider and account here is invented.
//
// Run: node --test backend/host-api.test.mjs

import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { build, fixtureFiles } from "../build/pack.mjs";
import { TestHost } from "../build/test-host.mjs";
import { readZip } from "../build/zip.mjs";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const TEMPORARY = mkdtempSync(join(tmpdir(), "companions-host-"));
after(() => rmSync(TEMPORARY, { recursive: true, force: true }));

// Frozen, invented files. No production serializer participates in these snapshots.
const historical = {
  1: ['{"version":1,"companions":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","persona":null,"disclosures":[{"provider":"provider-a","account":"account-1"}]}],"profiles":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","name":"North","role":"","style":"","boundaries":[]}],"chats":[{"chat":"chat-1","companion":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11"}]}',
    '{"version":1,"traits":{"version":1,"set":{"warmth":{"score":53,"pinned":true}},"drift":[]},"budget":{"version":1,"limits":{"turns":10,"tokens":null,"costMicroUsd":235},"quietHours":null,"entries":[]},"sleep":{"version":1,"run":null,"reports":[]},"initiative":{"version":1,"enabled":false,"everyMinutes":240,"enabledAt":null,"stoppedAt":null,"lastAt":null}}'],
  2: ['{"version":2,"companions":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","persona":null,"disclosures":[{"provider":"provider-a","account":"account-1"}]}],"profiles":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","name":"North","role":"","style":"","boundaries":[],"prompt":"Keep this.","goals":["Grow"]}],"chats":[{"chat":"chat-1","companion":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11"}]}',
    '{"version":2,"traits":{"version":1,"set":{"warmth":{"score":53,"pinned":true}},"drift":[]},"budget":{"version":1,"limits":{"turns":10,"tokens":null,"costMicroUsd":235},"quietHours":null,"entries":[]},"sleep":{"version":1,"run":{"id":"checkpoint","startedAt":12,"skipped":{"secret":0,"tooLong":0,"later":0},"attempt":null,"batches":[{"basis":[{"session":"chat-1","turn":"old/q","start":0,"end":4}],"result":null}]},"reports":[]},"initiative":{"version":1,"enabled":false,"everyMinutes":240,"enabledAt":null,"stoppedAt":null,"lastAt":null,"deliver":"notice"}}'],
  3: ['{"version":3,"companions":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","persona":null,"disclosures":[{"provider":"provider-a","account":"account-1"}]}],"profiles":[{"id":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","name":"North","role":"","style":"","boundaries":[],"prompt":"Keep this.","goals":["Grow"],"timeAware":true,"returnAfterMinutes":360,"starters":["Hello"],"returners":[]}],"chats":[{"chat":"chat-1","companion":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11"}]}',
    '{"version":3,"traits":{"version":1,"set":{"warmth":{"score":53,"pinned":true}},"drift":[]},"budget":{"version":1,"limits":{"turns":10,"tokens":null,"costMicroUsd":235},"quietHours":null,"entries":[]},"sleep":{"version":1,"run":null,"reports":[]},"initiative":{"version":1,"enabled":false,"everyMinutes":240,"enabledAt":null,"stoppedAt":null,"lastAt":null,"deliver":"notice"},"bond":{"enabled":true,"since":1,"baseScore":0,"baseXp":54,"stages":[{"min":0,"name":"New"}],"milestones":[],"dailyXp":10,"graceDays":7,"decayPerDay":1,"evaluations":[]}}'],
};
function installSnapshot(version) {
  const id = '3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11';
  const [index, state] = historical[version];
  mkdirSync(join(dataDir, "histories"), { recursive: true });
  mkdirSync(join(dataDir, "autonomy"));
  writeFileSync(join(dataDir, "companions.json"), index);
  writeFileSync(join(dataDir, "autonomy", id + ".json"), state);
  writeFileSync(join(dataDir, "histories", id + ".json"), '{"version":1,"companion":"3f0c5a52-6d0e-4b43-9a51-0c6c1d5a7e11","ledger":{"version":1,"exchanges":[{"lineage":"chat-1","turn":"old","ordinal":1,"startedAt":10,"outcome":"completed","messages":[{"id":"q","author":"operator","revision":2,"text":"Test"}]}]},"memories":{"version":1,"memories":[],"revoked":[]}}');
  return id;
}

const CHAT = "chat-1";
const OTHER = "chat-2";
const ACCOUNT = { provider: "provider-a", account: "account-1" };
const SECOND = { provider: "provider-a", account: "account-2" };
const SECRET = "password: hunter2-synthetic";
const DAY = 86_400_000;

const turn = (ordinal, question, reply, fields = {}) => ({
  lineage: CHAT,
  turn: `turn-${ordinal}`,
  ordinal,
  startedAt: 1766577600000 + ordinal,
  outcome: "completed",
  messages: [
    { id: `q${ordinal}`, author: "operator", revision: 1, text: question },
    { id: `a${ordinal}`, author: "companion", revision: 1, text: reply },
  ],
  ...fields,
});

let dataDir;
let hosts;
beforeEach(() => {
  dataDir = join(mkdtempSync(join(TEMPORARY, "root-")), "gen-1");
  hosts = [];
});
afterEach(async () => {
  for (const host of hosts) {
    try {
      assert.equal(await host.stop(), 0);
    } finally {
      if (host.process.exitCode === null) host.process.kill();
    }
  }
});

async function start({
  settings,
  hostApi = "1.2",
  plugin = PLUGIN,
  tickMs,
} = {}) {
  const host = await TestHost.start(plugin, dataDir, settings, hostApi, tickMs);
  host.chats.add(CHAT);
  hosts.push(host);
  return host;
}

/** A companion in a chat, with an account that may have its context. */
async function bind(
  host,
  { name = "Mira", chat = CHAT, isAllowed = true } = {},
) {
  const { companion } = await host.command("companion-create", { name });
  await host.command("companion-bind", { companion }, chat);
  if (isAllowed) await host.command("account-allow", ACCOUNT, chat);
  await host.settled();
  return companion;
}

const count = (host, wanted) =>
  host.calls.filter(({ method }) => method === wanted).length;
const packOf = (host, chat = CHAT) =>
  host.packs
    .get(chat)
    ?.map(({ label, text }) => `[${label}]\n${text}`)
    .join("\n");
/** Which accounts may have each block of the pack, by the block's label. */
const accountsOf = (host, chat = CHAT) =>
  Object.fromEntries(
    host.packs
      .get(chat)
      .map(({ label, allowedAccounts }) => [label, allowedAccounts]),
  );
const pill = (host) =>
  host.calls.findLast(({ method }) => method === "ui.setState").params;
/** Runs a command and waits until the host has what follows from it. */
async function change(host, command, args, chat = CHAT) {
  const result = await host.command(command, args, chat);
  await host.settled();
  return result;
}

/** Turns initiative on, as if it had been a day ago. */
async function letSpeakFirst(host, companion) {
  // Two hours of the night that are far from now, whenever the test runs.
  const hour = (more) =>
    `${String((new Date().getHours() + more) % 24).padStart(2, "0")}:00`;
  await host.command(
    "budget-set",
    { quietTimes: `${hour(8)}-${hour(10)}` },
    CHAT,
  );
  await host.command("initiative-set", { enabled: true }, CHAT);
  assert.equal(await host.stop(), 0);
  const file = join(dataDir, "autonomy", `${companion}.json`);
  const saved = JSON.parse(readFileSync(file, "utf8"));
  saved.initiative.enabledAt -= DAY;
  writeFileSync(file, JSON.stringify(saved));
  const next = await start({ hostApi: "1.5" });
  next.accounts.set(CHAT, current);
  await next.settled();
  return next;
}

describe("Host API 1.5", () => {
  it("opens frozen schema 3 data directly and persists only valid imported pictures", async () => {
    const companion = installSnapshot(3);
    const before = saved("companions.json");
    assert.equal(before.version, 3);
    assert.ok(!("avatar" in before.profiles[0]));

    let host = await start({ hostApi: "1.5" });
    const item = async () => (await host.command("companion-list")).items[0];
    const set = (avatar) => host.command("companion-avatar", { companion, avatar });
    assert.ok(!("avatar" in await item()));
    const { values } = await host.command("companion-detail", { companion });
    assert.equal(values.prompt, "Keep this.");
    assert.equal(values.starterList, "Hello");
    assert.equal(values.xp, 54);
    assert.equal(values.bondEnabled, true);
    assert.equal(values.enabled, false);
    assert.deepEqual(saved("companions.json"), before);
    const avatar = "user-avatar:0-_" + "a".repeat(61);
    await set("user-avatar:a");
    assert.deepEqual(await set(avatar), { companion, avatar });
    for (const bad of [
      "", "user-avatar:", "user-avatar:-a", "user-avatar:_a", "user-avatar:A",
      "user-avatar:../a", "user-avatar:a\n", avatar + "a", "file:///a", 1, {},
    ]) {
      assert.equal(await host.refusedCommand("companion-avatar", {
        companion, avatar: bad,
      }), "invalid_input");
    }
    assert.equal(await host.refusedCommand("companion-avatar", { companion }), "invalid_params");
    assert.equal(await host.refusedCommand("companion-detail", { companion: "missing" }), "unknown_companion");
    await host.command("companion-profile", { companion, role: "Guide" });
    await host.stop();
    host = await start({ hostApi: "1.5" });
    assert.equal((await item()).avatar, avatar);
    await set(null);
    assert.ok(!("avatar" in await item()));
    assert.deepEqual(saved("companions.json").profiles[0], { ...before.profiles[0], role: "Guide" });
  });

  it("fills nearly 96000 characters with full 32000 character blocks by default", async () => {
    const host = await start({ hostApi: "1.5" });
    await bind(host);
    for (let n = 1; n <= 3; ++n)
      await host.endTurn(CHAT, turn(n, "ab ".repeat(10590), "Done"));
    const blocks = host.packs.get(CHAT);
    const sizes = blocks.map(({ text }) => [...text].length);
    assert.ok(Math.max(...sizes) <= 32_000);
    const total = sizes.reduce((n, size) => n + size, 0);
    assert.ok(total > 95_000 && total <= 96_000, String(total));
    assert.match(packOf(host), /Done/);
    const overview = await host.command("companion-overview", {}, CHAT);
    assert.equal(overview.context.characters, total);
    assert.equal(overview.context.contextBytes, 96_000);
    assert.equal(host.stderr, "");
  });

  it("shrinks whole exchanges for UTF-8 account lists and keeps the newest", async () => {
    const host = await start({ hostApi: "1.5", settings: { contextBytes: 1000 } });
    await bind(host, { isAllowed: false });
    await change(host, "companion-profile", { timeAware: true });
    const accounts = [];
    for (let n = 10; n < 42; ++n) {
      const account = n + "🌲".repeat(124);
      accounts.push("p:" + account);
      await host.command("account-allow", { provider: "p", account }, CHAT);
    }
    const words = "я🌲".repeat(3400);
    for (let n = 1; n <= 9; ++n)
      await host.endTurn(CHAT, turn(n, words + n, "reply-" + n));
    host.notify("settings.changed", { key: "contextBytes", value: 192_000 });
    await host.settled();
    const { params } = host.calls.findLast(({ method }) => method === "context.set");
    const bytes = Buffer.byteLength(JSON.stringify(params), "utf8");
    assert.ok(bytes <= 245_760 && bytes + Buffer.byteLength(words) > 245_760, String(bytes));
    assert.deepEqual(params.allowedAccounts, accounts);
    const messages = params.blocks.filter(({ label }) => label.startsWith("Recent"));
    const texts = [];
    for (const block of messages) {
      assert.deepEqual(block.allowedAccounts, accounts);
      for (const line of block.text.split("\n")) texts.push(JSON.parse(line).text);
    }
    assert.deepEqual(texts, Array.from({ length: 8 }, (_, i) => [
      words + (i + 2), "reply-" + (i + 2),
    ]).flat());
    const preview = await host.command("context-preview", {}, CHAT);
    assert.equal(preview.omitted.exchanges, 1);
    assert.equal(count(host, "context.release"), 0);
    assert.equal(host.stderr, "");
  });
});

describe("the context pack of a chat", () => {
  it("has the character, the marker, the memories and the conversation", async () => {
    const host = await start();
    await bind(host);
    const methods = host.calls.map(({ method }) => method);
    assert.ok(
      methods.indexOf("context.bind") > methods.indexOf("chat.subscribe"),
    );
    assert.ok(methods.indexOf("context.set") > methods.indexOf("context.bind"));
    await host.endTurn(CHAT, turn(1, "My cat is called Murka.", "Nice name!"));
    await change(host, "memory-remember", { text: "Likes tea." });
    await change(host, "companion-profile", {
      role: "A patient guide",
      boundaryList: "No medical advice.; Nothing about work.",
    });
    await change(host, "trait-set", { trait: "warmth", score: 60 });
    assert.deepEqual(
      host.packs.get(CHAT).map(({ label }) => label),
      [
        "Who you are",
        "How to begin your reply",
        "What you remember, one record in a line",
        "Recent conversation, oldest first",
      ],
    );
    const text = packOf(host);
    assert.match(text, /You are Mira\.\nRole: A patient guide/);
    assert.match(text, /- No medical advice\.\n- Nothing about work\./);
    assert.match(text, /\[\[annotation:emotion=warm\]\]/);
    assert.match(text, /"memory":"Likes tea\."/);
    assert.match(text, /called Murka.*\n.*Nice name!/);
    assert.equal(pill(host).text, "Mira");
    // The operator can read the same thing.
    const preview = await host.command("context-preview", {}, CHAT);
    assert.equal(preview.text.replaceAll("\n\n", "\n"), text);
  });

  it("is new after every change and is not sent again without one", async () => {
    const host = await start();
    await bind(host);
    const refreshed = async (doIt) => {
      const before = count(host, "context.set");
      const result = await doIt();
      await host.settled();
      assert.equal(count(host, "context.set"), before + 1);
      return result;
    };
    const run = (command, args) =>
      refreshed(() => host.command(command, args, CHAT));
    await refreshed(() => host.endTurn(CHAT, turn(1, "Hello", "Hi")));
    const { memory } = await run("memory-remember", { text: "Has a dog." });
    const corrected = await run("memory-correct", {
      memory,
      text: "Has a cat.",
    });
    assert.doesNotMatch(packOf(host), /dog/);
    await run("memory-forget", { memory: corrected.memory });
    assert.doesNotMatch(packOf(host), /cat|dog/);
    await run("trait-set", { trait: "playfulness", score: 80 });
    assert.match(packOf(host), /emotion=playful/);
    await run("trait-reset", { trait: "playfulness" });
    await run("companion-profile", { style: "Short." });
    await run("account-withdraw", ACCOUNT);
    assert.doesNotMatch(packOf(host), /Hello/);
    await run("account-allow", ACCOUNT);
    for (let left = 5; left > 0; left -= 1) {
      await host.endTurn(CHAT, turn(left, "Hello", "Hi ".repeat(100)));
    }
    await refreshed(async () =>
      host.notify("settings.changed", { key: "contextBytes", value: 1000 }),
    );

    const before = count(host, "context.set");
    await change(host, "memory-inspect", {});
    await change(host, "companion-list", {});
    assert.equal(count(host, "context.set"), before);
    assert.equal(count(host, "context.bind"), 1);
  });

  it("reaches every chat of the companion", async () => {
    const host = await start();
    host.chats.add(OTHER);
    const companion = await bind(host);
    await change(host, "companion-bind", { companion }, OTHER);
    await host.endTurn(CHAT, turn(1, "I live in Oslo.", "Noted."));
    assert.match(packOf(host, OTHER), /Oslo/);
    await change(host, "memory-remember", { text: "Likes tea." }, OTHER);
    assert.match(packOf(host, CHAT), /tea/);
  });

  it("holds the character alone until an account is allowed", async () => {
    const host = await start();
    await bind(host, { isAllowed: false });
    await host.endTurn(CHAT, turn(1, "I live in Oslo.", "Noted."));
    await change(host, "memory-remember", { text: "Likes tea." });
    assert.doesNotMatch(packOf(host), /Oslo|tea/);
    assert.match(packOf(host), /You are Mira/);
    assert.equal(pill(host).text, "Mira: allow an account to share memories");
    await change(host, "account-allow", ACCOUNT);
    assert.match(packOf(host), /tea[\s\S]*Oslo/);
    assert.equal(pill(host).text, "Mira");
  });

  it("names the accounts that may have the memories and the history", async () => {
    const host = await start();
    host.chats.add(OTHER);
    const companion = await bind(host, { isAllowed: false });
    await change(host, "companion-bind", { companion }, OTHER);
    await host.endTurn(CHAT, turn(1, "I live in Oslo.", "Noted."));
    await change(host, "memory-remember", { text: "Likes tea." });
    const anyone = {
      "Who you are": undefined,
      "How to begin your reply": undefined,
    };
    const only = (...accounts) => ({
      ...anyone,
      "What you remember, one record in a line": accounts,
      "Recent conversation, oldest first": accounts,
    });
    const first = "provider-a:account-1";
    const second = "provider-a:account-2";
    assert.deepEqual(accountsOf(host), anyone);

    // The later one first: the list is in order whoever was allowed when.
    await change(host, "account-allow", SECOND);
    assert.deepEqual(accountsOf(host), only(second));
    await change(host, "account-allow", ACCOUNT);
    assert.deepEqual(accountsOf(host), only(first, second));

    // The texts stay as they are, and still the host has to hear of it.
    const before = count(host, "context.set");
    const text = packOf(host);
    await change(host, "account-withdraw", ACCOUNT);
    assert.equal(count(host, "context.set"), before + 2);
    assert.equal(packOf(host), text);
    for (const chat of [CHAT, OTHER]) {
      assert.deepEqual(accountsOf(host, chat), only(second));
    }
    const { blocks } = host.calls.findLast(
      ({ method }) => method === "context.set",
    ).params;
    assert.doesNotMatch(JSON.stringify(blocks), /account-1/);
    // Left out, and not there without a value.
    assert.deepEqual(
      blocks.map((block) => "allowedAccounts" in block),
      [false, false, true, true],
    );

    await change(host, "account-withdraw", SECOND);
    assert.deepEqual(accountsOf(host), anyone);
    assert.doesNotMatch(packOf(host), /Oslo|tea/);
  });

  it("sends the new accounts after a withdrawal while the host still answers", async () => {
    const host = await start();
    await bind(host);
    await change(host, "account-allow", SECOND);
    const { promise, resolve } = Promise.withResolvers();
    host.gate = promise;
    const sent = count(host, "context.set");
    await host.command("memory-remember", { text: "Likes tea." }, CHAT);
    await host.until(() => count(host, "context.set") > sent);
    await host.command("account-withdraw", ACCOUNT, CHAT);
    host.gate = null;
    resolve();
    await host.settled();
    assert.deepEqual(
      accountsOf(host)["What you remember, one record in a line"],
      ["provider-a:account-2"],
    );
  });

  it("names the accounts on every part of a long history, 32 at the most", async () => {
    const host = await start({ settings: { contextBytes: 64000 } });
    await bind(host, { isAllowed: false });
    for (let n = 32; n > 0; n -= 1) {
      const account = `account-${String(n).padStart(2, "0")}`;
      await host.command("account-allow", { ...ACCOUNT, account }, CHAT);
    }
    for (let n = 1; n <= 4; n += 1) {
      await host.endTurn(CHAT, turn(n, "ab ".repeat(1500), "Yes"));
    }
    const [, , ...shared] = host.packs.get(CHAT);
    assert.ok(shared.length > 1);
    for (const { allowedAccounts } of shared) {
      assert.equal(allowedAccounts.length, 32);
      assert.equal(allowedAccounts[0], "provider-a:account-01");
      assert.equal(allowedAccounts[31], "provider-a:account-32");
    }
    assert.equal(pill(host).tone, "neutral");
  });

  it("leaves out a line with a secret", async () => {
    const host = await start();
    await bind(host);
    await host.endTurn(CHAT, turn(1, `Mind the ${SECRET}`, "I will."));
    assert.match(packOf(host), /I will/);
    assert.doesNotMatch(JSON.stringify(host.calls), /hunter2/);
  });

  it("stays within the bounds of the host, whatever was said", async () => {
    // The test host refuses a pack that is over a bound.
    const host = await start({ settings: { contextBytes: 64000 } });
    await bind(host);
    await change(host, "companion-profile", {
      name: "M".repeat(80),
      role: "ro ".repeat(66).trim(),
      style: "so ".repeat(333).trim(),
      boundaries: Array.from({ length: 20 }, () => "no ".repeat(100).trim()),
    });
    const words = [
      "ab ".repeat(4500),
      "😀".repeat(3700),
      " ".repeat(8500),
      "Да ".repeat(900),
    ];
    for (const [place, text] of words.entries()) {
      const sent = count(host, "context.set");
      await host.endTurn(CHAT, turn(place + 1, `${text}.`, "Yes"));
      if ([...text].length > 8000)
        assert.equal(count(host, "context.set"), sent);
      else assert.ok(count(host, "context.set") > sent);
      assert.equal(pill(host).tone, "neutral");
      assert.match(packOf(host), /emotion=neutral/);
      assert.ok(packOf(host).isWellFormed());
    }
    for (let n = 0; n < 5; n += 1) {
      await change(host, "memory-remember", {
        text: `${n} ${"tea ".repeat(995)}cup`,
      });
    }
    assert.match(packOf(host), /tea tea/);
    assert.equal(host.stderr, "");
  });
});

describe("the account that a chat uses", () => {
  const CLI = {
    provider: "local",
    account: "default",
    names: ["local:default", "local-acp:default"],
  };
  const MANAGED = {
    provider: "example",
    account: "Work Example",
    names: ["example:work example", "example-acp:work example"],
  };
  const WITHHELD =
    'Mira: memories withheld, allow local account "default" for this chat';
  const allow = (host, { provider, account }, chat = CHAT, more = {}) =>
    change(host, "account-allow", { provider, account, ...more }, chat);

  /** A companion that remembers something, in a chat with this account. */
  async function begin(current, chat = CHAT) {
    const host = await start();
    host.accounts.set(chat, current);
    await bind(host, { isAllowed: false });
    await change(host, "memory-remember", { text: "Likes tea." });
    return host;
  }

  for (const [title, current, allowed] of [
    ["the sign-in of a CLI", CLI, "local:default"],
    ["an account by its label", MANAGED, "example:Work Example"],
  ]) {
    it(`can be allowed as the form says: ${title}`, async () => {
      const host = await begin(current);
      const answer = await allow(host, current);
      assert.deepEqual(Object.keys(answer), ["companion"]);
      assert.deepEqual(
        accountsOf(host)["What you remember, one record in a line"],
        [allowed],
      );
      assert.equal(pill(host).text, "Mira");
      const { provider, account } = current;
      await change(host, "account-withdraw", { provider, account });
      assert.doesNotMatch(packOf(host), /tea/);
      assert.equal(pill(host).text, "Mira: allow an account to share memories");
    });
  }

  it("is asked for in both forms as the host takes it", () => {
    const { contributes } = JSON.parse(
      readFileSync(join(PLUGIN, "plugin.json"), "utf8"),
    );
    for (const wanted of ["account-allow", "account-withdraw"]) {
      const { fields } = contributes.command.find(({ id }) => id === wanted);
      const [provider, account] = fields.map(({ description }) => description);
      assert.match(provider, /Short provider name.*full harness ID/);
      assert.match(account, /label, email or ID.*default.*sign-in/);
      assert.ok(Math.max(provider.length, account.length) <= 200);
    }
  });

  it("is named in the answer and the status when another one is allowed", async () => {
    const host = await begin(CLI);
    const { warning } = await allow(host, MANAGED);
    assert.equal(
      warning,
      'The account was allowed, but this chat uses local account "default". ' +
        "Mira's memories stay withheld there until you allow that account too.",
    );
    assert.equal(pill(host).text, WITHHELD);
    assert.equal(pill(host).tone, "neutral");
    assert.doesNotMatch(warning + pill(host).text, /tea/);

    // Allowed as well, the chat has the memories and nothing is left to say.
    assert.equal("warning" in (await allow(host, CLI)), false);
    assert.equal(pill(host).text, "Mira");
    await change(host, "account-withdraw", {
      provider: "local",
      account: "default",
    });
    assert.equal(pill(host).text, WITHHELD);
  });

  describe("with a new companion, which has no memories and no history", () => {
    const lastSet = (host) =>
      host.calls.findLast(({ method }) => method === "context.set").params;

    async function beginNew(current) {
      const host = await start();
      host.accounts.set(CHAT, current);
      await bind(host, { isAllowed: false });
      return host;
    }

    it("is warned of at once when another one is allowed", async () => {
      const host = await beginNew(CLI);
      // Nobody is allowed yet: the pack names no account and is everybody's.
      assert.deepEqual(Object.keys(lastSet(host)), ["chat", "blocks"]);
      assert.equal(pill(host).text, "Mira: allow an account to share memories");

      const { warning } = await allow(host, MANAGED);
      const { blocks, allowedAccounts } = lastSet(host);
      assert.deepEqual(allowedAccounts, ["example:Work Example"]);
      assert.deepEqual(
        blocks.map((block) => Object.keys(block)),
        blocks.map(() => ["label", "text"]),
      );
      assert.equal(
        warning,
        'The account was allowed, but this chat uses local account "default". ' +
          "Mira's memories stay withheld there until you allow that account too.",
      );
      assert.equal(pill(host).text, WITHHELD);
      assert.equal(pill(host).tone, "neutral");

      // The chat's own account clears both, and nothing was said meanwhile.
      const answer = await allow(host, CLI);
      assert.deepEqual(Object.keys(answer), ["companion"]);
      assert.deepEqual(lastSet(host).allowedAccounts, [
        "example:Work Example",
        "local:default",
      ]);
      assert.equal(pill(host).text, "Mira");
    });

    it("is followed when it is withdrawn, though the texts stay", async () => {
      const host = await beginNew(CLI);
      const { provider, account } = CLI;
      assert.equal((await allow(host, CLI)).warning, undefined);
      assert.equal(pill(host).text, "Mira");
      await allow(host, MANAGED);
      await change(host, "account-withdraw", { provider, account });
      assert.deepEqual(lastSet(host).allowedAccounts, ["example:Work Example"]);
      assert.equal(pill(host).text, WITHHELD);
      await change(host, "account-withdraw", {
        provider: MANAGED.provider,
        account: MANAGED.account,
      });
      assert.equal("allowedAccounts" in lastSet(host), false);
      assert.equal(pill(host).text, "Mira: allow an account to share memories");
    });

    it("is told of 32 accounts at the most, in order and each once", async () => {
      const host = await beginNew(CLI);
      for (let n = 32; n > 0; n -= 1) {
        const name = `account-${String(n).padStart(2, "0")}`;
        await host.command(
          "account-allow",
          { ...ACCOUNT, account: name },
          CHAT,
        );
      }
      assert.equal(await host.refusedCommand("account-allow", { ...ACCOUNT, account: "account-33" }, CHAT), "invalid_input");
      await allow(host, { ...ACCOUNT, account: "account-01" });
      const { allowedAccounts } = lastSet(host);
      assert.equal(allowedAccounts.length, 32);
      assert.equal(allowedAccounts[0], "provider-a:account-01");
      assert.equal(allowedAccounts[31], "provider-a:account-32");
    });
  });

  it("is looked up again when the same account is allowed once more", async () => {
    const host = await begin(MANAGED);
    assert.equal((await allow(host, MANAGED)).warning, undefined);
    host.accounts.set(CHAT, CLI);
    assert.match(
      (await allow(host, MANAGED)).warning,
      /local account "default"/,
    );
    assert.equal(pill(host).text, WITHHELD);
    host.accounts.set(CHAT, MANAGED);
    assert.equal((await allow(host, MANAGED)).warning, undefined);
    assert.equal(pill(host).text, "Mira");
  });

  it("is found out after a turn when the chat went to another account", async () => {
    const host = await begin(MANAGED);
    await allow(host, MANAGED);
    host.accounts.set(CHAT, CLI);
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    assert.equal(pill(host).text, WITHHELD);
    host.accounts.set(CHAT, MANAGED);
    await host.endTurn(CHAT, turn(2, "Hello", "Hi"));
    assert.equal(pill(host).text, "Mira");
  });

  it("counts for the open chat, or else for any chat of the companion", async () => {
    const host = await begin(MANAGED);
    host.chats.add(OTHER);
    host.accounts.set(OTHER, CLI);
    await change(host, "companion-bind", { companion: "Mira" }, OTHER);
    // The other chat shows it, and here there is nothing to warn of.
    assert.equal((await allow(host, MANAGED)).warning, undefined);
    assert.deepEqual([pill(host).chat, pill(host).text], [OTHER, WITHHELD]);
    const elsewhere = await allow(host, MANAGED, "chat-3", {
      companion: "Mira",
    });
    assert.match(
      elsewhere.warning,
      /but another chat with Mira uses local account "default"/,
    );
    assert.equal(
      (await allow(host, CLI, "chat-3", { companion: "Mira" })).warning,
      undefined,
    );
    assert.deepEqual([pill(host).chat, pill(host).text], [OTHER, "Mira"]);
  });

  it("fits in the status, however long the names are", async () => {
    const account = `${"long.name.".repeat(12)}\n@example.invalid`;
    const host = await begin({ provider: "p".repeat(60), account, names: [] });
    await change(host, "companion-profile", { name: "M".repeat(80) });
    const { warning } = await allow(host, MANAGED);
    // The test host holds the status to its bound.
    assert.match(
      pill(host).text,
      /^M+…: memories withheld, allow p+… account "long\.name\..*…" for this chat$/,
    );
    assert.doesNotMatch(warning + pill(host).text, /\p{Cc}/u);
  });

  it("is still warned of when the host cannot name it", async () => {
    const host = await begin({ names: [] });
    assert.match(
      (await allow(host, MANAGED)).warning,
      /uses another account\./,
    );
    assert.equal(
      pill(host).text,
      "Mira: memories withheld, allow the account of this chat",
    );
  });

  it("is not guessed when an older host does not tell", async () => {
    const host = await start();
    await bind(host, { isAllowed: false });
    await change(host, "memory-remember", { text: "Likes tea." });
    const answer = await allow(host, CLI);
    assert.deepEqual(Object.keys(answer), ["companion"]);
    assert.equal(pill(host).text, "Mira");
    assert.match(packOf(host), /tea/);
  });
});

describe("the chat that the plugin keeps", () => {
  const toggle = (host, on) =>
    host.call("command.invoke", { command: "enabled", chat: CHAT, on });

  it("is bound when it is on and has a companion, and not before", async () => {
    const host = await start();
    await toggle(host, true);
    await host.settled();
    assert.equal(count(host, "context.bind"), 0);
    await bind(host);
    assert.ok(host.packs.has(CHAT));
  });

  it("is let go when the companion is released", async () => {
    const host = await start();
    await bind(host);
    await change(host, "companion-unbind", { release: "chat" });
    assert.equal(count(host, "context.release"), 1);
    assert.equal(host.packs.has(CHAT), false);
    // The next companion gets nothing of the one before.
    await host.command("companion-create", { name: "Otto" });
    await change(host, "companion-bind", { companion: "Otto" });
    assert.match(packOf(host), /You are Otto/);
  });

  it("is let go when it is switched off, and kept again when it is on", async () => {
    const host = await start();
    await bind(host);
    await host.switchOff(CHAT);
    await host.settled();
    assert.equal(count(host, "context.release"), 1);
    assert.equal(host.packs.has(CHAT), false);
    await host.command("memory-remember", { companion: "Mira", text: "Tea." });
    await host.settled();
    assert.equal(host.packs.has(CHAT), false);
    host.chats.add(CHAT);
    await toggle(host, true);
    await host.settled();
    assert.match(packOf(host), /Tea\./);
    assert.equal(count(host, "context.bind"), 2);
  });

  it("is let go when the host takes it back without a word before", async () => {
    const host = await start();
    await bind(host);
    host.notify("chat.revoked", { chat: CHAT });
    host.chats.delete(CHAT);
    await host.settled();
    assert.equal(count(host, "context.release"), 0);
    const sent = count(host, "context.set");
    await host.command("memory-remember", { companion: "Mira", text: "Tea." });
    await host.settled();
    assert.equal(count(host, "context.set"), sent);
  });

  it("is let go when that is asked while the host still answers", async () => {
    const host = await start();
    await host.command("companion-create", { name: "Mira" });
    await host.command("companion-bind", { companion: "Mira" }, CHAT);
    await host.until(({ method }) => method === "chat.subscribe");
    const { promise, resolve } = Promise.withResolvers();
    await host.until(({ method }) => method === "context.bind");
    host.gate = promise;
    host.command("memory-remember", { text: "Likes tea." }, CHAT);
    await host.command("companion-unbind", { release: "chat" }, CHAT);
    host.gate = null;
    resolve();
    await host.settled();
    assert.equal(host.packs.has(CHAT), false);
  });

  it("is bound again after a restart", async () => {
    let host = await start();
    await bind(host);
    await change(host, "memory-remember", { text: "Likes tea." });
    assert.equal(await host.stop(), 0);
    host = await start();
    await host.settled();
    assert.match(packOf(host), /tea/);
  });

  it("says so when another plugin keeps the chat", async () => {
    const host = await start();
    host.taken.add(CHAT);
    await bind(host);
    assert.deepEqual(pill(host), {
      contribution: "status",
      chat: CHAT,
      visible: true,
      text: "Mira cannot add its memories to this chat",
      tone: "error",
    });
    // The turns are still recorded, and the next change tries again.
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    host.taken.clear();
    await change(host, "memory-remember", { text: "Likes tea." });
    assert.match(packOf(host), /tea[\s\S]*Hello/);
    assert.equal(pill(host).text, "Mira");
  });
});

describe("a pack that the host refuses", () => {
  it("does not leave the old one with a forgotten memory in place", async () => {
    const host = await start();
    await bind(host, { name: "M ".repeat(40).trim() });
    const text = "Likes tea.";
    const { memory } = await change(host, "memory-remember", { text });
    assert.match(packOf(host), /tea/);
    host.refusesPacks = true;
    await change(host, "memory-forget", { memory });
    assert.equal(host.packs.has(CHAT), false);
    assert.equal(pill(host).tone, "error");
    host.refusesPacks = false;
    await change(host, "trait-set", { trait: "warmth", score: 60 });
    assert.match(packOf(host), /emotion=warm/);
    assert.equal(pill(host).tone, "neutral");
  });
});

describe("a host or a package that offers less", () => {
  /** The test host fails on a call that it or the package does not offer. */
  async function useAll(host) {
    await bind(host);
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    await change(host, "memory-remember", { text: "Likes tea." });
    await change(host, "companion-unbind", { release: "chat" });
    await change(host, "companion-bind", { companion: "Mira" });
    for (const [command, args] of [
      ["history-import", {}],
      ["initiative-claim", { deliver: "chat" }],
      ["initiative-claim", { deliver: "notice" }],
    ]) {
      assert.equal(
        await host.refusedCommand(command, args, CHAT),
        "not_offered",
      );
    }
    assert.deepEqual(
      new Set(host.calls.map(({ method }) => method)),
      new Set([
        "chat.subscribe",
        "chat.unsubscribe",
        "chat.readTurn",
        "ui.setState",
      ]),
    );
    assert.equal(pill(host).text, "Mira");
  }

  it("gets no call of API 1.2 under 1.0 or 1.1", async () => {
    await useAll(await start({ hostApi: "1.0" }));
    dataDir = join(mkdtempSync(join(TEMPORARY, "root-")), "gen-1");
    await useAll(await start({ hostApi: "1.1" }));
  });

  it("gets none from the 0.1.0 package, which did not ask for them", async () => {
    const folder = mkdtempSync(join(TEMPORARY, "old-"));
    const { zip } = build(fixtureFiles("0.1.0"));
    for (const [name, content] of readZip(zip)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true });
      writeFileSync(join(folder, name), content);
    }
    await useAll(await start({ plugin: folder }));
  });

  it("refuses a version that it cannot read", async () => {
    const host = new TestHost(PLUGIN);
    hosts.push(host);
    assert.equal(
      await host.refusal("initialize", { hostApi: "new", dataDir }),
      "invalid_params",
    );
  });
});

describe("speaking first", () => {
  const claim = (host, deliver) =>
    host.command("initiative-claim", { deliver }, CHAT);

  it("starts a turn in the chat that nobody takes for the operator's", async () => {
    let host = await start();
    const companion = await bind(host);
    await change(host, "memory-remember", { text: "Likes tea." });
    host = await letSpeakFirst(host, companion);
    const claimed = await claim(host, "chat");
    assert.equal(claimed.delivered, "chat");
    const { params } = host.calls.find(({ method }) => method === "chat.send");
    assert.deepEqual(Object.keys(params), ["chat", "text", "guard"]);
    assert.equal(params.guard.activity, undefined);
    assert.equal(params.chat, CHAT);
    assert.match(params.text, /^\[Sent by the Companions plugin, not by/);
    assert.match(params.text, /\[\[annotation:emotion=neutral\]\]/);
    assert.doesNotMatch(params.text, /tea/);

    // The host stores it like a message of the operator's.
    await answer(host, "Good morning!");
    assert.match(packOf(host), /Good morning/);
    assert.doesNotMatch(packOf(host), /Sent by the Companions/);
    const file = join(dataDir, "histories", `${companion}.json`);
    assert.doesNotMatch(readFileSync(file, "utf8"), /Sent by the Companions/);
  });

  it("takes the operator's Stop for an answer and does not try again", async () => {
    let host = await start();
    host = await letSpeakFirst(host, await bind(host));
    host.stopped.add(CHAT);
    const { paused, delivered } = await claim(host, "chat");
    assert.equal(paused.reason, "operator_stop");
    assert.equal(delivered, undefined);
    await host.settled();
    assert.equal(count(host, "chat.send"), 0);
    assert.equal((await claim(host, "chat")).paused.reason, "operator_stop");
    assert.equal(count(host, "chat.send"), 0);
    // Nothing ran, so nothing waits for a figure.
    const budget = await host.command("budget-show", {}, CHAT);
    assert.equal(budget.used.tokens, 0);
  });

  it("reports any other refusal once, in words", async () => {
    let host = await start();
    host = await letSpeakFirst(host, await bind(host));
    host.chats.delete(CHAT);
    const { error } = await host.request("command.invoke", {
      command: "initiative-claim",
      args: { deliver: "chat" },
      chat: CHAT,
    });
    assert.equal(error.data.code, "withheld");
    assert.match(error.message, /account/);
    assert.equal(count(host, "chat.send"), 0);
  });

  it("shows a notice with a name in it and nothing that was said", async () => {
    let host = await start();
    const companion = await bind(host);
    await change(host, "memory-remember", { text: "Likes tea." });
    host = await letSpeakFirst(host, companion);
    assert.equal((await claim(host, "notice")).delivered, "notice");
    const notices = host.calls.filter(({ method }) => method === "notify.show");
    assert.deepEqual(
      notices.map(({ params }) => params),
      [{ text: "Mira would like to talk to you." }],
    );
    assert.equal(count(host, "chat.send"), 0);
  });

  it("reaches for nothing when it is not asked to or may not speak", async () => {
    const host = await start();
    await bind(host);
    assert.equal((await claim(host, "chat")).paused.reason, "initiative_off");
    assert.equal((await claim(host, "none")).paused.reason, "initiative_off");
    assert.equal(
      await host.refusedCommand("initiative-claim", { deliver: "loud" }, CHAT),
      "invalid_params",
    );
    assert.equal(count(host, "chat.send") + count(host, "notify.show"), 0);
  });
});

describe("earlier turns of a chat", () => {
  it("come in when the operator asks, page by page and once", async () => {
    const host = await start();
    await bind(host);
    for (let n = 1; n <= 120; n += 1) {
      const said = turn(n, `Question ${n}`, "Yes", { outcome: "unknown" });
      host.turns.set(said.turn, said);
    }
    const last = turn(121, "Now", "Sure");
    host.turns.set("turn-122", turn(122, "Wait", "", { outcome: "running" }));
    await host.endTurn(CHAT, last);
    assert.equal(count(host, "chat.turns"), 0);
    const known = await change(host, "history-import", {});
    assert.equal(known.added, 120);
    assert.equal(known.more, false);
    assert.equal(count(host, "chat.turns"), 3);
    assert.match(packOf(host), /Question 120[\s\S]*Now/);
    assert.equal((await change(host, "history-import", {})).added, 0);
    const { companions } = await host.command("companion-list");
    assert.equal(companions[0].turns, 121);
  });

  it("need a companion in a chat that is on", async () => {
    const host = await start();
    const read = () => host.refusedCommand("history-import", {}, CHAT);
    assert.equal(await read(), "chat_unbound");
    await bind(host);
    host.chats.delete(CHAT);
    assert.equal(await read(), "not_read");
  });
});

describe("a council set up from one chat", () => {
  const PERSONAS = ["Mira", "Otto", "Vera"].map((name) => ({
    locator: `persona-${name}`,
    name,
    instructions: `You are ${name}.`,
  }));

  /** Three members with personas and accounts, all from the chat that is open. */
  async function gather(host) {
    for (const { name, locator } of PERSONAS) {
      await host.command("companion-create", { name });
      const bound = await host.command(
        "companion-bind",
        { companion: name, persona: locator, personas: PERSONAS },
        CHAT,
      );
      assert.equal(bound.persona, locator);
      assert.equal(bound.inThisChat, false);
      const provider = `provider-${name}`;
      const args = { companion: name, provider, account: "account-1" };
      await host.command("account-allow", args, CHAT);
    }
    const args = { topic: "Where to plant?", memberNames: "Mira, otto, Vera" };
    return host.command("council-create", { ...args, rounds: 2 }, CHAT);
  }

  it("links every member to its persona and leaves the chat alone", async () => {
    const host = await start();
    const { members, limits } = await gather(host);
    await host.settled();
    assert.deepEqual(
      members.map(({ provider }) => provider),
      ["provider-Mira", "provider-Otto", "provider-Vera"],
    );
    assert.equal(limits.rounds, 2);
    const { companions } = await host.command("companion-list");
    assert.ok(companions.every(({ chats }) => chats.length === 0));
    assert.deepEqual(host.calls, []);
    // The chat is still free, and one of them can have it.
    await change(host, "companion-bind", { companion: "Vera" });
    assert.match(packOf(host), /You are Vera/);
    const both = { companion: "Otto", persona: "persona-Otto", bindChat: true };
    assert.equal(
      await host.refusedCommand("companion-bind", both, CHAT),
      "invalid_params",
    );
    assert.equal(
      await host.refusedCommand("companion-bind", { companion: "Otto" }, CHAT),
      "chat_taken",
    );
  });

  it("asks for a first view in the member's own chat, and heeds Stop", async () => {
    const host = await start({ hostApi: "1.5" });
    host.accounts.set(CHAT, { provider: "provider-Mira", account: "account-1", names: ["provider-mira:account-1"] });
    const { council } = await gather(host);
    const next = {
      council,
      action: "next",
      personas: PERSONAS,
      deliver: "chat",
    };
    const refused = (args) => host.refusedCommand("council-round", args, CHAT);
    assert.equal(await refused(next), "invalid_params");
    const toMira = { ...next, companion: "Mira" };
    assert.equal(await refused(toMira), "member_without_chat");
    await change(host, "companion-bind", { companion: "Mira" });

    host.stopped.add(CHAT);
    const stopped = await host.command("council-round", toMira, CHAT);
    assert.equal(stopped.paused.reason, "operator_stop");
    assert.equal(stopped.request, undefined);
    assert.equal(count(host, "chat.send"), 0);
    const { turns } = await host.command("council-status", { council });
    assert.equal(turns.length, 0);

    host.stopped.clear();
    await host.endTurn(CHAT, turn(99, "Continue", "Okay", { startedAt: Date.now() + 1 }));
    const asked = await host.command("council-round", toMira, CHAT);
    assert.equal(asked.delivered, "chat");
    assert.equal(count(host, "chat.send"), 1);
    const { params } = host.calls.findLast(
      ({ method }) => method === "chat.send",
    );
    assert.equal(params.chat, CHAT);
    assert.equal(params.guard.activity, true);
    assert.match(params.text, /Where to plant\?/);

    const held = {
      council,
      action: "hold",
      turn: asked.request.turn,
      answerText: "PRIVATEWORD, by the wall.",
      deliver: "notice",
    };
    assert.equal(await refused(held), "busy");
    await answer(host, { text: held.answerText });
    await host.command("council-round", {
      council, action: "discard", turn: held.turn, deliver: "notice",
    }, CHAT);
    const { params: notice } = await host.until(
      ({ method }) => method === "notify.show",
    );
    assert.deepEqual(notice, { text: "A council has taken a step." });
  });
});

const current = { ...ACCOUNT, names: ["provider-a:account-1"] };
const sends = (host) =>
  host.calls
    .filter(({ method }) => method === "chat.send")
    .map(({ params }) => params);
const notices = (host) =>
  host.calls
    .filter(({ method }) => method === "notify.show")
    .map(({ params }) => params.text);
const saved = (file) => JSON.parse(readFileSync(join(dataDir, file)));
const state = (id) => saved(`autonomy/${id}.json`);
const lastEntry = (id) => state(id).budget.entries.at(-1);

async function answer(host, data, index = host.accepted.length - 1) {
  const { chat, text, turn: admitted } = host.accepted[index];
  const exchange = turn(
    100 + index,
    text,
    typeof data === "string" ? data : JSON.stringify(data),
    { lineage: chat, turn: admitted },
  );
  await host.endTurn(chat, exchange);
  return exchange;
}

async function ready(options = {}) {
  const host = await start({ hostApi: "1.5", ...options });
  host.accounts.set(CHAT, current);
  const id = await bind(host);
  return { host, id };
}

describe("rich profiles and management", () => {
  it("refreshes only the private greeting at the return threshold without sending", async () => {
    const { host } = await ready({
      tickMs: 25,
      settings: { initiativePollSeconds: 3600 },
    });
    const current = () =>
      host.packs.get(CHAT).find((block) => block.label === "Current context");
    assert.equal(current(), undefined);
    await change(host, "companion-profile", {
      timeAware: true,
      starterList: "A first greeting",
      returnerList: "A return greeting",
      returnAfterMinutes: 15,
    });
    assert.match(current().text, /first greeting/);
    assert.deepEqual(current().allowedAccounts, ["provider-a:account-1"]);
    await host.endTurn(
      CHAT,
      turn(1, "Hey", "Hi", { startedAt: Date.now() - 900000 + 600 }),
    );
    assert.match(current().text, /recent/);
    assert.doesNotMatch(current().text, /greeting/);
    await host.until(
      ({ method, params }) =>
        method === "context.set" &&
        params.blocks.some((one) => one.text.includes("A return greeting")),
    );
    assert.match(current().text, /return greeting/);
    assert.equal(sends(host).length, 0);
    await change(host, "account-withdraw", ACCOUNT);
    assert.equal(current(), undefined);
    assert.doesNotMatch(packOf(host), /greeting/);
  });

  it("fits a full profile and private stage into the host bounds", async () => {
    const { host } = await ready({ hostApi: "1.4", settings: { contextBytes: 64000 } });
    await change(host, "companion-profile", {
      name: "n".repeat(80),
      role: "r".repeat(200),
      style: ".".repeat(1500),
      prompt: "p.".repeat(4000),
      goals: Array(20).fill("g.".repeat(150)),
      boundaries: Array(20).fill("b.".repeat(150)),
      starterList: "s".repeat(200),
    });
    const stages = [
      {
        min: 0,
        name: "First",
        guidance: "g".repeat(512),
        rubric: "Never in the pack",
      },
      { min: 99, name: "Not yet" },
    ];
    await change(host, "bond-set", { enabled: true, rules: { stages } });
    const blocks = host.packs.get(CHAT);
    const block = blocks.find((one) => one.label === "Current context");
    assert.ok(block.text.length <= 1024);
    assert.match(block.text, /Stage: First/);
    assert.match(block.text, /g{512}/);
    assert.doesNotMatch(
      block.text,
      /Never in the pack|Not yet|score|rubric|\d\d:\d\d/i,
    );
    assert.deepEqual(block.allowedAccounts, ["provider-a:account-1"]);
    assert.ok(
      blocks.length <= 8 && blocks.every((one) => one.text.length <= 8000),
    );
    assert.ok(
      blocks.reduce((total, one) => total + one.text.length, 0) <= 24000,
    );
  });

  it("chunks a maximal profile and still fits the chat budget", async () => {
    const host = await start({
      hostApi: "1.4",
      settings: { contextBytes: 64000 },
    });
    const { companion } = await host.command("companion-create", {
      name: "North",
      role: "Guide",
      style: "a.".repeat(750),
      prompt: "b.".repeat(2500),
      goals: Array(20).fill("c.".repeat(150)),
      boundaries: Array(20).fill("d.".repeat(150)),
    });
    await change(host, "companion-bind", { companion });
    await change(host, "account-allow", ACCOUNT);
    await host.endTurn(CHAT, turn(1, "hello", "welcome"));
    const blocks = host.packs.get(CHAT);
    assert.ok(blocks.length >= 5 && blocks.length <= 8);
    assert.ok(blocks.every(({ text }) => text.length <= 8000));
    assert.ok(blocks.reduce((n, one) => n + one.text.length, 0) <= 24000);
    assert.match(packOf(host), /Instructions: (b\.){2500}/);
    assert.match(packOf(host), /Goals:[\s\S]*(c\.){150}/);
    const result = await change(host, "companion-profile", {
      prompt: "new\r\nline",
      goalList: "one; two\nthree",
    });
    assert.equal(result.prompt, "new\nline");
    assert.deepEqual(result.goals, ["one", "two", "three"]);
    assert.match(packOf(host), /new\nline/);
  });

  it("moves the primary, refuses a live member, releases every chat and reopens ended councils", async () => {
    const { host, id } = await ready();
    const second = await host.command("companion-create", {
      name: "East",
      goalList: "Help",
      boundaryList: "One;Two",
    });
    await host.command("account-allow", {
      ...ACCOUNT,
      companion: second.companion,
    });
    await host.command("companion-primary", { companion: "East" });
    assert.equal((await host.command("companion-list")).items[0].name, "East");
    host.chats.add(OTHER);
    await change(host, "companion-bind", { companion: id }, OTHER);
    await host.command("initiative-set", { companion: id, enabled: true });
    const { council } = await host.command("council-create", {
      memberNames: "Mira, East",
      topic: "Test",
    });
    const remove = { companion: id };
    assert.equal(
      await host.refusedCommand("companion-delete", remove),
      "council_member",
    );
    await host.command("council-steer", { council, action: "pause" });
    assert.equal(
      await host.refusedCommand("companion-delete", remove),
      "council_member",
    );
    await host.command("council-steer", { council, action: "end" });
    await change(host, "companion-delete", remove);
    assert.equal(host.packs.size, 0);
    for (const folder of ["autonomy", "histories"]) {
      assert.throws(() => saved(`${folder}/${id}.json`), { code: "ENOENT" });
    }
    await host.stop();
    const again = await start();
    assert.equal(
      (await again.command("council-status", { council })).status,
      "ended",
    );
    assert.deepEqual(
      (await again.command("companion-list")).items.map(({ name }) => name),
      ["East"],
    );
  });
});

describe("scheduled delivery", () => {
  async function due(deliver, stopped = false, enabled = true) {
    const { host, id } = await ready();
    await host.command("initiative-set", { deliver, enabled }, CHAT);
    await host.stop();
    const file = join(dataDir, "autonomy", id + ".json");
    const data = state(id);
    data.initiative.enabledAt = Date.now() - DAY;
    writeFileSync(file, JSON.stringify(data));
    const next = await start({ hostApi: "1.5", tickMs: 35 });
    if (stopped) next.stopped.add(CHAT);
    next.accounts.set(CHAT, current);
    await next.call("ping");
    return { host: next, id };
  }

  it("claims once, ignores unrelated turns and settles only its own reply", async () => {
    const { host, id } = await due("chat");
    await host.until(({ method }) => method === "chat.send");
    assert.equal(lastEntry(id).settled, false);
    await host.endTurn(CHAT, turn(1, "Other", "Unrelated"));
    assert.equal(lastEntry(id).settled, false);
    await answer(host, "Hello");
    assert.equal(lastEntry(id).settled, true);
    assert.equal(sends(host).length, 1);
    assert.match(packOf(host), /Hello/);
  });

  it("skips a due tick while sleep owns the chat", async () => {
    const { host, id } = await ready();
    await host.endTurn(CHAT, turn(1, "Test", "Fine"));
    assert.equal(
      await host.refusedCommand("initiative-set", { deliver: "none" }, CHAT),
      "invalid_input",
    );
    await host.command(
      "initiative-set",
      { enabled: true, everyMinutes: 15 },
      CHAT,
    );
    await host.stop();
    const data = state(id);
    data.initiative.enabledAt = Date.now() - DAY;
    writeFileSync(
      join(dataDir, "autonomy", id + ".json"),
      JSON.stringify(data),
    );
    const next = await start({ hostApi: "1.5", tickMs: 300 });
    next.accounts.set(CHAT, current);
    await next.settled();
    await next.command("sleep-run", {}, CHAT);
    await new Promise((done) => setTimeout(done, 360));
    assert.equal(sends(next).length, 1);
    assert.equal(state(id).initiative.lastAt, null);
    await answer(next, { summaries: ["Saved."] });
    await next.until(
      ({ method }) => method === "chat.send" && sends(next).length === 2,
    );
    assert.match(sends(next)[1].text, /speak first/);
  });

  it("uses a notice with no model usage", async () => {
    const { host, id } = await due("notice");
    await host.until(({ method }) => method === "notify.show");
    assert.equal(sends(host).length, 0);
    assert.equal(lastEntry(id).amounts.tokens, 0);
    assert.equal(lastEntry(id).settled, true);
  });

  it("honors Stop and releases the reservation", async () => {
    const { host, id } = await due("chat", true);
    await host.until(({ method }) => method === "chat.sendGuard");
    await host.settled();
    assert.equal(
      (await host.command("initiative-show", {}, CHAT)).stopped,
      true,
    );
    assert.equal(state(id).budget.entries.length, 0);
  });

  it("never sends while disabled or with a closed feed", async () => {
    const { host } = await due("chat", false, false);
    await new Promise((done) => setTimeout(done, 90));
    assert.equal(sends(host).length, 0);
    await host.switchOff(CHAT);
    await host.command("initiative-set", { companion: "Mira", enabled: true });
    await new Promise((done) => setTimeout(done, 90));
    assert.equal(sends(host).length, 0);
  });
});

describe("automatic sleep", () => {
  for (const action of ["undo", "forget"]) {
    it(
      "commits an evidenced bond change and reverses it on " + action,
      async () => {
        const { host, id } = await ready();
        const stages = [
          { min: 0, name: "First", rubric: "Evaluate listening." },
          { min: 20, name: "Next", guidance: "Mention earlier plans." },
        ];
        const score = async () =>
          (await host.command("bond-show", {}, CHAT)).bond.score;
        await change(host, "bond-set", {
          enabled: true,
          rules: { stages },
          score: 10,
        });
        await host.endTurn(
          CHAT,
          turn(1, "Please listen", "I will", { startedAt: Date.now() }),
        );
        await host.command("sleep-run", {}, CHAT);
        assert.match(sends(host)[0].text, /bondDelta[\s\S]*Evaluate listening/);
        assert.doesNotMatch(packOf(host), /Evaluate listening/);
        await answer(host, {
          summaries: ["Listening matters.", "Respond with care."],
          bondDelta: 12,
        });
        assert.equal(await score(), 10);
        await approve(host);
        assert.equal(await score(), 22);
        const { bond, sleep } = state(id);
        assert.equal(sleep.run, null);
        assert.equal(bond.evaluations.length, 1);
        const [evaluation] = bond.evaluations;
        assert.equal(evaluation.delta, 12);
        assert.equal(evaluation.run, sleep.reports[0].run);
        assert.deepEqual(
          evaluation.memories,
          sleep.reports[0].batches[0].memories,
        );
        assert.match(packOf(host), /Stage: Next/);
        if (action === "undo")
          await change(host, "sleep-undo", { run: evaluation.run });
        else
          await change(host, "memory-forget", {
            memory: evaluation.memories[1],
          });
        assert.equal(await score(), 10);
        assert.match(packOf(host), /Stage: First/);
      },
    );
  }

  it("ignores unsolicited progress for a memory-only batch", async () => {
    const { host, id } = await ready();
    await change(host, "bond-set", { enabled: true });
    await change(host, "memory-remember", { text: "Plant basil." });
    await host.command("sleep-run", {}, CHAT);
    assert.doesNotMatch(sends(host)[0].text, /bondDelta/);
    await answer(host, { summaries: ["Basil matters."], bondDelta: 20 });
    await approve(host);
    assert.deepEqual(state(id).bond.evaluations, []);
    assert.equal(state(id).sleep.reports[0].outcome, "committed");
  });

  it("resumes and commits several batches with evidence, never imports the tasks", async () => {
    const { host, id } = await ready();
    await host.endTurn(CHAT, turn(1, "word ".repeat(2200), "yes"));
    await host.endTurn(CHAT, turn(2, "more ".repeat(2200), "ok"));
    await host.command("sleep-start", {}, CHAT);
    const result = await host.command("sleep-run", {}, CHAT);
    assert.equal(result.batches, 2);
    assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "busy");
    assert.equal(sends(host)[0].guard.activity, true);
    assert.match(
      sends(host)[0].text,
      /^\[Sent [^\n]+\n\[companions:internal=sleep\]/,
    );
    const first = await answer(host, {
      summaries: ["First detail."],
      drift: [{ trait: "warmth", step: 4 }],
    });
    assert.equal(sends(host).length, 2);
    await host.endTurn(CHAT, first);
    assert.equal(lastEntry(id).settled, false);
    await answer(host, { summaries: ["Second detail."] });
    await approve(host);
    const [report] = (await host.command("sleep-show", {}, CHAT)).reports;
    assert.equal(report.outcome, "committed");
    assert.equal(report.memories.length, 2);
    assert.ok(state(id).budget.entries.every(({ settled }) => settled));
    assert.equal(
      (await host.command("trait-show", {}, CHAT)).traits[0].score,
      4,
    );
    assert.match(packOf(host), /First detail/);
    assert.match(notices(host)[0], /Review/);
    assert.equal((await host.command("history-import", {}, CHAT)).added, 0);
    assert.equal((await host.command("companion-list")).companions[0].turns, 2);
    await host.command("sleep-undo", { run: report.run }, CHAT);
    assert.equal(
      (await host.command("trait-show", {}, CHAT)).traits[0].score,
      0,
    );
  });

  for (const [label, data] of [
    ["malformed", "not valid"],
    ["secret", { summaries: [SECRET] }],
    [
      "unsupported drift",
      { summaries: [], drift: [{ trait: "warmth", step: 4 }] },
    ],
  ])
    it(`cancels a ${label} reply without touching history`, async () => {
      const { host, id } = await ready();
      await host.endTurn(CHAT, turn(1, "Test", "Fine"));
      const before = saved(`histories/${id}.json`);
      await host.command("sleep-run", {}, CHAT);
      await answer(host, data);
      assert.equal(state(id).sleep.reports[0].outcome, "cancelled");
      assert.ok(lastEntry(id).settled);
      assert.deepEqual(saved(`histories/${id}.json`), before);
      assert.deepEqual(notices(host), [
        "Sleep stopped. Check the sleep report.",
      ]);
      assert.doesNotMatch(host.stderr, /hunter2/);
    });

  it("refuses an account change, a closed chat and a turn cap", async () => {
    const { host } = await ready();
    await host.endTurn(CHAT, turn(1, "Test", "Fine"));
    host.accounts.set(CHAT, { ...SECOND, names: ["provider-a:account-2"] });
    assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "withheld");
    host.accounts.set(CHAT, current);
    await host.command("budget-set", { turns: 0 }, CHAT);
    assert.equal(
      (await host.command("sleep-run", {}, CHAT)).paused.reason,
      "cap_reached",
    );
    await host.switchOff(CHAT);
    assert.equal(
      await host.refusedCommand("sleep-run", { companion: "Mira" }),
      "chat_required",
    );
    assert.equal(sends(host).length, 0);
  });

  it("keeps checkpoints across deactivation and ignores replay while a job is pending", async () => {
    const { host, id } = await ready();
    await host.endTurn(CHAT, turn(1, "Summarize this", "Okay"));
    const first = await host.command("sleep-run", {}, CHAT);
    const exchange = turn(2, sends(host)[0].text, "invalid", {
      turn: host.accepted[0].turn,
    });
    host.turns.set(exchange.turn, exchange);
    host.event("turn.ended", CHAT, { turn: exchange.turn, replay: true });
    await host.settled();
    assert.equal(lastEntry(id).settled, false);
    await host.stop();
    const again = await start({ hostApi: "1.5" });
    again.accounts.set(CHAT, current);
    await again.settled();
    assert.equal(await again.refusedCommand("sleep-run", {}, CHAT), "unresolved");
    assert.equal(sends(again).length, 0);
    assert.equal(state(id).sleep.run.attempt, first.attempt);
    await again.endTurn(CHAT, exchange);
    assert.equal(
      (await again.command("companion-list")).companions[0].turns,
      1,
    );
  });

  it("withdraws an in-flight sleep and ignores the late reply", async () => {
    const { host, id } = await ready();
    await host.endTurn(CHAT, turn(1, "Test", "Fine"));
    await host.command("sleep-run", {}, CHAT);
    await change(host, "account-withdraw", ACCOUNT);
    await answer(host, { summaries: ["Must never be saved."] });
    assert.equal(state(id).sleep.reports[0].outcome, "cancelled");
    assert.equal(
      (await host.command("memory-inspect", {}, CHAT)).memories.length,
      0,
    );
    assert.ok(lastEntry(id).settled);
  });

  it("runs once during an opted-in quiet window", async () => {
    const { host } = await ready({ tickMs: 35 });
    await host.endTurn(CHAT, turn(1, "Test", "Fine"));
    const hour = (n) =>
      String((new Date().getHours() + n) % 24).padStart(2, "0") + ":00";
    await host.command(
      "budget-set",
      { quietTimes: `${hour(22)}-${hour(2)}` },
      CHAT,
    );
    await new Promise((done) => setTimeout(done, 90));
    assert.equal(sends(host).length, 0);
    host.notify("settings.changed", {
      key: "autoSleepInQuietHours",
      value: true,
    });
    await host.until(({ method }) => method === "chat.send");
    await answer(host, { summaries: ["Detail"] });
    await host.endTurn(CHAT, turn(103, "More", "Another"));
    await new Promise((done) => setTimeout(done, 90));
    assert.equal(sends(host).length, 1);
    assert.match(notices(host)[0], /Review/);
  });
});

describe("automatic councils", () => {
  const topic = "Where should the garden go?";
  async function room(autoRun = false, rounds = 3) {
    const { host, id } = await ready();
    host.chats.add(OTHER);
    host.accounts.set(OTHER, current);
    await bind(host, { name: "East", chat: OTHER });
    const { council } = await host.command("council-create", {
      memberNames: "Mira, East",
      topic,
      autoRun,
      rounds,
    });
    const status = () => host.command("council-status", { council });
    return { host, id, council, status };
  }

  const fenced = (data, tag = "json") =>
    ["```" + tag, JSON.stringify(data), "```"].join("\n");

  it("accepts fenced council replies and keeps dissent verbatim", async () => {
    const { host, council, status } = await room(false, 1);
    await host.command("council-run", { council });
    const first = fenced({ text: "Inside.", dissent: "", sources: [] });
    await answer(host, "  [[annotation:emotion=warm]]\n " + first + "  \n");
    const opening = await status();
    assert.equal(opening.status, "running");
    assert.equal(opening.entries.at(-1).text, "Inside.");
    assert.equal(opening.entries.at(-1).dissent, null);
    const dissent = "  Too dark.\n";
    await answer(host, fenced({ text: "Outside.", dissent, sources: [] }, ""));
    const sources = [(await status()).entries.at(-1).id];
    await answer(host, fenced({ text: "Outside.", dissent: "", sources }));
    const result = await status();
    assert.equal(result.status, "ended");
    assert.deepEqual(result.entries.at(-1).sources, sources);
    assert.equal(result.entries.at(-1).dissents[0].text, dissent);
  });

  it("treats whitespace-only dissent as absent in plain JSON", async () => {
    const { host, status } = await room(true);
    await answer(host, { text: "Inside.", dissent: " \t\n" });
    const result = await status();
    assert.equal(result.turns[0].status, "published");
    assert.equal(result.entries.at(-1).dissent, null);
  });

  for (const [label, reply] of [
    ["broken JSON", '```json\n{"text":}\n```'],
    ["trailing prose", fenced({ text: "Inside." }) + "\nDone."],
    ["two blocks", [fenced({ text: "A" }), fenced({ text: "B" })].join("\n")],
  ]) {
    it(`rejects fenced replies with ${label}`, async () => {
      const { host, status } = await room(true);
      await answer(host, reply);
      const result = await status();
      assert.equal(result.status, "paused");
      assert.equal(result.entries.length, 1);
      assert.match(host.stderr, /task refused: invalid_reply/);
    });
  }

  it("keeps openings blind, critiques, discusses and cites the synthesis", async () => {
    const { host, status, council } = await room(true);
    assert.equal(sends(host)[0].guard.activity, true);
    assert.match(
      sends(host)[0].text,
      /^\[Sent [^\n]+\n\[companions:internal=council\]/,
    );
    assert.match(sends(host)[0].text, /opening/);
    await answer(host, { text: "Near the path.", dissent: "Avoid the south." });
    assert.equal(sends(host)[1].chat, OTHER);
    assert.doesNotMatch(sends(host)[1].text, /Near the path|Avoid the south/);
    await answer(host, { text: "By the wall." });
    assert.match(sends(host)[2].text, /critique[\s\S]*By the wall/);
    await answer(host, { text: "Too little light." });
    await answer(host, { text: "Too much water." });
    assert.match(sends(host)[4].text, /dialogue/);
    await answer(host, { text: "Choose the north." });
    await answer(host, { text: "Agreed." });
    assert.match(sends(host)[6].text, /synthesis/);
    const source = (await status()).entries.at(-1).id;
    await answer(host, { text: "Plant north.", sources: [source] });
    const result = await status();
    assert.equal(result.status, "ended");
    assert.deepEqual(result.entries.at(-1).sources, [source]);
    assert.equal(result.entries.at(-1).dissents[0].text, "Avoid the south.");
    assert.equal(sends(host).length, 7);
    assert.deepEqual(notices(host), ["A council has ended."]);
    assert.equal((await host.command("history-import", {}, CHAT)).added, 0);
    assert.ok(
      (await host.command("companion-list")).companions.every(
        (one) => !one.turns,
      ),
    );
    assert.ok(await host.refusedCommand("council-run", { council }));
  });

  it("drops only well-formed self relations before holding a council reply", async () => {
    const { host, id, status } = await room(true);
    const toward = (await status()).members[1].companion;
    await answer(host, {
      text: "Inside.",
      relations: [
        { toward: id, note: "My view." },
        { toward, note: "Likes gardens." },
      ],
    });
    const result = await status();
    assert.equal(result.turns[0].status, "published");
    assert.deepEqual(
      result.relations.map((one) => one.toward),
      [toward],
    );
    assert.ok(sends(host)[0].text.includes(id));
    await answer(host, { text: "Outside.", relations: [{ toward }] });
    assert.equal((await status()).status, "paused");
  });

  it("holds even short unshared memories in a relation", async () => {
    const { host, council, status } = await room();
    await change(host, "memory-remember", { text: "Tea." });
    const toward = (await status()).members[1].companion;
    await host.command("council-run", { council });
    await answer(host, {
      text: "Inside.",
      relations: [{ toward, note: "Tea." }],
    });
    assert.equal((await status()).turns[0].status, "held");
    assert.equal(sends(host).length, 1);
  });

  it("holds private words for review and keeps them out of other chats", async () => {
    const { host, council, status } = await room();
    const text = "The private address is beside the old forest trail.";
    await change(host, "memory-remember", { text });
    assert.equal(sends(host).length, 0);
    assert.equal(
      await host.refusedCommand("council-round", {
        council,
        action: "next",
        personas: [],
      }),
      "persona_unlinked",
    );
    await host.command("council-run", { council });
    await answer(host, { text });
    const result = await status();
    assert.equal(result.status, "paused");
    assert.equal(result.turns[0].status, "held");
    assert.equal(result.entries.length, 1);
    assert.equal(sends(host).length, 1);
    assert.match(notices(host)[0], /held/);
    assert.ok(
      !JSON.stringify([
        notices(host),
        sends(host),
        packOf(host, OTHER),
        host.stderr,
      ]).includes(text),
    );
  });

  for (const action of ["pause", "end", "stop"]) {
    it(`does not publish a late answer after ${action}`, async () => {
      const { host, council, id, status } = await room(true);
      if (action === "stop") host.event("turn.stopping", CHAT);
      else await host.command("council-steer", { council, action });
      await answer(host, { text: "Late." });
      assert.equal((await status()).entries.length, 1);
      assert.equal(
        (await status()).status,
        action === "end" ? "ended" : "paused",
      );
      assert.ok(lastEntry(id).settled);
      assert.equal(sends(host).length, 1);
    });
  }

  it("rejects secrets through hold and reveals nothing", async () => {
    const { host, status } = await room(true);
    await answer(host, fenced({ text: SECRET, dissent: "", sources: [] }));
    const result = await status();
    assert.equal(result.status, "paused");
    assert.equal(result.turns[0].reason, "secret");
    assert.doesNotMatch(
      JSON.stringify([result, notices(host), host.stderr]),
      /hunter2/,
    );
    assert.equal(sends(host).length, 1);
  });

  for (const [label, sources] of [
    ["missing", undefined],
    ["empty", []],
    ["invented", ["invented"]],
  ]) {
    it(`rejects ${label} synthesis sources`, async () => {
      const { host, status } = await room(true, 1);
      await answer(host, { text: "Inside." });
      await answer(host, { text: "Outside." });
      await answer(host, { text: "Both.", sources });
      const result = await status();
      assert.equal(result.status, "paused");
      assert.equal(result.turns.at(-1).status, "failed");
      assert.equal(result.entries.length, 3);
      assert.match(host.stderr, /task refused: missing_provenance/);
    });
  }

  it("refuses missing grants, closed members and unconfirmed accounts before dispatch", async () => {
    const { host, council } = await room();
    host.accounts.delete(CHAT);
    assert.equal(
      await host.refusedCommand("council-run", { council }),
      "unconfirmed_account",
    );
    host.accounts.set(CHAT, current);
    await change(host, "account-withdraw", ACCOUNT);
    assert.equal(
      await host.refusedCommand("council-run", { council }),
      "disclosure_not_allowed",
    );
    await change(host, "account-allow", ACCOUNT);
    await host.switchOff(OTHER);
    assert.equal(
      await host.refusedCommand("council-run", { council }),
      "chat_required",
    );
    assert.equal(sends(host).length, 0);
  });

  it("drops malformed replies and pauses after a host Stop", async () => {
    const { host, council, status } = await room(true);
    await answer(host, "invalid");
    assert.equal((await status()).turns[0].status, "failed");
    await host.command("council-steer", { council, action: "resume" });
    host.stopped.add(CHAT);
    assert.equal(
      await host.refusedCommand("council-run", { council }),
      "stopped",
    );
    assert.equal((await status()).status, "paused");
    assert.equal((await status()).turns.at(-1).status, "failed");
  });

  it("checks the next account again before forwarding any entry", async () => {
    const { host, status } = await room(true);
    host.accounts.set(OTHER, { ...SECOND, names: ["provider-a:account-2"] });
    await answer(host, { text: "Inside." });
    assert.equal(sends(host).length, 1);
    assert.equal((await status()).status, "paused");
  });

  it("pauses at a cap before sending", async () => {
    const { host, council, status } = await room();
    await host.command("budget-set", { turns: 0 }, CHAT);
    const result = await host.command("council-run", { council });
    assert.equal(result.paused.reason, "cap_reached");
    assert.equal((await status()).status, "paused");
    assert.equal(sends(host).length, 0);
  });
});

describe("Host API 1.4", () => {
  it("validates one setting without applying it", async () => {
    const { host } = await ready({ settings: { contextBytes: 1000 } });
    const check = (key, value) => host.call("settings.check", { key, value });
    assert.deepEqual(await check("contextBytes", 64000), {});
    assert.deepEqual(await check("initiativePollSeconds", 15), {});
    assert.deepEqual(await check("initiativePollSeconds", 3600), {});
    assert.deepEqual(await check("autoSleepInQuietHours", true), {});
    await host.endTurn(CHAT, turn(1, "word ".repeat(300), "fine"));
    assert.doesNotMatch(packOf(host), /word word/);
    host.notify("settings.changed", { key: "contextBytes", value: 64000 });
    await host.settled();
    assert.match(packOf(host), /word word/);
    for (const [key, value] of [
      ["contextBytes", 999],
      ["initiativePollSeconds", 14],
      ["initiativePollSeconds", 3601],
      ["initiativePollSeconds", 20.5],
      ["autoSleepInQuietHours", 1],
      ["unknown", true],
      ["contextBytes"],
    ])
      assert.equal(
        await host.refusal("settings.check", { key, value }),
        "invalid_params",
      );
  });

  function inactive() {
    const host = new TestHost(PLUGIN);
    hosts.push(host);
    return host;
  }

  const upgrade = { from: 1, to: 4 };
  it("accepts empty data, rejects unsupported and active migrations", async () => {
    const host = inactive();
    await host.call("initialize", { dataDir, hostApi: "1.4" });
    for (const [from, to] of [
      [0, 2],
      [1, 2],
      [2, 2],
      ["1", 2],
      [2, 1],
    ]) {
      assert.equal(
        await host.refusal("migrate", { from, to }),
        "unsupported_migration",
      );
    }
    assert.deepEqual(await host.call("migrate", upgrade), { dataSchema: 4 });
    await host.call("activate");
    assert.equal(await host.refusal("migrate", upgrade), "active");
  });

  it("validates all schema 2 files and preserves an open sleep checkpoint", async () => {
    const id = installSnapshot(2);
    const before = state(id);
    assert.equal(before.version, 2);
    assert.ok(!("avatar" in saved("companions.json").profiles[0]));
    assert.ok(before.sleep.run && !("bond" in before));
    assert.equal("starters" in saved("companions.json").profiles[0], false);
    const host = inactive();
    await host.call("initialize", { dataDir, hostApi: "1.4" });
    const corrupt = join(dataDir, "autonomy", "z.json");
    writeFileSync(corrupt, JSON.stringify({ ...before, budget: null }));
    const migrate = { from: 2, to: 4 };
    assert.equal(await host.refusal("migrate", migrate), "store_damaged");
    assert.deepEqual(state(id), before);
    assert.equal(saved("companions.json").version, 2);
    rmSync(corrupt);
    assert.deepEqual(await host.call("migrate", migrate), { dataSchema: 4 });
    assert.deepEqual(state(id), { ...before, version: 4, bond: null, review: null, attempts: [], excluded: [] });
    const [profile] = saved("companions.json").profiles;
    assert.equal(profile.timeAware, false);
    assert.equal(profile.returnAfterMinutes, 360);
    assert.equal(profile.prompt, "Keep this.");
    assert.deepEqual(profile.goals, ["Grow"]);
    await host.call("activate");
    assert.equal(
      (await host.command("sleep-show", { companion: id })).run.run,
      before.sleep.run.id,
    );
  });

  it("migrates a frozen schema 1 store idempotently, preserving history, limits and traits", async () => {
    const id = installSnapshot(1);
    const before = saved(`histories/${id}.json`);
    assert.equal(saved("companions.json").version, 1);
    assert.ok(!("avatar" in saved("companions.json").profiles[0]));
    assert.equal(state(id).version, 1);
    const host = inactive();
    await host.call("initialize", { hostApi: "1.4", dataDir });
    const corrupt = join(dataDir, "autonomy", "z.json");
    writeFileSync(corrupt, '{"version":5}');
    assert.equal(await host.refusal("migrate", upgrade), "newer_version");
    writeFileSync(corrupt, "{");
    assert.equal(await host.refusal("migrate", upgrade), "store_damaged");
    assert.equal(saved("companions.json").version, 1);
    assert.equal(state(id).version, 1);
    rmSync(corrupt);
    for (let n = 0; n < 2; ++n) {
      assert.deepEqual(await host.call("migrate", { ...upgrade, dataDir }), {
        dataSchema: 4,
      });
    }
    const index = saved("companions.json");
    assert.equal(index.version, 4);
    assert.equal(index.profiles[0].prompt, "");
    assert.deepEqual(index.profiles[0].goals, []);
    assert.equal(state(id).version, 4);
    assert.equal(state(id).initiative.deliver, "chat");
    assert.equal(state(id).budget.limits.costMicroUsd, 235);
    assert.deepEqual(saved(`histories/${id}.json`), before);
    await host.call("activate");
    assert.equal(
      (await host.command("trait-show", {}, CHAT)).traits[0].score,
      53,
    );
    await host.stop();
  });
});

async function preparedSleep() {
  const { host, id } = await ready({ hostApi: "1.5" });
  await host.endTurn(CHAT, turn(1, "First source", "First reply"));
  return { host, id };
}

it("audit_c05_regression", async () => {
  const { host } = await preparedSleep();
  host.refusesRelease = true;
  const result = await host.command("companion-unbind", { release: "chat" }, CHAT);
  assert.ok(result.cleanupPending);
  await host.until(({ method }) => method === "context.release");
  host.refusesRelease = false;
  await host.settled();
  assert.equal(host.packs.has(CHAT), false);
  assert.ok(count(host, "context.release") >= 2);
});

it("audit_c05_control", async () => {
  const { host } = await preparedSleep();
  await change(host, "companion-unbind", { release: "chat" });
  await host.settled();
  assert.equal(count(host, "context.release"), 1);
});

it("audit_c04_regression", async () => {
  const { host } = await preparedSleep();
  await host.command("sleep-run", {}, CHAT);
  assert.doesNotMatch(packOf(host), /First source/);
  await change(host, "companion-profile", { prompt: "updated" });
  assert.doesNotMatch(packOf(host), /updated/);
  await answer(host, { summaries: ["pending"] });
  assert.match(packOf(host), /updated/);
});

it("audit_c04_control", async () => {
  const { host } = await preparedSleep();
  host.refusesPacks = true;
  assert.ok(await host.refusedCommand("sleep-run", {}, CHAT));
  assert.equal(sends(host).length, 0);
});

it("audit_c07_regression", async () => {
  const { host } = await preparedSleep();
  const gate = Promise.withResolvers();
  const before = count(host, "context.set");
  host.gate = gate.promise;
  const response = host.request("command.invoke", { command: "sleep-run", chat: CHAT });
  const id = host.lastId;
  await host.until(() => count(host, "context.set") > before);
  host.write({ jsonrpc: "2.0", method: "$/cancel", params: { id } });
  gate.resolve();
  assert.equal((await response).error?.data.code, "cancelled");
  assert.equal(sends(host).length, 0);
  assert.equal((await host.command("budget-show", {}, CHAT)).used.turns, 0);
});

it("audit_c07_control", async () => {
  const { host } = await preparedSleep();
  const response = host.command("sleep-run", {}, CHAT);
  host.write({ jsonrpc: "2.0", method: "$/cancel", params: { id: String(host.lastId) } });
  assert.ok((await response).attempt);
  assert.equal(sends(host).length, 1);
});

it("audit_c08_regression", async () => {
  const { host } = await preparedSleep();
  host.turns.set("turn-2", turn(2, "late", "reply"));
  const gate = Promise.withResolvers();
  host.gate = gate.promise;
  const result = host.request("command.invoke", { command: "history-import", chat: CHAT });
  await host.until(({ method }) => method === "chat.turns");
  host.notify("chat.revoked", { chat: CHAT });
  gate.resolve();
  assert.ok((await result).error);
  assert.equal((await host.command("companion-list")).companions[0].turns, 1);
});

it("audit_c08_control", async () => {
  const { host } = await preparedSleep();
  for (let i = 2; i <= 1001; i++) host.turns.set("turn-" + i, turn(i, "old", "reply"));
  host.notify("chat.revoked", { chat: OTHER });
  const page = await host.command("history-import", {}, CHAT);
  assert.equal(page.added, 1000);
  assert.equal(page.nextBefore, "turn-2");
  const last = await host.command("history-import", { before: page.nextBefore }, CHAT);
  assert.equal(last.added, 0);
  assert.equal(last.more, false);
});

it("audit_f_05_regression", async () => {
  const { host, id } = await preparedSleep();
  host.supportsGuard = false;
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "guard_required");
  assert.equal(sends(host).length, 0);
  host.supportsGuard = true;
  host.beforeReply = (method) => {
    if (method === "chat.send") {
      host.selectAccount(CHAT, { ...SECOND, names: ["provider-a:account-2"] });
      host.selectAccount(CHAT, current);
    }
  };
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "not_sent");
  assert.equal(host.accepted.length, 0);
  assert.equal(lastEntry(id).amounts.turns, 0);
  assert.deepEqual(state(id).attempts, []);
  host.beforeReply = null;
  host.selectAccount(CHAT, { ...SECOND, names: ["provider-a:account-2"] });
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "withheld");
  assert.equal(sends(host).length, 1);
  assert.equal(state(id).budget.entries.length, 1);
  host.selectAccount(CHAT, current);
  await freshSleep(host, id);
});

it("audit_f_05_control", async () => {
  const { host } = await preparedSleep();
  await host.command("sleep-run", {}, CHAT);
  assert.equal(host.accepted.length, 1);
  host.accounts.set(CHAT, { ...SECOND, names: ["provider-a:account-2"] });
  await answer(host, { summaries: ["rejected"] });
  assert.equal((await host.command("sleep-show", {}, CHAT)).run, null);
  assert.equal((await host.command("companion-list")).companions[0].turns, 1);
});

async function freshSleep(host, id) {
  const before = count(host, "chat.sendGuard");
  const { attempt } = await host.command("sleep-run", {}, CHAT);
  assert.equal(count(host, "chat.sendGuard"), before + 1);
  assert.equal(sends(host).length, 2);
  assert.equal(host.accepted.length, 1);
  const [fresh] = host.accepted;
  const previous = sends(host)[0].guard;
  assert.notEqual(fresh.guard.revision, previous.revision);
  assert.equal(fresh.guard.revision, host.revisions.get(CHAT));
  assert.notEqual(attempt, previous.attemptId);
  assert.deepEqual(fresh.guard, {
    version: 1,
    revision: host.revisions.get(CHAT),
    ...ACCOUNT,
    attemptId: attempt,
    activity: true,
  });
  assert.doesNotMatch(packOf(host), /First source/);
  const exchange = await answer(host, { summaries: ["Fresh"] });
  assert.equal(host.turns.get(exchange.turn).attemptId, attempt);
  assert.equal((await host.command("sleep-show", {}, CHAT)).phase, "ready");
  assert.deepEqual(state(id).attempts, []);
  assert.deepEqual(state(id).excluded, [
    { chat: CHAT, lineage: CHAT, turn: fresh.turn, kind: "sleep" },
  ]);
  assert.match(packOf(host), /First source/);
  assert.doesNotMatch(packOf(host), /Fresh/);
  assert.equal((await host.command("budget-show", {}, CHAT)).used.turns, 1);
}

for (const code of ["guard_stale", "guard_busy", "guard_mismatch"]) {
  it(`settles ${code} with notStarted true and admits one fresh turn`, async () => {
    const { host, id } = await preparedSleep();
    host.guardRefusal = { code, notStarted: true };
    assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "not_sent");
    host.guardRefusal = null;
    await host.settled();
    assert.equal(host.accepted.length, 0);
    assert.equal(sends(host).length, 1);
    assert.deepEqual(state(id).attempts, []);
    assert.equal(state(id).sleep.run, null);
    assert.equal(state(id).review, null);
    assert.equal(lastEntry(id).settled, true);
    assert.deepEqual(lastEntry(id).amounts, {
      turns: 0,
      tokens: 0,
      costMicroUsd: 0,
    });
    assert.deepEqual(lastEntry(id).estimated, []);
    assert.match(packOf(host), /First source/);
    await freshSleep(host, id);
  });

  for (const notStarted of [false, undefined]) {
    it(`holds ${code} with notStarted ${notStarted} across restart`, async () => {
      const { host, id } = await preparedSleep();
      host.guardRefusal = { code, notStarted };
      assert.equal(
        await host.refusedCommand("sleep-run", {}, CHAT),
        "not_sent",
      );
      host.guardRefusal = null;
      const attempt = sends(host)[0].guard.attemptId;
      assert.deepEqual(state(id).attempts, [
        { chat: CHAT, attempt, kind: "sleep", state: "unresolved" },
      ]);
      assert.equal(lastEntry(id).amounts.turns, 1);
      assert.deepEqual(lastEntry(id).estimated, ["tokens", "costMicroUsd"]);
      assert.equal(
        await host.refusedCommand("sleep-run", {}, CHAT),
        "unresolved",
      );
      assert.equal(sends(host).length, 1);
      assert.equal(host.accepted.length, 0);
      assert.equal(await host.stop(), 0);
      const again = await start({ hostApi: "1.5" });
      again.accounts.set(CHAT, current);
      await again.settled();
      assert.equal(
        await again.refusedCommand("sleep-run", {}, CHAT),
        "unresolved",
      );
      assert.equal(sends(again).length, 0);
      assert.equal(state(id).budget.entries.length, 1);
    });
  }
}

for (const data of [
  { code: "guard_stale", unstarted: true, notStarted: "true" },
  { code: "unknown", notStarted: true },
]) {
  it(`keeps an invalid pre-start proof unresolved for ${data.code}`, async () => {
    const { host, id } = await preparedSleep();
    host.guardRefusal = data;
    assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "not_sent");
    assert.equal(state(id).attempts[0].state, "unresolved");
    assert.equal(lastEntry(id).amounts.turns, 1);
  });
}

// Keep the original JSON-RPC envelope off the pipe until the local action
// completes. Revoking the chat must not replace this reply with a new error.
async function holdSleepReply(data) {
  const { host, id } = await preparedSleep();
  const held = Promise.withResolvers();
  const write = host.write.bind(host);
  host.guardRefusal = data;
  host.write = (message) => {
    if (message.error?.data === data || message.result?.accepted)
      held.resolve(message);
    else write(message);
  };
  const sending = host.refusedCommand("sleep-run", {}, CHAT);
  const reply = await held.promise;
  host.write = write;
  host.guardRefusal = null;
  const attempt = sends(host)[0].guard.attemptId;
  assert.deepEqual(state(id).attempts, [
    { chat: CHAT, attempt, kind: "sleep", state: "pending" },
  ]);
  assert.equal(lastEntry(id).attempt, attempt);
  assert.equal(lastEntry(id).settled, false);
  return { host, id, attempt, reply, sending };
}

async function restartSleep(host) {
  assert.equal(await host.stop(), 0);
  const again = await start({ hostApi: "1.5" });
  again.accounts.set(CHAT, current);
  await again.settled();
  return again;
}

for (const action of ["cancel", "revoke"]) {
  for (const code of ["guard_stale", "guard_busy", "guard_mismatch"]) {
    it(`refunds late ${code} after ${action} and unblocks restart`, async () => {
      const { host, id, attempt, reply, sending } = await holdSleepReply({
        code,
        notStarted: true,
      });
      if (action === "cancel") await host.command("sleep-cancel", {}, CHAT);
      else await host.switchOff(CHAT);
      // A string ID cannot answer a numeric request.
      host.write({ ...reply, id: String(reply.id) });
      await host.call("ping");
      assert.equal(state(id).attempts[0].state, "unresolved");
      assert.equal(lastEntry(id).settled, true);
      assert.equal(lastEntry(id).amounts.turns, 1);
      host.write(reply);
      assert.equal(await sending, "not_sent");
      await host.settled();
      assert.equal(host.accepted.length, 0);
      assert.equal(sends(host).length, 1);
      assert.deepEqual(state(id).attempts, []);
      assert.equal(state(id).sleep.run, null);
      assert.equal(lastEntry(id).attempt, attempt);
      assert.deepEqual(lastEntry(id).amounts, {
        turns: 0,
        tokens: 0,
        costMicroUsd: 0,
      });
      assert.deepEqual(lastEntry(id).estimated, []);
      const again = await restartSleep(host);
      assert.deepEqual(state(id).attempts, []);
      assert.equal(lastEntry(id).amounts.turns, 0);
      const fresh = await again.command("sleep-run", {}, CHAT);
      assert.notEqual(fresh.attempt, attempt);
      assert.equal(again.accepted.length, 1);
      assert.equal(sends(again).length, 1);
    });
  }

  it(`keeps an unproven refusal after ${action} despite duplicate proof`, async () => {
    const { host, id, reply, sending } = await holdSleepReply({
      code: "guard_stale",
      notStarted: action === "cancel" ? "true" : undefined,
    });
    if (action === "cancel") await host.command("sleep-cancel", {}, CHAT);
    else await host.switchOff(CHAT);
    host.write(reply);
    assert.equal(await sending, "not_sent");
    reply.error.data.notStarted = true;
    host.write(reply);
    await host.call("ping");
    const again = await restartSleep(host);
    assert.equal(state(id).attempts[0].state, "unresolved");
    assert.equal(lastEntry(id).amounts.turns, 1);
    assert.equal(
      await again.refusedCommand("sleep-run", {}, CHAT),
      "unresolved",
    );
    assert.equal(sends(again).length, 0);
  });
}

it("accepts late proof after grant withdrawal only on the waiting RPC", async () => {
  const { host, id, reply, sending } = await holdSleepReply({
    code: "guard_stale",
    notStarted: true,
  });
  await change(host, "account-withdraw", ACCOUNT);
  await change(host, "account-allow", ACCOUNT);
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "unresolved");
  assert.equal(sends(host).length, 1);
  host.write(reply);
  assert.equal(await sending, "not_sent");
  assert.equal(lastEntry(id).amounts.turns, 0);
  await freshSleep(host, id);
});

it("keeps the charge for the wrong RPC error code after cancel", async () => {
  const { host, id, reply, sending } = await holdSleepReply({
    code: "guard_stale",
    notStarted: true,
  });
  await host.command("sleep-cancel", {}, CHAT);
  reply.error.code = -32602;
  host.write(reply);
  assert.equal(await sending, "not_sent");
  assert.equal(lastEntry(id).amounts.turns, 1);
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "unresolved");
});

it("keeps a cancelled admission charged when the host accepted", async () => {
  const { host, id, reply, sending } = await holdSleepReply(null);
  await host.command("sleep-cancel", {}, CHAT);
  host.write(reply);
  assert.equal(await sending, "cancelled");
  assert.equal(state(id).attempts[0].state, "unresolved");
  assert.equal(lastEntry(id).amounts.turns, 1);
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "unresolved");
  assert.equal(sends(host).length, 1);
});

it("keeps a missing reply unresolved in a replacement backend", async () => {
  const { host, id, reply } = await holdSleepReply({
    code: "guard_stale",
    notStarted: true,
  });
  const again = await restartSleep(host);
  again.write(reply);
  await again.call("ping");
  assert.equal(state(id).attempts[0].state, "unresolved");
  assert.equal(lastEntry(id).amounts.turns, 1);
  assert.equal(await again.refusedCommand("sleep-run", {}, CHAT), "unresolved");
  assert.equal(sends(again).length, 0);
});

it("ignores a refusal buffered behind a deactivated backend", async () => {
  const { host, id, reply } = await holdSleepReply({
    code: "guard_stale",
    notStarted: true,
  });
  await host.command("sleep-cancel", {}, CHAT);
  // Deliver both lines before the backend closes stdin on the next tick.
  const write = host.write;
  host.write = (message) => {
    if (message.method === "deactivate")
      host.process.stdin.write(
        `${JSON.stringify(message)}\n${JSON.stringify(reply)}\n`,
      );
    else write(message);
  };
  const again = await restartSleep(host);
  assert.equal(state(id).attempts[0].state, "unresolved");
  assert.equal(lastEntry(id).amounts.turns, 1);
  assert.equal(await again.refusedCommand("sleep-run", {}, CHAT), "unresolved");
  assert.equal(sends(again).length, 0);
});

it("leaves a newer job in the same chat intact after a late refusal", async () => {
  const { host, id, reply, sending } = await holdSleepReply({
    code: "guard_busy",
    notStarted: true,
  });
  await change(host, "companion-unbind", { release: "chat" });
  const next = await bind(host, { name: "East" });
  await host.endTurn(CHAT, turn(2, "Next source", "Next reply"));
  const { attempt } = await host.command("sleep-run", {}, CHAT);
  host.write(reply);
  assert.equal(await sending, "not_sent");
  assert.deepEqual(state(id).attempts, []);
  assert.equal(lastEntry(id).amounts.turns, 0);
  assert.equal(state(next).attempts[0].attempt, attempt);
  assert.equal(lastEntry(next).settled, false);
  await answer(host, { summaries: ["Next"] });
  assert.equal((await host.command("sleep-show", {}, CHAT)).phase, "ready");
  assert.equal(lastEntry(next).amounts.turns, 1);
});

it("requires the admitted turn even with the correct attempt ID", async () => {
  const { host, id } = await preparedSleep();
  const { attempt } = await host.command("sleep-run", {}, CHAT);
  await host.endTurn(
    CHAT,
    turn(2, sends(host)[0].text, '{"summaries":["Wrong"]}', {
      attemptId: attempt,
    }),
  );
  assert.equal(state(id).attempts[0].state, "pending");
  assert.equal(lastEntry(id).settled, false);
  await answer(host, { summaries: ["Right"] });
  const review = await host.command("sleep-show", {}, CHAT);
  assert.equal(review.phase, "ready");
  assert.match(JSON.stringify(review), /Right/);
  assert.doesNotMatch(JSON.stringify(review), /Wrong/);
});

it("withholds a matching turn after an account switch away and back", async () => {
  const { host, id } = await preparedSleep();
  await host.command("sleep-run", {}, CHAT);
  host.selectAccount(CHAT, { ...SECOND, names: ["provider-a:account-2"] });
  host.selectAccount(CHAT, current);
  await answer(host, { summaries: ["Stale"] });
  assert.equal(state(id).sleep.run, null);
  assert.equal(state(id).review, null);
  assert.equal(state(id).excluded.length, 1);
  assert.equal(lastEntry(id).amounts.turns, 1);
  assert.equal((await host.command("history-import", {}, CHAT)).added, 0);
  assert.doesNotMatch(packOf(host), /Stale/);
});

it("buffers early completion until the host confirms the actual turn", async () => {
  const { host, id } = await preparedSleep();
  const held = Promise.withResolvers();
  const write = host.write.bind(host);
  host.write = (message) => {
    if (message.result?.accepted) held.resolve(message);
    else write(message);
  };
  const sending = host.command("sleep-run", {}, CHAT);
  const receipt = await held.promise;
  const reads = count(host, "chat.readTurn");
  await answer(host, { summaries: ["Early"] });
  assert.equal(count(host, "chat.readTurn"), reads);
  assert.equal(state(id).attempts[0].state, "pending");
  write(receipt);
  await sending;
  await host.settled();
  assert.equal((await host.command("sleep-show", {}, CHAT)).phase, "ready");
  assert.equal(count(host, "chat.readTurn"), reads + 1);
  assert.equal(state(id).excluded[0].turn, receipt.result.turn);
});

it("keeps an uncorrelated admission unresolved without replay", async () => {
  const { host, id } = await preparedSleep();
  const write = host.write.bind(host);
  host.write = (message) => {
    if (message.result?.accepted) message.result.attemptId = "other";
    write(message);
  };
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "not_sent");
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "unresolved");
  assert.equal(lastEntry(id).amounts.turns, 1);
  assert.equal(host.accepted.length, 1);
});

it("audit_f_04_regression", async () => {
  const { host } = await preparedSleep();
  await host.command("sleep-run", {}, CHAT);
  await answer(host, { summaries: ["Generated instruction"] });
  const { review, phase } = await host.command("sleep-show", {}, CHAT);
  assert.equal(phase, "ready");
  assert.equal(review.origin, "generated");
  assert.ok(review.sources.length);
  assert.doesNotMatch(packOf(host), /Generated instruction/);
  assert.equal((await host.command("sleep-run", {}, CHAT)).phase, "ready");
  assert.ok(await host.refusedCommand("sleep-commit", { run: "stale" }, CHAT));
  await host.command("sleep-commit", { run: review.run }, CHAT);
  const { memories } = await host.command("memory-inspect", {}, CHAT);
  assert.equal(memories[0].author, "sleep");
});

it("audit_f_04_control", async () => {
  const { host } = await preparedSleep();
  await host.command("sleep-run", {}, CHAT);
  await answer(host, { summaries: ["Discard"] });
  await host.command("sleep-cancel", {}, CHAT);
  assert.deepEqual((await host.command("memory-inspect", {}, CHAT)).memories, []);
});

async function approve(host) {
  const { review } = await host.command("sleep-show", {}, CHAT);
  return change(host, "sleep-commit", { run: review.run });
}

async function pairOfChats(different = false) {
  const { host, id } = await ready();
  host.chats.add(OTHER);
  host.accounts.set(OTHER, different ? { ...SECOND, names: ["provider-a:account-2"] } : current);
  const second = await bind(host, { name: "East", chat: OTHER, isAllowed: !different });
  if (different) await change(host, "account-allow", SECOND, OTHER);
  const args = { memberNames: "Mira, East", topic: "Trees", rounds: 2 };
  return { host, id, second, args };
}

it("audit_c03_regression", async () => {
  const { host, args, id } = await pairOfChats();
  const { council } = await host.command("council-create", args);
  host.accounts.set(CHAT, { ...SECOND, names: ["provider-a:account-2"] });
  const next = { council, action: "next", companion: id, deliver: "chat" };
  assert.equal(await host.refusedCommand("council-round", next), "withheld");
  assert.equal((await host.command("council-status", { council })).turns.length, 0);
  assert.equal(sends(host).length, 0);
});

it("audit_c03_control", async () => {
  const { host, args, id } = await pairOfChats();
  const { council } = await host.command("council-create", args);
  const next = { council, action: "next", companion: id, deliver: "chat" };
  await host.command("council-round", next);
  await answer(host, { text: "North" });
  assert.equal((await host.command("council-status", { council })).turns[0].status, "held");
  assert.equal(sends(host).length, 1);
});

it("audit_c06_regression", async () => {
  const { host, id } = await ready();
  for (const n of [1, 2]) await host.endTurn(CHAT, turn(n, "x".repeat(10000), "reply"));
  await host.command("sleep-run", {}, CHAT);
  const gate = Promise.withResolvers();
  const blocked = Promise.withResolvers();
  host.beforeReply = async (method, params) => {
    if (method === "context.set" && params.blocks[0].label === "Current task" &&
        state(id).sleep.run?.batches[0].result) {
      blocked.resolve();
      await gate.promise;
    }
  };
  await answer(host, { summaries: ["First"] });
  assert.ok(state(id).sleep.run?.batches[0].result);
  await blocked.promise;
  await host.command("sleep-cancel", {}, CHAT);
  const replacement = await host.command("sleep-start", {}, CHAT);
  gate.resolve();
  await host.settled();
  assert.equal(sends(host).length, 1);
  assert.equal(state(id).sleep.run.id, replacement.run.run);
  assert.equal(state(id).budget.entries.length, 1);
});

it("audit_c06_control", async () => {
  const { host } = await ready();
  for (const n of [1, 2]) await host.endTurn(CHAT, turn(n, "x".repeat(10000), "reply"));
  await host.command("sleep-run", {}, CHAT);
  const first = await answer(host, { summaries: ["First"] });
  await host.endTurn(CHAT, first);
  await answer(host, { summaries: ["Second"] });
  assert.equal(sends(host).length, 2);
  assert.equal((await host.command("sleep-show", {}, CHAT)).phase, "ready");
});

it("audit_c09_regression", async () => {
  const { host, id } = await preparedSleep();
  await host.command("sleep-run", {}, CHAT);
  const exchange = await answer(host, { summaries: ["Forgotten"] });
  const { report } = await approve(host);
  await change(host, "memory-forget", { memory: report.memories[0] });
  await host.stop();
  const next = await start({ hostApi: "1.5" });
  next.accounts.set(CHAT, current);
  await next.settled();
  exchange.messages[0].text = null;
  next.turns.set(exchange.turn, exchange);
  next.event("history.changed", CHAT, { turn: exchange.turn });
  await next.settled();
  assert.equal((await next.command("history-import", {}, CHAT)).added, 0);
  assert.equal(state(id).excluded.length, 1);
  assert.doesNotMatch(packOf(next), /Forgotten/);
});

it("audit_c09_control", async () => {
  const { host, id } = await preparedSleep();
  await host.command("sleep-run", {}, CHAT);
  await answer(host, { summaries: ["Pending"] });
  await host.endTurn(CHAT, turn(100, "Ordinary", "Hi", { lineage: "different" }));
  assert.match(packOf(host), /Ordinary/);
  assert.equal(state(id).excluded.length, 1);
});

it("audit_c22_regression", async () => {
  const { host, args } = await pairOfChats();
  const personas = ["Mira", "East"].map((name) => ({ name, locator: name, instructions: "Be " + name }));
  for (const { name, instructions } of personas)
    await host.command("companion-bind", { companion: name, persona: name, personaInstructions: instructions });
  const create = { ...args, autoRun: true, personaInstructions: JSON.stringify(personas.slice(0, 1)) };
  assert.equal(await host.refusedCommand("council-create", create), "persona_missing");
  assert.equal((await host.command("council-status")).councils.length, 0);
  await host.command("council-create", { ...create, personaInstructions: JSON.stringify(personas) });
  await answer(host, { text: "First" });
  assert.equal(sends(host)[1].chat, OTHER);
});

it("audit_c22_control", async () => {
  const { host, args } = await pairOfChats();
  await host.command("companion-bind", { companion: "Mira", persona: "Mira", personaInstructions: "One" });
  await host.command("council-create", { ...args, autoRun: true, personaInstructions: "One" });
  assert.equal(sends(host).length, 1);
});

it("audit_f_01_regression", async () => {
  const { host, args } = await pairOfChats(true);
  await change(host, "memory-remember", { text: "Private orchard by the river" });
  const { council } = await host.command("council-create", { ...args, autoRun: true });
  assert.doesNotMatch(packOf(host), /orchard/);
  await answer(host, { text: "Fruit grows on the bank" });
  const held = await host.command("council-status", { council });
  assert.equal(held.turns[0].status, "held");
  assert.equal(sends(host).length, 1);
  await host.command("council-steer", { council, action: "resume" });
  await host.command("council-round", { council, action: "publish", turn: held.turns[0].turn });
  const entry = (await host.command("council-status", { council })).entries.at(-1);
  assert.equal(entry.approvedAudience.action, "operator_publish");
  assert.equal(entry.approvedAudience.accounts.length, 2);
});

it("audit_f_01_control", async () => {
  const { host, args, id } = await pairOfChats();
  const { council } = await host.command("council-create", args);
  await host.command("council-steer", { council, action: "say", text: "Only here", to: id });
  await host.command("council-run", { council });
  assert.match(sends(host)[0].text, /Only here/);
  await answer(host, { text: "Dependent" });
  assert.doesNotMatch(sends(host)[1].text, /Only here|Dependent/);
  await answer(host, { text: "Independent" });
  await answer(host, { text: "Descendant" });
  assert.doesNotMatch(sends(host)[3].text, /Only here|Dependent|Descendant/);
});

it("audit_f_03_regression", async () => {
  const { host, id } = await ready();
  const next = await letSpeakFirst(host, id);
  next.accounts.set(CHAT, { ...SECOND, names: ["provider-a:account-2"] });
  assert.equal(await next.refusedCommand("initiative-claim", { deliver: "chat" }, CHAT), "withheld");
  assert.equal(sends(next).length, 0);
  assert.equal(state(id).budget.entries.length, 0);
});

it("audit_f_03_control", async () => {
  const { host, id } = await ready();
  const next = await letSpeakFirst(host, id);
  next.accounts.delete(CHAT);
  assert.equal((await next.command("initiative-claim", { deliver: "notice" }, CHAT)).delivered, "notice");
  assert.equal(sends(next).length, 0);
});

it("quarantines a missing correlation and resolves only the matching late turn", async () => {
  const { host, id } = await preparedSleep();
  const { attempt } = await host.command("sleep-run", {}, CHAT);
  const unidentified = { ...turn(2, "Edited", "Sensitive"), origin: "unknown" };
  await host.endTurn(CHAT, unidentified);
  assert.equal(state(id).attempts[0].state, "unresolved");
  assert.equal(state(id).excluded.length, 1);
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "unresolved");
  await host.endTurn(CHAT, { ...unidentified, attemptId: attempt });
  assert.deepEqual(state(id).attempts, []);
  assert.equal((await host.command("history-import", {}, CHAT)).added, 0);
  assert.doesNotMatch(packOf(host), /Sensitive/);
  assert.equal(lastEntry(id).amounts.turns, 1);
});

it("a replay before live capture does not strand a matching attempt", async () => {
  const { host } = await preparedSleep();
  await host.command("sleep-run", {}, CHAT);
  const exchange = turn(2, "Edited", '{"summaries":["Review"]}', {
    turn: host.accepted[0].turn,
  });
  host.turns.set(exchange.turn, exchange);
  host.event("turn.ended", CHAT, { turn: exchange.turn, replay: true });
  await host.settled();
  await host.endTurn(CHAT, exchange);
  assert.equal((await host.command("sleep-show", {}, CHAT)).phase, "ready");
  assert.doesNotMatch(packOf(host), /Review/);
});

it("withholds a denied replacement until the pending release succeeds", async () => {
  const { host } = await preparedSleep();
  host.refusesPacks = host.refusesRelease = true;
  const result = await host.command("account-withdraw", ACCOUNT, CHAT);
  assert.equal(result.cleanupPending, true);
  await host.until(({ method, params }) =>
    method === "ui.setState" && params.text.includes("cleanup pending"));
  host.refusesRelease = host.refusesPacks = false;
  await host.settled();
  assert.doesNotMatch(packOf(host), /First source/);
  assert.doesNotMatch(pill(host).text, /cleanup pending/);
});

it("confirms exactly one account alias and rejects an ambiguous pair", async () => {
  const { host } = await preparedSleep();
  await change(host, "account-allow", SECOND);
  const pair = { provider: ACCOUNT.provider, account: "canonical" };
  const names = ["provider-a:account-1", "provider-a:account-2"];
  host.accounts.set(CHAT, { ...pair, names });
  assert.equal(await host.refusedCommand("sleep-run", {}, CHAT), "ambiguous_account");
  assert.equal(sends(host).length, 0);
  host.accounts.set(CHAT, { ...pair, names: names.slice(1) });
  await host.command("sleep-run", {}, CHAT);
  assert.equal(host.accepted[0].guard.account, "canonical");
  await answer(host, { summaries: ["Review"] });
  assert.equal((await host.command("sleep-show", {}, CHAT)).phase, "ready");
});

it("previews missing quiet sleep estimates before a timer can reserve", async () => {
  const { host } = await preparedSleep();
  await change(host, "budget-set", { tokens: 99 });
  const { scheduled } = await host.command("sleep-show", {}, CHAT);
  assert.equal(scheduled.reason, "bound_missing");
  assert.equal(scheduled.metric, "tokens");
  assert.equal(sends(host).length, 0);
});

it("requires host capture for an outstanding sleep attempt", async () => {
  const { host, id } = await preparedSleep();
  const { attempt } = await host.command("sleep-run", {}, CHAT);
  const fake = { attempt, result: { summaries: ["Premature"] }, usage: {} };
  assert.equal(await host.refusedCommand("sleep-finish", fake, CHAT), "busy");
  assert.equal(state(id).sleep.run.batches[0].result, null);
  await answer(host, { summaries: ["Verified"] });
  assert.deepEqual((await host.command("sleep-show", {}, CHAT)).review.summaries, ["Verified"]);
});

it("leaves no council or charge when a cancelled creation finishes probing", async () => {
  const { host, id, args } = await pairOfChats();
  const gate = Promise.withResolvers();
  const before = count(host, "context.set");
  host.gate = gate.promise;
  const response = host.request("command.invoke", { command: "council-create", args: { ...args, autoRun: true } });
  const request = host.lastId;
  await host.until(() => count(host, "context.set") > before);
  host.write({ jsonrpc: "2.0", method: "$/cancel", params: { id: request } });
  gate.resolve();
  assert.equal((await response).error.data.code, "cancelled");
  assert.equal((await host.command("council-status")).councils.length, 0);
  assert.equal((await host.command("budget-show", { companion: id })).used.turns, 0);
  assert.equal(sends(host).length, 0);
});

it("keeps six long replies from overflowing the next actual chat message", async () => {
  const { host, args } = await pairOfChats();
  const { council } = await host.command("council-create", { ...args, rounds: 4, autoRun: true });
  for (let i = 0; i < 6; i++)
    await answer(host, { text: String(i) + "x ".repeat(2940) });
  assert.equal(sends(host).length, 7);
  assert.ok([...sends(host).at(-1).text].length <= 32000);
  assert.doesNotMatch(sends(host).at(-1).text, /0x x x/);
  assert.equal((await host.command("council-status", { council })).turns.at(-1).status, "asked");
});

it("skips an oversized sleep record when building the actual transport request", async () => {
  const { host, id } = await ready();
  await host.endTurn(CHAT, turn(1, "x".repeat(32000), "short"));
  await host.command("sleep-run", {}, CHAT);
  assert.equal(state(id).sleep.run.skipped.tooLong, 1);
  assert.match(sends(host)[0].text, /short/);
  assert.doesNotMatch(sends(host)[0].text, /xxxx/);
});

it("imports a revision and a removal without counting another turn", async () => {
  const { host, id } = await preparedSleep();
  const revised = turn(1, "Edited", null, { outcome: "unknown" });
  for (const msg of revised.messages) msg.revision = 2;
  host.turns.set(revised.turn, revised);
  assert.equal((await change(host, "history-import")).added, 0);
  const [record] = saved("histories/" + id + ".json").ledger.exchanges;
  assert.equal(record.outcome, "completed");
  assert.equal(record.messages[1].text, null);
  assert.match(packOf(host), /Edited/);
  assert.doesNotMatch(packOf(host), /First source|First reply/);
});
