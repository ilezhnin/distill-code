// Loaded only by a host-owned benchmark bridge. Installed bridge files stay intact.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const expected = new Map([
  [
    "index.js",
    "f766071bfb432f79036ca90c67efc5306373be6b5129a240820d03146d2f4cb9",
  ],
  [
    "v1/acp-agent.js",
    "0f73a8bb897d5ad1ac47c7958d2e1e50acf89b9a307ac36b4eeff4dffa301b8a",
  ],
  [
    "session-titles.js",
    "ca57c1089ac24e1fe79f5d83dc8d8af3c316ed073f3870848f91e867d374c7a4",
  ],
]);
const directory = dirname(process.argv[1]);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
for (const [name, hash] of expected) {
  if (digest(readFileSync(join(directory, name))) !== hash) {
    throw new Error(
      "capability_missing: pinned Claude benchmark adapter source changed",
    );
  }
}
const titleUrl = pathToFileURL(join(directory, "session-titles.js")).href;
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url !== titleUrl) return loaded;
    const source =
      typeof loaded.source === "string"
        ? loaded.source
        : Buffer.from(loaded.source).toString("utf8");
    if (digest(source) !== expected.get("session-titles.js")) {
      throw new Error(
        "capability_missing: Claude title module changed while loading",
      );
    }
    const guard = "    canRequest(session) {";
    if (source.split(guard).length !== 2) {
      throw new Error(
        "capability_missing: Claude title control is unavailable",
      );
    }
    return {
      ...loaded,
      source: source.replace(guard, `${guard}\n        return false;`),
    };
  },
});
