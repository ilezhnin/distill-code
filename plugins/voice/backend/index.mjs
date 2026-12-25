// What the host starts: the backend with the real engine and the real device.
// Stdout belongs to the protocol. Stderr gets codes, never text of a reply.

import { readFileSync } from "node:fs";

import { WaveSink } from "./audio-sink.mjs";
import { runBackend } from "./backend.mjs";
import { NanoEngine } from "./tts-nano-adapter.mjs";

const manifest = JSON.parse(
  readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
);

// An older package does not hold these files, and contributes no commands.
const expressive = Object.hasOwn(manifest.contributes, "command")
  ? await import("./expressive.mjs")
  : undefined;

// Neither does it offer this engine.
const [{ fields }] = manifest.contributes["settings.schema"];
const { SileroEngine } = fields.some(({ key }) => key === "sileroVoice")
  ? await import("./tts-silero-adapter.mjs")
  : {};

function createEngine({ engine = "nano", ...options }) {
  if (engine === "silero") return new SileroEngine(options);
  if (engine === "nano") return new NanoEngine(options);
  return new expressive.CloneEngine({ engine, ...options });
}

runBackend({
  input: process.stdin,
  output: process.stdout,
  manifest,
  // A package of schema 1 does not hold this file.
  library: manifest.dataSchema >= 2 ? await import("./library.mjs") : undefined,
  expressive,
  createEngine,
  createInput: (options) => new expressive.SpeechInput(options),
  createSink: (options) => new WaveSink(options),
  log: (code) => process.stderr.write(`voice: ${code}\n`),
  exit: (code) => process.exit(code),
});
