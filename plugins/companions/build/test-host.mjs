// A small host for the tests. It starts the real backend, holds every line of it
// to what the app's host accepts, and answers its calls from invented chats. It
// is no part of the package.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

const MAX_LINE_BYTES = 256 * 1024;
const TO_HOST = [
  "ui.setState",
  "chat.subscribe",
  "chat.unsubscribe",
  "chat.readTurn",
];
/** What a host of API 1.2 also takes, with the permission each one needs. */
const SINCE_1_2 = {
  "context.bind": "chat.history:read",
  "context.set": "chat.history:read",
  "context.release": "chat.history:read",
  "chat.turns": "chat.history:read",
  "chat.send": "chat.send",
  "chat.sendGuard": "chat.send",
  "notify.show": "notify",
};
/** What the host tells without an id, and the plugin never answers. */
const NOTICES = ["chat.event", "settings.changed", "chat.revoked"];
const STATE = ["contribution", "chat", "visible", "text", "tone"];
const CLAIMS = ["pluginId", "plugin", "principal", "origin", "epoch"];

/** Accounts as this plugin names them, within the host's bounds. */
function checkAccounts(accounts) {
  assert.ok(Array.isArray(accounts));
  assert.ok(accounts.length > 0 && accounts.length <= 32);
  assert.ok(accounts.every((one) => typeof one === "string" && one.trim()));
  assert.ok(accounts.every((one) => [...one].length <= 128 && !/\p{Cc}/u.test(one)));
  assert.deepEqual(accounts, [...new Set(accounts)].sort());
}

/** The host's own check of a pack, in `plugin_host/context.rs`. */
function checkBlocks(blocks, expanded) {
  const lengthOf = (text) => [...text].length;
  assert.ok(Array.isArray(blocks) && blocks.length <= 8);
  let spent = 0;
  for (const { label, text, ...rest } of blocks) {
    if ("allowedAccounts" in rest) {
      const { allowedAccounts: accounts, ...others } = rest;
      assert.deepEqual(others, {});
      checkAccounts(accounts);
    } else assert.deepEqual(rest, {});
    assert.ok(text.isWellFormed() && text.trim() !== "");
    assert.ok(lengthOf(text) <= (expanded ? 32_000 : 8000));
    assert.ok(label.trim() !== "" && lengthOf(label) <= 80);
    assert.doesNotMatch(label, /\p{Cc}/u);
    spent += lengthOf(text);
  }
  assert.ok(spent <= (expanded ? 96_000 : 24_000), `${spent} characters`);
}

export class TestHost {
  /** The version the host agreed to. */
  hostApi = "1.0";
  /** The context pack of every chat that is bound, by chat. */
  packs = new Map();
  /** The chats that another plugin keeps. */
  taken = new Set();
  /**
   * The provider account of a chat, by chat: `{ provider, account }` as the host
   * shows them, and `names`, every way to write it that the host takes. A host
   * from before that check names no account, and neither does one for a chat that
   * is not in here.
   */
  accounts = new Map();
  /** Refuses every new pack, as a host does with one over a bound. */
  refusesPacks = false;
  refusesRelease = false;
  supportsGuard = true;
  revisions = new Map();
  #contexts = new Map();
  guardRefusal = null;
  accepted = [];
  beforeReply = null;
  get lastId() { return this.#lastId; }
  /** The chats in which the operator pressed Stop. */
  stopped = new Set();
  /** Chats that the plugin is switched on for. */
  chats = new Set();
  /** What chat.readTurn returns, by turn. */
  turns = new Map();
  /** The calls of the plugin, in order. */
  calls = [];
  stderr = "";
  /** Set to a promise to hold back the answers to the plugin's calls. */
  gate = null;
  #waiting = new Map();
  #stopping = false;
  #lastId = 0;

  /** @param {string} plugin The folder of the plugin or of its package. */
  constructor(plugin, tickMs) {
    this.permissions = JSON.parse(
      readFileSync(join(plugin, "plugin.json"), "utf8"),
    ).permissions;
    this.process = spawn(
      process.execPath,
      [join(plugin, "backend", "index.mjs")],
      {
        cwd: plugin,
        stdio: "pipe",
        env: {
          SystemRoot: process.env.SystemRoot,
          ...(tickMs && { COMPANIONS_TICK_MS: String(tickMs) }),
        },
      },
    );
    this.exit = once(this.process, "exit");
    this.process.stderr.on("data", (text) => {
      this.stderr += text;
    });
    createInterface({ input: this.process.stdout }).on("line", (line) =>
      this.#receive(line),
    );
  }

  /** The handshake of the app's supervisor: `activate` names nothing. */
  static async start(plugin, dataDir, settings, hostApi = "1.0", tickMs) {
    const host = new TestHost(plugin, tickMs);
    host.hostApi = hostApi;
    await host.call("initialize", { hostApi, dataDir, settings });
    await host.call("activate", {});
    return host;
  }

  write(message) {
    this.process.stdin.write(`${JSON.stringify(message)}\n`);
  }

  /** What is told is taken in before any later request is answered. */
  notify(method, params) {
    assert.ok(NOTICES.includes(method), method);
    this.write({ jsonrpc: "2.0", method, params });
  }

  event(kind, chat, params = {}) {
    this.notify("chat.event", { chat, kind, ...params });
  }

  /** Resolves with the whole answer. */
  request(method, params) {
    this.#lastId += 1;
    const id = this.#lastId;
    this.write({ jsonrpc: "2.0", id, method, params });
    return new Promise((resolve) => {
      this.#waiting.set(id, resolve);
    });
  }

  async call(method, params = {}) {
    const { result, error } = await this.request(method, params);
    assert.equal(error, undefined, `${method}: ${JSON.stringify(error)}`);
    return result;
  }

  /** The text code of a refusal. */
  async refusal(method, params = {}) {
    const { error } = await this.request(method, params);
    assert.ok(error, `${method} was not refused`);
    return error.data.code;
  }

  command(command, args = {}, chat) {
    return this.call("command.invoke", { command, args, chat });
  }

  refusedCommand(command, args = {}, chat) {
    return this.refusal("command.invoke", { command, args, chat });
  }

  /** Waits until the plugin has made a call that fits. */
  async until(fits) {
    for (let left = 200; left > 0; left -= 1) {
      const found = this.calls.find(fits);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`The call was not made. ${JSON.stringify(this.calls)}`);
  }

  /** Switches the plugin off for a chat, in the order of the app's host. */
  async switchOff(chat) {
    this.event("feed.closed", chat);
    this.packs.delete(chat);
    await this.call("command.invoke", { command: "enabled", chat, on: false });
    this.chats.delete(chat);
    this.notify("chat.revoked", { chat });
  }

  selectAccount(chat, account) {
    this.accounts.set(chat, account);
    this.revisions.set(chat, randomUUID());
  }

  /** Delivers the end of a turn and waits until the plugin is done with it. */
  async endTurn(chat, exchange) {
    // Only the owner of a background turn gets the durable correlation.
    const sent = this.accepted.find(
      (one) => one.chat === chat && one.turn === exchange.turn,
    );
    this.turns.set(exchange.turn, {
      ...(!sent && { origin: "operator" }),
      ...(sent?.guard.activity && { attemptId: sent.guard.attemptId }),
      ...exchange,
    });
    this.event("turn.ended", chat, { turn: exchange.turn });
    await this.settled();
  }

  /**
   * Nothing is on its way any more once two pings bring no new call. A ping also
   * asks again for the feed of a chat that is off, which does not count.
   */
  async settled() {
    for (let quiet = 0; quiet < 2; ) {
      const before = this.#news();
      await this.call("ping");
      await new Promise((resolve) => setTimeout(resolve, 5));
      quiet = this.#news() === before ? quiet + 1 : 0;
    }
  }

  #news() {
    return this.calls.filter(
      ({ method, params }) =>
        method !== "chat.subscribe" || this.chats.has(params.chat),
    ).length;
  }

  async stop() {
    if (!this.#stopping) {
      this.#stopping = true;
      await this.call("deactivate");
    }
    const [code] = await this.exit;
    return code;
  }

  /**
   * What the host adds to the answers to context.bind and context.set. A pack
   * matches when the account may have every block and, if the pack names accounts
   * as a whole, is one of those. A pack that names none is every account's.
   */
  #accountOf({ chat, blocks, allowedAccounts }) {
    const current = this.accounts.get(chat);
    if (!current) return {};
    const { provider, account, names } = current;
    if (!blocks) return { provider, account };
    const matchedCurrentAccount = [
      allowedAccounts,
      ...blocks.map((block) => block.allowedAccounts),
    ].every(
      (allowed) =>
        allowed === undefined ||
        allowed.some((one) => names.includes(one.toLowerCase())),
    );
    return {
      matchedCurrentAccount,
      currentProvider: provider,
      currentAccount: account,
    };
  }

  async #receive(line) {
    assert.ok(Buffer.byteLength(line, "utf8") + 1 <= MAX_LINE_BYTES);
    const message = JSON.parse(line);
    const { jsonrpc, id, method, params, ...outcome } = message;
    assert.equal(jsonrpc, "2.0");
    assert.ok(Number.isSafeInteger(id) && id > 0);
    if (method === undefined) {
      assert.equal(params, undefined);
      assert.equal(Object.keys(outcome).length, 1);
      if (outcome.error) {
        assert.ok(Number.isSafeInteger(outcome.error.code));
        assert.equal(typeof outcome.error.message, "string");
      } else assert.ok("result" in outcome);
      const resolve = this.#waiting.get(id);
      assert.ok(resolve, "an answer to no request");
      this.#waiting.delete(id);
      return resolve(message);
    }
    assert.deepEqual(outcome, {});
    const permission = SINCE_1_2[method];
    if (permission) {
      assert.match(this.hostApi, /^1\.\d+$/, method);
      assert.ok(Number(this.hostApi.split(".")[1]) >= 2, method);
      assert.ok(this.permissions.includes(permission), method);
    } else assert.ok(TO_HOST.includes(method), method);
    assert.ok(CLAIMS.every((claim) => !(claim in params)));
    this.calls.push({ method, params });
    if (method === "ui.setState") {
      assert.deepEqual(Object.keys(params), STATE);
      assert.equal(typeof params.visible, "boolean");
      assert.equal(typeof params.text, "string");
      assert.ok([...params.text].length <= 120, params.text);
      assert.ok(["neutral", "error"].includes(params.tone));
    }
    await this.gate;
    await this.beforeReply?.(method, params);
    // Deactivation is the last request on the pipe, including for late calls.
    if (this.#stopping) return;
    const refuse = (code) =>
      this.write({
        jsonrpc: "2.0",
        id,
        error: { code: -32000, message: "Refused", data: { code } },
      });
    if (method === "notify.show") {
      assert.deepEqual(Object.keys(params), ["text"]);
      assert.match(params.text, /^[^\p{Cc}]{1,300}$/u);
      return this.write({ jsonrpc: "2.0", id, result: { shown: true } });
    }
    if (!this.chats.has(params.chat)) return refuse("chat_not_enabled");
    // The app's host gives these refusals no code of their own.
    const fail = (message) =>
      this.write({ jsonrpc: "2.0", id, error: { code: -32000, message } });
    if (method === "context.bind") {
      if (this.taken.has(params.chat)) {
        return fail("Another plugin keeps this chat's history");
      }
      if (!this.packs.has(params.chat)) this.packs.set(params.chat, []);
    }
    if (method === "context.release") {
      if (this.refusesRelease) return refuse("release_failed");
      this.packs.delete(params.chat);
      this.#contexts.delete(params.chat);
      this.revisions.delete(params.chat);
    }
    if (method === "context.set") {
      const { chat: _, blocks, ...rest } = params;
      const expanded = Number(this.hostApi.split(".")[1]) >= 5;
      checkBlocks(blocks, expanded);
      if (expanded)
        assert.ok(Buffer.byteLength(JSON.stringify(params), "utf8") <= 245_760);
      if ("allowedAccounts" in rest) {
        const { allowedAccounts, ...others } = rest;
        assert.deepEqual(others, {});
        checkAccounts(allowedAccounts);
      } else assert.deepEqual(rest, {});
      if (this.refusesPacks) return fail("The pack is not taken");
      if (!this.packs.has(params.chat)) {
        return fail("The plugin does not keep this chat's history");
      }
      this.packs.set(params.chat, params.blocks);
      const context = JSON.stringify(params);
      if (this.#contexts.get(params.chat) !== context) {
        this.#contexts.set(params.chat, context);
        this.revisions.set(params.chat, randomUUID());
      }
    }
    if (method === "chat.sendGuard" || method === "chat.send") {
      if (this.stopped.has(params.chat)) return refuse("stopped");
      const revision = this.revisions.get(params.chat);
      if (method === "chat.sendGuard") {
        if (!this.supportsGuard || Number(this.hostApi.split(".")[1]) < 5) return refuse("unsupported");
        return this.write({ jsonrpc: "2.0", id, result: { version: 1, revision } });
      }
      const { guard } = params;
      const account = this.accounts.get(params.chat);
      assert.equal(guard.version, 1);
      if (
        this.guardRefusal ||
        revision !== guard.revision ||
        guard.account !== account?.account ||
        guard.provider !== account?.provider
      ) {
        return this.write({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32000,
            message: "The plugin turn did not start",
            data: this.guardRefusal ?? {
              code: "guard_stale",
              notStarted: true,
            },
          },
        });
      }
      assert.ok([...params.text].length <= 32000);
      assert.ok(guard.attemptId);
      const turn = randomUUID();
      this.accepted.push({ ...params, turn });
      return this.write({
        jsonrpc: "2.0",
        id,
        result: { accepted: true, attemptId: guard.attemptId, turn },
      });
    }
    if (method === "chat.turns") {
      const all = [...this.turns.values()];
      const end = params.before
        ? all.findIndex(({ turn }) => turn === params.before)
        : all.length;
      const start = Math.max(0, end - params.limit);
      const result = { turns: all.slice(start, end), more: start > 0 };
      return this.write({ jsonrpc: "2.0", id, result });
    }
    if (method === "context.bind" || method === "context.set") {
      const result = this.#accountOf(params);
      return this.write({ jsonrpc: "2.0", id, result });
    }
    if (method !== "chat.readTurn") {
      return this.write({ jsonrpc: "2.0", id, result: {} });
    }
    const exchange = this.turns.get(params.turn);
    if (!exchange) return refuse("not_available");
    this.write({ jsonrpc: "2.0", id, result: exchange });
  }
}
