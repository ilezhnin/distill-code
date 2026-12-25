// What the host starts: the backend with the real engine and the real device.
// Stdout belongs to the protocol. Stderr gets codes, never text of a reply.

import { readFileSync } from "node:fs";

import { WaveSink } from "./audio-sink.mjs";
import { runBackend } from "./backend.mjs";
import { NanoEngine } from "./tts-nano-adapter.mjs";

const manifest = JSON.parse(
  readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
);

runBackend({
  input: process.stdin,
  output: process.stdout,
  manifest,
  // A package of schema 1 does not hold this file.
  library: manifest.dataSchema >= 2 ? await import("./library.mjs") : undefined,
  createEngine: (options) => new NanoEngine(options),
  createSink: (options) => new WaveSink(options),
  log: (code) => process.stderr.write(`voice: ${code}\n`),
  exit: (code) => process.exit(code),
});
