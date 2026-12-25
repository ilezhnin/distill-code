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

import { pack } from "../build/pack.mjs";
import { TestHost } from "../build/test-host.mjs";
import { readZip } from "../build/zip.mjs";

const PLUGIN = fileURLToPath(new URL("..", import.meta.url));
const TEMPORARY = mkdtempSync(join(tmpdir(), "companions-host-"));
after(() => rmSync(TEMPORARY, { recursive: true, force: true }));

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
afterEach(() => {
  for (const host of hosts) host.process.kill();
});

async function start({ settings, hostApi = "1.2", plugin = PLUGIN } = {}) {
  const host = await TestHost.start(plugin, dataDir, settings, hostApi);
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
  const next = await start();
  await next.settled();
  return next;
}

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
    for (let n = 40; n > 0; n -= 1) {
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
      assert.ok(count(host, "context.set") > sent);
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
  const GROK = {
    provider: "grok",
    account: "default",
    names: ["grok:default", "grok-acp:default"],
  };
  const CLAUDE = {
    provider: "claude",
    account: "Work Claude",
    names: ["claude:work claude", "claude-acp:work claude"],
  };
  const WITHHELD =
    'Mira: memories withheld, allow grok account "default" for this chat';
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
    ["the sign-in of a CLI", GROK, "grok:default"],
    ["an account by its label", CLAUDE, "claude:Work Claude"],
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
      assert.match(
        provider,
        /claude, codex, grok, antigravity, kimi or zai.*full harness ID/,
      );
      assert.match(account, /label, email or ID.*default.*sign-in/);
      assert.ok(Math.max(provider.length, account.length) <= 200);
    }
  });

  it("is named in the answer and the status when another one is allowed", async () => {
    const host = await begin(GROK);
    const { warning } = await allow(host, CLAUDE);
    assert.equal(
      warning,
      'The account was allowed, but this chat uses grok account "default". ' +
        "Mira's memories stay withheld there until you allow that account too.",
    );
    assert.equal(pill(host).text, WITHHELD);
    assert.equal(pill(host).tone, "neutral");
    assert.doesNotMatch(warning + pill(host).text, /tea/);

    // Allowed as well, the chat has the memories and nothing is left to say.
    assert.equal("warning" in (await allow(host, GROK)), false);
    assert.equal(pill(host).text, "Mira");
    await change(host, "account-withdraw", {
      provider: "grok",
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
      const host = await beginNew(GROK);
      // Nobody is allowed yet: the pack names no account and is everybody's.
      assert.deepEqual(Object.keys(lastSet(host)), ["chat", "blocks"]);
      assert.equal(pill(host).text, "Mira: allow an account to share memories");

      const { warning } = await allow(host, CLAUDE);
      const { blocks, allowedAccounts } = lastSet(host);
      assert.deepEqual(allowedAccounts, ["claude:Work Claude"]);
      assert.deepEqual(
        blocks.map((block) => Object.keys(block)),
        blocks.map(() => ["label", "text"]),
      );
      assert.equal(
        warning,
        'The account was allowed, but this chat uses grok account "default". ' +
          "Mira's memories stay withheld there until you allow that account too.",
      );
      assert.equal(pill(host).text, WITHHELD);
      assert.equal(pill(host).tone, "neutral");

      // The chat's own account clears both, and nothing was said meanwhile.
      const answer = await allow(host, GROK);
      assert.deepEqual(Object.keys(answer), ["companion"]);
      assert.deepEqual(lastSet(host).allowedAccounts, [
        "claude:Work Claude",
        "grok:default",
      ]);
      assert.equal(pill(host).text, "Mira");
    });

    it("is followed when it is withdrawn, though the texts stay", async () => {
      const host = await beginNew(GROK);
      const { provider, account } = GROK;
      assert.equal((await allow(host, GROK)).warning, undefined);
      assert.equal(pill(host).text, "Mira");
      await allow(host, CLAUDE);
      await change(host, "account-withdraw", { provider, account });
      assert.deepEqual(lastSet(host).allowedAccounts, ["claude:Work Claude"]);
      assert.equal(pill(host).text, WITHHELD);
      await change(host, "account-withdraw", {
        provider: CLAUDE.provider,
        account: CLAUDE.account,
      });
      assert.equal("allowedAccounts" in lastSet(host), false);
      assert.equal(pill(host).text, "Mira: allow an account to share memories");
    });

    it("is told of 32 accounts at the most, in order and each once", async () => {
      const host = await beginNew(GROK);
      for (let n = 33; n > 0; n -= 1) {
        const name = `account-${String(n).padStart(2, "0")}`;
        await host.command(
          "account-allow",
          { ...ACCOUNT, account: name },
          CHAT,
        );
      }
      await allow(host, { ...ACCOUNT, account: "account-01" });
      const { allowedAccounts } = lastSet(host);
      assert.equal(allowedAccounts.length, 32);
      assert.equal(allowedAccounts[0], "provider-a:account-01");
      assert.equal(allowedAccounts[31], "provider-a:account-32");
    });
  });

  it("is looked up again when the same account is allowed once more", async () => {
    const host = await begin(CLAUDE);
    assert.equal((await allow(host, CLAUDE)).warning, undefined);
    host.accounts.set(CHAT, GROK);
    assert.match((await allow(host, CLAUDE)).warning, /grok account "default"/);
    assert.equal(pill(host).text, WITHHELD);
    host.accounts.set(CHAT, CLAUDE);
    assert.equal((await allow(host, CLAUDE)).warning, undefined);
    assert.equal(pill(host).text, "Mira");
  });

  it("is found out after a turn when the chat went to another account", async () => {
    const host = await begin(CLAUDE);
    await allow(host, CLAUDE);
    host.accounts.set(CHAT, GROK);
    await host.endTurn(CHAT, turn(1, "Hello", "Hi"));
    assert.equal(pill(host).text, WITHHELD);
    host.accounts.set(CHAT, CLAUDE);
    await host.endTurn(CHAT, turn(2, "Hello", "Hi"));
    assert.equal(pill(host).text, "Mira");
  });

  it("counts for the open chat, or else for any chat of the companion", async () => {
    const host = await begin(CLAUDE);
    host.chats.add(OTHER);
    host.accounts.set(OTHER, GROK);
    await change(host, "companion-bind", { companion: "Mira" }, OTHER);
    // The other chat shows it, and here there is nothing to warn of.
    assert.equal((await allow(host, CLAUDE)).warning, undefined);
    assert.deepEqual([pill(host).chat, pill(host).text], [OTHER, WITHHELD]);
    const elsewhere = await allow(host, CLAUDE, "chat-3", {
      companion: "Mira",
    });
    assert.match(
      elsewhere.warning,
      /but another chat with Mira uses grok account "default"/,
    );
    assert.equal(
      (await allow(host, GROK, "chat-3", { companion: "Mira" })).warning,
      undefined,
    );
    assert.deepEqual([pill(host).chat, pill(host).text], [OTHER, "Mira"]);
  });

  it("fits in the status, however long the names are", async () => {
    const account = `${"long.name.".repeat(12)}\n@example.invalid`;
    const host = await begin({ provider: "p".repeat(60), account, names: [] });
    await change(host, "companion-profile", { name: "M".repeat(80) });
    const { warning } = await allow(host, CLAUDE);
    // The test host holds the status to its bound.
    assert.match(
      pill(host).text,
      /^M+…: memories withheld, allow p+… account "long\.name\..*…" for this chat$/,
    );
    assert.doesNotMatch(warning + pill(host).text, /\p{Cc}/u);
  });

  it("is still warned of when the host cannot name it", async () => {
    const host = await begin({ names: [] });
    assert.match((await allow(host, CLAUDE)).warning, /uses another account\./);
    assert.equal(
      pill(host).text,
      "Mira: memories withheld, allow the account of this chat",
    );
  });

  it("is not guessed when an older host does not tell", async () => {
    const host = await start();
    await bind(host, { isAllowed: false });
    await change(host, "memory-remember", { text: "Likes tea." });
    const answer = await allow(host, GROK);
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
    await host.until(({ method }) => method === "context.release");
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
    const { path } = pack(folder, { version: "0.1.0" });
    for (const [name, content] of readZip(readFileSync(path))) {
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
    assert.deepEqual(Object.keys(params), ["chat", "text"]);
    assert.equal(params.chat, CHAT);
    assert.match(params.text, /^\[Sent by the Companions plugin, not by/);
    assert.match(params.text, /\[\[annotation:emotion=neutral\]\]/);
    assert.doesNotMatch(params.text, /tea/);

    // The host stores it like a message of the operator's.
    await host.endTurn(CHAT, turn(1, params.text, "Good morning!"));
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
    assert.equal(count(host, "chat.send"), 1);
    assert.equal((await claim(host, "chat")).paused.reason, "operator_stop");
    assert.equal(count(host, "chat.send"), 1);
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
    assert.equal(error.data.code, "not_sent");
    assert.match(error.message, /^Flock did not send the message\./);
    assert.equal(count(host, "chat.send"), 1);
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
    const host = await start();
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
    assert.equal(count(host, "chat.send"), 1);
    const { turns } = await host.command("council-status", { council });
    assert.equal(turns[0].status, "failed");

    host.stopped.clear();
    const asked = await host.command("council-round", toMira, CHAT);
    assert.equal(asked.delivered, "chat");
    assert.equal(count(host, "chat.send"), 2);
    const { params } = host.calls.findLast(
      ({ method }) => method === "chat.send",
    );
    assert.equal(params.chat, CHAT);
    assert.match(params.text, /Topic: "Where to plant\?"/);

    const held = {
      council,
      action: "hold",
      turn: asked.request.turn,
      answerText: "PRIVATEWORD, by the wall.",
      deliver: "notice",
    };
    await host.command("council-round", held, CHAT);
    const { params: notice } = await host.until(
      ({ method }) => method === "notify.show",
    );
    assert.deepEqual(notice, { text: "A council has taken a step." });
  });
});
