// node tests/winter/F/compare.mjs <new-evidence-dir> <baseline-captures> [stage]
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { validate } from "../../../tooling/validate.mjs";
import { compile } from "../../../tooling/winter/F/index.mjs";
import { studio } from "../../../tooling/winter/F/studio.mjs";
import { fragment } from "../complete.mjs";
import { failures } from "./parity/checks.mjs";
import { capture } from "./parity/reference.mjs";
import { resolve } from "./resolve.mjs";
import { replay } from "./replay.mjs";

const [dir, baseline, only] = process.argv.slice(2);
const stages = only
  ? [only]
  : [
      "ambient",
      "buildup",
      "celebration",
      "new-year-countdown",
      "new-year",
      "afterglow",
    ];
const data = (b) => `data:image/png;base64,${b.toString("base64")}`;
const result = {};
const frames = [
  // The baseline detail starts at y=696 and includes seven px of
  // status bar below the shell (y=872) in a 900 px app window.
  ["strip", 212, 176, 20000, 0.5, 2],
  ["strip", 430, 183, 6200, 1, 3],
  ["strip", 369, 163, null, 0.2, 3],
  ["strip", 370, 162, 0, 1, 1],
  ["chat", 820, 540, 2300, 0.5, 1],
  ["chat", 1204, 796, 20000, 0.5, 1],
  ["chat", 1204, 796, 2000, 0.5, 1],
  ["chat", 1204, 796, 2000, 1, 1],
  ["chat", 1204, 796, null, 1, 1],
  ["chat", 1204, 1000, 2000, 1, 1],
  ["chat", 1440, 860, 2000, 1, 1],
  ["chat", 1560, 900, 2000, 1, 1],
  ["chat", 1900, 1060, 2000, 1, 1],
  ["home", 1440, 900, 20000, 0.5, 1],
  ["home", 1440, 979, 2000, 1, 1],
  ["home", 1440, 980, 2000, 1, 1],
  ["home", 1440, 1060, 2000, 1, 1],
  ["home", 1440, 1060, null, 0.5, 1],
  ["home", 1599, 1060, 2000, 1, 1],
  ["home", 1600, 1060, 2000, 1, 1],
  ["chat", 1920, 1080, 6200, 1, 1],
  ["chat", 1440, 900, null, 0.2, 1],
  ["page", 820, 540, 13000, 0.5, 1],
];
function cases(stage, scheme) {
  const list = [...frames];
  if (stage === "afterglow")
    for (const viewport of [1539, 1540])
      list.push(["strip", 430, 183, 6200, 1, 2, viewport]);
  if (stage === "new-year" && scheme === "dark") {
    // Use full height/width so the other axis cannot hide a density tier.
    for (const width of [960, 1100, 1220, 1460, 1700, 1940])
      for (const w of [width - 1, width])
        list.push(["chat", w, 1160, 2000, 1, 1]);
    for (const height of [480, 820, 1160])
      for (const h of [height - 1, height])
        list.push(["chat", 1960, h, 2000, 1, 1]);
  }
  return list;
}
await mkdir(dir, { recursive: true });
const session = await studio();
try {
  for (const stage of stages) {
    const { resources, ...pack } = process.env.WINTER_ROOT
      ? fragment(stage, "F")
      : await compile(stage);
    const stats = validate(
      {
        ...pack,
        id: `w-${stage}`,
        format: "DecorationPack/1",
        completion: null,
        scenes: [],
      },
      resources,
    );
    const nodes = [];
    function visit(n) {
      nodes.push(n);
      n.children?.forEach(visit);
    }
    for (const s of pack.slots) for (const l of s.layers) visit(l.root);
    const tracks = nodes.flatMap((n) => n.tracks ?? []);
    const responsive = pack.slots.some((s) => s.layers.some((l) => l.layout));
    assert.equal(pack.slots.length, responsive ? 3 : 7);
    const slots = JSON.parse(JSON.stringify(pack.slots));
    assert(
      tracks.some(
        (t) =>
          t.fields.includes("ux") &&
          t.fields.includes("uy") &&
          t.durationMs > 600000,
      ),
    );
    assert(
      nodes.some((n) => n.response === "quadratic" && n.appear && n.tracks),
    );
    // Closed cycles split at their peak. Check that the *referenced*
    // segments retain every stop, even after dropping unused source curves.
    const knots = new Set(
      tracks.map((t) =>
        t.keys
          .slice(0, -1)
          .reduce(
            (n, [, i]) =>
              n +
              (Array.isArray(pack.curves[i][0])
                ? pack.curves[i].length - 1
                : 1),
            1,
          ),
      ),
    );
    for (const count of [309, 336, 508]) assert(knots.has(count));
    if (stage === "new-year") {
      assert(
        nodes.some(
          (n) =>
            n.face === "back" &&
            n.tracks.some((t) => t.fields.includes("turnY")),
        ),
      );
      assert(tracks.some((t) => t.durationMs === 54000));
    }
    const rows = [];
    result[stage] = { stats, rows };
    for (const scheme of ["dark", "light"]) {
      const page = await session.original(stage, scheme);
      try {
        const images = [...resources].map(([id, b]) => [id, data(b)]);
        await page.evaluate(replay, {
          slots,
          curves: pack.curves,
          images,
        });
        const cdp = await page.context().newCDPSession(page);
        for (const [
          view,
          width,
          height,
          ms,
          intensity,
          scale,
          windowWidth,
        ] of cases(stage, scheme)) {
          const frame = {
            scheme,
            view,
            width,
            height,
            ms,
            intensity,
            scale,
            windowWidth,
          };
          const ref = await capture(page, cdp, frame);
          const old =
            view === "strip" && width === 212
              ? data(
                  await readFile(
                    join(
                      baseline,
                      "details",
                      stage,
                      `shell-corner-${scheme}.png`,
                    ),
                  ),
                )
              : view === "chat" && width === 1204 && ms === 20000
                ? data(
                    await readFile(
                      join(baseline, "stages", `${stage}-chat-${scheme}.png`),
                    ),
                  )
                : undefined;
          const savePair =
            windowWidth !== undefined ||
            (stage === "new-year" &&
              scheme === "dark" &&
              [212, 430, 1204, 1440, 1920].includes(width)) ||
            (stage === "celebration" &&
              scheme === "light" &&
              [820, 1440].includes(width)) ||
            (stage === "afterglow" && scheme === "light" && width === 369);
          const { pair, ...error } = await page.evaluate(
            (opts) => window.compare(opts),
            {
              ...frame,
              ref,
              baseline: old,
              savePair,
              ...(responsive && { slots: resolve(slots, frame) }),
            },
          );
          const row = { ...frame, ...error };
          rows.push({ ...row, failures: failures(row) });
          if (savePair) {
            const name = `${[stage, scheme, view, `${width}x${height}`, ms ?? "still", intensity, windowWidth].filter((v) => v !== undefined).join("-")}.png`;
            await writeFile(
              join(dir, name),
              Buffer.from(pair.split(",")[1], "base64"),
              { flag: "wx" },
            );
          }
        }
      } finally {
        await page.close();
      }
    }
    console.log(
      stage,
      stats.bytes,
      "bytes max corner",
      Math.max(...rows.filter((r) => r.view === "strip").map((r) => r.mae)),
      "max field",
      Math.max(...rows.filter((r) => r.view !== "strip").map((r) => r.mae)),
    );
  }
} finally {
  await session.browser.close();
  await writeFile(join(dir, "frames.json"), JSON.stringify(result, null, 2), {
    flag: "wx",
  });
}
const rows = Object.values(result).flatMap((r) => r.rows);
const failed = rows.filter((row) => row.failures.length);
const counts = {};
for (const row of failed)
  for (const issue of row.failures) counts[issue] = (counts[issue] ?? 0) + 1;
assert(
  !failed.length,
  `${failed.length}/${rows.length} frames failed, see frames.json. ${JSON.stringify(counts)}`,
);
console.log("Validated", stages.length, "stages,", rows.length, "frames");
