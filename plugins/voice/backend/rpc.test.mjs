// The rows are those of the host's own test of its reader (`rpc.rs`).
//
// Run: node --test rpc.test.mjs

import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { describe, it } from "node:test";

import { VoiceError } from "./errors.mjs";
import { connect, decode } from "./rpc.mjs";

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe("one line as a message", () => {
  it("reads each kind", () => {
    const kinds = {
      '{"jsonrpc":"2.0","id":7,"method":"ping","params":{"on":true}}':
        "request",
      '{"jsonrpc":"2.0","id":"a","method":"ping"}\r': "request",
      '{"jsonrpc":"2.0","method":"$/cancel","params":{"id":7}}': "notification",
      '{"jsonrpc":"2.0","id":7,"result":null}': "response",
      '{"jsonrpc":"2.0","id":7,"error":{"code":-1,"message":"no"}}': "response",
    };
    for (const [line, kind] of Object.entries(kinds))
      assert.equal(decode(Buffer.from(line))?.kind, kind, line);
  });

  it("does not read what the host does not read", () => {
    for (const line of [
      "",
      "plain text",
      "null",
      "[]",
      '{"jsonrpc":"2.0","id":1,"method":"m"',
      '{"jsonrpc":"2.0","id":1,"method":"m"} {}',
      '[{"jsonrpc":"2.0","id":1,"method":"m"}]',
      '{"id":1,"method":"m"}',
      '{"jsonrpc":"1.0","id":1,"method":"m"}',
      '{"jsonrpc":2.0,"id":1,"method":"m"}',
      '{"jsonrpc":"2.0"}',
      '{"jsonrpc":"2.0","id":1}',
      '{"jsonrpc":"2.0","id":null,"method":"m"}',
      '{"jsonrpc":"2.0","id":-1,"method":"m"}',
      '{"jsonrpc":"2.0","id":1.5,"method":"m"}',
      '{"jsonrpc":"2.0","id":true,"method":"m"}',
      '{"jsonrpc":"2.0","id":1,"method":null}',
      '{"jsonrpc":"2.0","id":1,"method":"m","params":null}',
      '{"jsonrpc":"2.0","id":1,"method":"m","params":[1]}',
      '{"jsonrpc":"2.0","id":1,"method":"m","result":1}',
      '{"jsonrpc":"2.0","id":1,"method":"m","pluginId":"echo"}',
      '{"jsonrpc":"2.0","result":1}',
      '{"jsonrpc":"2.0","id":1,"result":1,"params":{}}',
      '{"jsonrpc":"2.0","id":1,"result":1,"error":{"code":1,"message":""}}',
      '{"jsonrpc":"2.0","id":1,"error":null}',
      '{"jsonrpc":"2.0","id":1,"error":{"message":"no code"}}',
      '{"jsonrpc":"2.0","id":1,"error":{"code":1}}',
      `{"jsonrpc":"2.0","id":"${"i".repeat(65)}","method":"m"}`,
    ])
      assert.equal(decode(Buffer.from(line)), null, line);
    assert.equal(decode(Buffer.from([0x22, 0xff, 0x22])), null);
  });
});

function open(handle = () => null) {
  const input = new PassThrough();
  const output = new PassThrough();
  const logs = [];
  let lost = 0;
  let written = "";
  output.on("data", (bytes) => {
    written += bytes;
  });
  const pipe = connect({
    input,
    output,
    handle,
    onLost: () => {
      lost += 1;
    },
    log: (code) => logs.push(code),
  });
  return {
    pipe,
    logs,
    lost: () => lost,
    input,
    async feed(...texts) {
      for (const text of texts) input.write(text);
      await settled();
      await settled();
      const lines = written.split("\n").slice(0, -1);
      written = "";
      return lines.map((line) => JSON.parse(line));
    },
  };
}
const request = (id, method, params = {}) =>
  `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
const cancel = (id) =>
  `${JSON.stringify({ jsonrpc: "2.0", method: "$/cancel", params: { id } })}\n`;

describe("the pipe", () => {
  it("answers in the order of the lines, wherever the reads fall", async () => {
    const [first, second] = [
      request(1, "a", { text: "строка\nдве" }),
      request("b", "b"),
    ];
    const bytes = Buffer.from(`${first}\r\n\n${second}`);
    for (let cut = 0; cut <= bytes.length; cut += 1) {
      const { feed } = open((method, params) => ({ method, ...params }));
      assert.deepEqual(
        await feed(bytes.subarray(0, cut), bytes.subarray(cut)),
        [
          {
            jsonrpc: "2.0",
            id: 1,
            result: { method: "a", text: "строка\nдве" },
          },
          { jsonrpc: "2.0", id: "b", result: { method: "b" } },
        ],
      );
    }
  });

  it("answers nothing as null, and an error with its code", async () => {
    const { feed, logs } = open((method) => {
      if (method === "known") throw new VoiceError("invalid_params", "No.");
      if (method === "bug") throw new TypeError("canary");
    });
    assert.deepEqual(
      // The answers are told apart by their ids and may come in any order.
      (
        await feed(request(1, "ok"), request(2, "known"), request(3, "bug"))
      ).sort((a, b) => a.id - b.id),
      [
        { jsonrpc: "2.0", id: 1, result: null },
        {
          jsonrpc: "2.0",
          id: 2,
          error: {
            code: -32602,
            message: "No.",
            data: { code: "invalid_params" },
          },
        },
        {
          jsonrpc: "2.0",
          id: 3,
          error: {
            code: -32603,
            message: "Voice failed unexpectedly",
            data: { code: "internal" },
          },
        },
      ],
    );
    assert.deepEqual(logs, ["internal TypeError"]);
  });

  it("acknowledges a cancel once and drops the late result", async () => {
    const { promise, resolve } = Promise.withResolvers();
    let signal;
    const { feed, logs } = open((_method, _params, given) => {
      signal = given;
      return promise;
    });
    assert.deepEqual(await feed(request(1, "slow")), []);
    const [answer, ...more] = await feed(cancel(1));
    assert.equal(answer.id, 1);
    assert.equal(answer.error.data.code, "cancelled");
    assert.deepEqual(more, []);
    assert.ok(signal.aborted);
    resolve("late");
    assert.deepEqual(await feed(cancel(1)), []);
    assert.deepEqual(logs, ["not_open"]);
  });

  it("does not answer what is no request", async () => {
    const handled = [];
    const { feed, logs } = open((method) => void handled.push(method));
    const lines = [
      "printed by a library\n",
      '{"jsonrpc":"2.0","method":"turn.ended","params":{}}\n',
      '{"jsonrpc":"2.0","id":9,"result":1}\n',
    ];
    assert.deepEqual(await feed(...lines), []);
    assert.deepEqual(logs, ["malformed", "request_required", "not_open"]);
    assert.deepEqual(handled, []);
  });

  it("gives an answer of the host to the call it is for", async () => {
    const { feed, pipe, input, lost } = open();
    const good = pipe.call("chat.readMessage", { chat: "c" });
    const bad = pipe.call("ui.setState", {});
    const open_ = pipe.call("ui.setState", {});
    bad.catch(() => {});
    open_.catch(() => {});
    const [first, second] = await feed();
    assert.deepEqual(first, {
      jsonrpc: "2.0",
      id: first.id,
      method: "chat.readMessage",
      params: { chat: "c" },
    });
    await feed(
      `{"jsonrpc":"2.0","id":${second.id},"error":{"code":-32000,"message":"no","data":{"code":"not_serving"}}}\n`,
      `{"jsonrpc":"2.0","id":${first.id},"result":{"text":"x"}}\n`,
    );
    assert.deepEqual(await good, { text: "x" });
    await assert.rejects(bad, { code: "not_serving" });
    input.end();
    await assert.rejects(open_, { code: "host_gone" });
    assert.equal(lost(), 1);
    await assert.rejects(pipe.call("ui.setState", {}), { code: "host_gone" });
  });

  it("hands an answer over before it reads the next line", async () => {
    const seen = [];
    const { feed, pipe } = open((method) => void seen.push(method));
    const call = pipe.call(
      "ui.setState",
      {},
      {
        onResult: ({ generation }) => seen.push(generation),
      },
    );
    const [{ id }] = await feed();
    // Both arrive in one piece.
    await feed(
      `{"jsonrpc":"2.0","id":${id},"result":{"generation":18}}\n${request(7, "stop")}`,
    );
    assert.deepEqual(seen, [18, "stop"]);
    assert.deepEqual(await call, { generation: 18 });
  });

  it("fails the call whose answer is refused", async () => {
    const { feed, pipe } = open();
    const call = pipe.call(
      "ui.setState",
      {},
      {
        onResult: () => {
          throw new TypeError("not a number");
        },
      },
    );
    call.catch(() => {});
    const [{ id }] = await feed();
    await feed(`{"jsonrpc":"2.0","id":${id},"result":null}\n`);
    await assert.rejects(call, TypeError);
  });

  it("gives up a pipe whose line never ends", async () => {
    const { feed, lost } = open();
    const piece = "x".repeat(1024 * 1024);
    for (let sent = 0; sent < 8; sent += 1) await feed(piece);
    assert.equal(lost(), 0);
    await feed("x", request(1, "ping"));
    assert.equal(lost(), 1);
  });
});
