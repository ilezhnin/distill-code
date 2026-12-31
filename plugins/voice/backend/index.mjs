// What the host starts: the backend with the real engine and the real device.
// Stdout belongs to the protocol. Stderr gets codes, never text of a reply.

import { readFileSync } from "node:fs";

import { runBackend } from "./backend.mjs";

const manifest = JSON.parse(
  readFileSync(new URL("../plugin.json", import.meta.url), "utf8"),
);

const { command: commands = [] } = manifest.contributes;
const contributes = (command) => commands.some(({ id }) => id === command);
// Only the packages of 0.2.0 and 0.3.0 hold these files and contribute dictation.
const expressive = contributes("dictation-start")
  ? await import("./expressive.mjs")
  : undefined;
// Those two have the speaker library behind the same door. Since 0.5.0 it has
// one of its own, and neither dictation nor the engines of 0.2.0 are loaded.
const casting = contributes("speaker-list")
  ? (expressive ?? (await import("./casting.mjs")))
  : undefined;

const [{ fields }] = manifest.contributes["settings.schema"];
const offers = (voices) => fields.some(({ key }) => key === voices);
// Neither initialize nor a migration needs Python adapters, presets or installers.
async function loadPlayback() {
  const [{ WaveSink }, { NanoEngine }, { SileroEngine }, { QwenEngine }, setup] = await Promise.all([
    import("./audio-sink.mjs"),
    import("./tts-nano-adapter.mjs"),
    offers("sileroVoice") ? import("./tts-silero-adapter.mjs") : {},
    offers("qwenVoice") ? import("./tts-qwen-adapter.mjs") : {},
    contributes("voice-setup") ? import("../build/setup.mjs") : undefined,
  ]);
  return {
    setup,
    createEngine({ engine = "nano", ...options }) {
      if (engine === "qwen") return new QwenEngine(options);
      if (engine === "silero") return new SileroEngine(options);
      if (engine === "nano") return new NanoEngine(options);
      return new expressive.CloneEngine({ engine, ...options });
    },
    createSink: ({ command, verify, rate }) => new WaveSink({ command, verify, rate }),
  };
}

runBackend({
  input: process.stdin,
  output: process.stdout,
  manifest,
  // A package of schema 1 does not hold this file.
  library: manifest.dataSchema >= 2 ? await import("./library.mjs") : undefined,
  // Nor does one of schema 2 hold this one.
  upgrade: manifest.dataSchema >= 3 ? await import("./upgrade.mjs") : undefined,
  expressive,
  casting,
  loadPlayback,
  createInput: (options) => new expressive.SpeechInput(options),
  log: (code) => process.stderr.write(`voice: ${code}\n`),
  exit: (code) => process.exit(code),
});
