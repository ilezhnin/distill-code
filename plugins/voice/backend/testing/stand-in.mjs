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
