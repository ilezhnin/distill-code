import { once } from "node:events";
import { parseJson } from "./json.mjs";
import { session } from "./protocol.mjs";

const receive = session();
const line = Buffer.alloc(256 * 1024);
let length = 0;

async function serve() {
  for await (const chunk of process.stdin) {
    let offset = 0;
    while (offset < chunk.length) {
      const end = chunk.indexOf(10, offset);
      const stop = end < 0 ? chunk.length : end;
      if (length + stop - offset > line.length)
        throw new Error("Oversized line");
      length += chunk.copy(line, length, offset, stop);
      if (end < 0) break;
      offset = end + 1;
      const request = parseJson(line.subarray(0, length));
      length = 0;
      const reply = receive(request);
      if (!reply) continue;
      if (!process.stdout.write(`${JSON.stringify(reply)}\n`))
        await once(process.stdout, "drain");
      if (request.method === "deactivate" && reply.result) return;
    }
  }
  if (length) throw new Error("Unfinished line");
}

try {
  await serve();
} catch {
  console.error("Invalid seasonal broker stream.");
  process.exitCode = 1;
}
