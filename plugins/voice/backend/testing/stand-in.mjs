// A Node process in place of a Python worker. It reads requests the same way.

import { Worker } from "../worker.mjs";

/** `behave` is the source text of `(request, answer) => void`. */
const program = (behave) => `
  const answer = (header, payload = Buffer.alloc(0)) => {
    process.stdout.write(JSON.stringify({ ...header, bytes: payload.length }) + "\\n");
    process.stdout.write(payload);
  };
  const behave = ${behave};
  let rest = "";
  process.stdin.setEncoding("utf8").on("data", (text) => {
    const lines = (rest + text).split("\\n");
    rest = lines.pop();
    for (const line of lines) behave(JSON.parse(line), answer);
  });`;

/**
 * A speech process that says in its one chunk what it was asked to speak, to
 * the letter, and what it was loaded with.
 */
export const ECHO = `(() => {
  let loaded = null;
  let open = null;
  const report = { frames: 1, ended: "eos", tailDb: -60, heldBack: 0, words: 1, unmatched: 0, stressFailed: 0 };
  return (request, answer) => {
    const { id, op, run } = request;
    if (op === "load") loaded = request;
    if (op === "stop") open = null;
    if (op === "load" || op === "stop") return answer({ id });
    if (op === "speak") open = { run, left: 1, request };
    if (open?.run !== run) return answer({ id });
    if (open.left === 0) return answer({ id, ...report });
    open.left -= 1;
    answer({ id, rate: 24000 }, Buffer.from(JSON.stringify({ loaded, speak: open.request })));
  };
})()`;

/** Starts stand-ins and keeps them and what they were started with. */
export function starter(behave) {
  const started = [];
  const commands = [];
  return {
    started,
    commands,
    startWorker(options) {
      const worker = new Worker({
        name: options.name,
        command: process.execPath,
        args: ["-e", program(behave)],
      });
      started.push(worker);
      commands.push(options);
      return worker;
    },
  };
}
