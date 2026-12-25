// What the host starts: the backend with the real engine and the real device.
// Stdout belongs to the protocol. Stderr gets codes, never text of a reply.

import { readFileSync } from "node:fs";

import { WaveSink } from "./audio-sink.mjs";
import { runBackend } from "./backend.mjs";
import { NanoEngine } from "./tts-nano-adapter.mjs";

runBackend({
  input: process.stdin,
  output: process.stdout,
  manifest: JSON.parse(
    readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
  ),
  createEngine: (options) => new NanoEngine(options),
  createSink: (options) => new WaveSink(options),
  log: (code) => process.stderr.write(`voice: ${code}\n`),
  exit: (code) => process.exit(code),
});
