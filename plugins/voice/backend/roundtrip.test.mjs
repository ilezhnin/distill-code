// Starts the backend as a process, like the host does, and speaks with it over
// its stdio only.
//
// Run: node --test roundtrip.test.mjs

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { fileURLToPath } from "node:url";

import { STUB, startBackend, until } from "./testing/host.mjs";

const dataDir = mkdtempSync(join(tmpdir(), "voice-roundtrip-"));
after(() => rmSync(dataDir, { recursive: true }));
const REAL = fileURLToPath(new URL("./index.mjs", import.meta.url));
const at = { chat: "c1", turn: "t1", message: "m1", segment: 0 };

it("starts, speaks a stream, stops and shuts down", async () => {
  const { host, exited, notes } = startBackend(STUB);
  assert.equal((await host.request("initialize")).id, "voice");
  const settings = {
    engine: "nano",
    voice: "tatiana",
    speed: 1.2,
    speakMode: "live",
  };
  const { engine } = await host.request("activate", { dataDir, settings });
  assert.deepEqual(engine, { ready: true });
  assert.equal(await host.request("ping"), null);

  await host.event("turn.started", { chat: "c1", turn: "t1", replay: false });
  await host.event("segment.open", { ...at, replay: false });
  let offset = 0;
  for (const text of ["Первое пред", "ложение. Вто", "рое. Третье. "]) {
    await host.event("text.delta", { ...at, offset, text });
    offset += Buffer.byteLength(text);
  }
  const written = () => notes().filter((note) => note.written);
  await until(() => written().length === 2, "two sentences");
  await host.event("turn.stopping", { chat: "c1", turn: "t1" });
  await host.event("segment.closed", at);
  await host.event("turn.ended", {
    chat: "c1",
    turn: "t1",
    outcome: "cancelled",
  });
  await new Promise((resolve) => setTimeout(resolve, 200));
  const voice = { name: "tatiana", speed: 1.2 };
  assert.deepEqual(written(), [
    { written: "Первое предложение.", voice },
    { written: "Второе.", voice },
  ]);
  assert.deepEqual(
    notes().filter((note) => note.stopped),
    [{ stopped: true, fade: false }],
  );
  assert.deepEqual(host.states("c1"), ["Speaking", null]);

  assert.equal(await host.request("deactivate"), null);
  assert.equal(await exited, 0);
  assert.deepEqual(
    notes()
      .flatMap((note) => note.closed ?? [])
      .sort(),
    ["engine", "sink"],
  );
});

it("accepts Stop while processing a 64 KiB protected line", async (t) => {
  const { child, host, exited, notes } = startBackend(STUB);
  t.after(() => child.kill());
  await host.request("initialize");
  await host.request("activate", { dataDir, settings: { speakMode: "live" } });
  await host.event("segment.open", { ...at, replay: false });
  const text = '<a title="' + "x".repeat(65526);
  const before = performance.now();
  host.send({ method: "chat.event", params: { kind: "text.delta", ...at, offset: 0, text } });
  await host.event("turn.stopping", { chat: at.chat, turn: at.turn });
  const latency = performance.now() - before;
  t.diagnostic("Stop accepted in " + latency.toFixed(1) + " ms");
  assert.ok(latency < 100, "Stop acceptance took " + latency + " ms");
  await host.event("segment.closed", at);
  await host.event("turn.ended", { ...at, outcome: "cancelled" });
  await host.request("deactivate");
  assert.equal(await exited, 0);
  assert.equal(notes().filter((note) => note.written).length, 0);
});

it("ends when the host closes the pipe", async () => {
  const { child, host, exited, notes } = startBackend(STUB);
  await host.request("activate", { dataDir });
  child.stdin.end();
  assert.equal(await exited, 0);
  assert.equal(notes().filter((note) => note.closed).length, 2);
});

it("names what is missing when no engine is installed", async () => {
  const { host, exited, errors } = startBackend(REAL);
  const { engine } = await host.request("activate", { dataDir });
  assert.equal(engine.ready, false);
  assert.equal(engine.code, "runtime_missing");
  const runtime = join(dataDir, "silero-runtime-v2");
  assert.ok(engine.message.includes(runtime), engine.message);
  await host.event("segment.open", { ...at, replay: false });
  await host.event("text.delta", { ...at, offset: 0, text: "Тайна. " });
  await host.event("segment.closed", at);
  await until(() => host.states("c1").length > 0, "the status");
  // The host is told the place. The screen does not show it.
  assert.deepEqual(host.states("c1"), [
    "Russian voices are not installed. Run install-silero-runtime.mjs or choose Compact",
  ]);
  await host.request("deactivate");
  assert.equal(await exited, 0);
  assert.doesNotMatch(errors(), /Тайна/);
});
