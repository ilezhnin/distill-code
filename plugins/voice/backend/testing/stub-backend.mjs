// The real backend with an engine and a device that make no sound. It is
// started by the tests like the host starts index.mjs, and is not packaged.
// What the device would have played goes to stderr, one JSON text per line.

import { readFileSync } from "node:fs";

import { runBackend } from "../backend.mjs";

/** How long a sentence sounds. Long enough to be stopped in a test. */
const SOUND_MS = 150;

const note = (entry) => process.stderr.write(`${JSON.stringify(entry)}\n`);

function createStubEngine() {
  return {
    check() {},
    async *synthesize({ text, voice }) {
      yield { text, voice };
    },
    async close() {
      note({ closed: "engine" });
    },
  };
}

function createStubSink() {
  return {
    async write({ text, voice }) {
      note({ written: text, voice });
    },
    drain: () => new Promise((resolve) => setTimeout(resolve, SOUND_MS)),
    async stop({ fade }) {
      note({ stopped: true, fade });
      return 1;
    },
    async close() {
      note({ closed: "sink" });
    },
  };
}

runBackend({
  input: process.stdin,
  output: process.stdout,
  manifest: JSON.parse(
    readFileSync(new URL("../../plugin.json", import.meta.url), "utf8"),
  ),
  createEngine: createStubEngine,
  createSink: createStubSink,
  log: (code) => note({ log: code }),
  exit: (code) => process.exit(code),
});
