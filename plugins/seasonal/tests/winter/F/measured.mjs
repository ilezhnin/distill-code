// node measured.mjs <acceptance scripts/lib.mjs> <compare frames.json> <new dir>
// Diagnostic only. Replay one validated drawing per size against the original
// checkout. The installed collection is always tested separately by compare.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { validate } from "../../../tooling/validate.mjs";
import { capturePalette, placeAt } from "../../../tooling/winter/F/index.mjs";
import { studio } from "../../../tooling/winter/F/studio.mjs";
import { moonMaxWidth } from "../../../tooling/winter/F/geometry.mjs";
import { fragment } from "../complete.mjs";
import { failures } from "./parity/checks.mjs";
import { replay } from "./replay.mjs";

const [lib, schedule, dir] = process.argv.slice(2);
const { original, refPage, seek, uri, STAGES } = await import(
  pathToFileURL(lib)
);
const frames = JSON.parse(await readFile(schedule));
assert.deepEqual(Object.keys(frames), STAGES);
await mkdir(dir);
const src = await original();
const session = await studio();
const results = [];
const controls = [];

function drawing(data, view, box) {
  const slots = placeAt(data, view, box);
  const ids = new Set();
  function visit(n) {
    if (n.kind === "image") ids.add(n.image);
    else n.children.forEach(visit);
  }
  for (const { layers } of slots) for (const l of layers) visit(l.root);
  const images = data.images.filter((i) => ids.has(i.id));
  const pack = JSON.parse(
    JSON.stringify({
      format: "DecorationPack/1",
      id: "measured",
      images,
      slots,
      curves: data.curves,
      scenes: [],
      completion: null,
    }),
  );
  validate(pack, new Map(images.map(({ id }) => [id, data.resources.get(id)])));
  return pack.slots;
}

async function run(stage, scheme, rows, viewport) {
  const data = await capturePalette(session, stage, scheme, viewport);
  const shipped = fragment(stage, "F");
  for (const [id, bytes] of data.resources) {
    const reused = [...shipped.resources.values()].some((b) => b.equals(bytes));
    assert(reused, id);
  }
  const page = await refPage(session.browser, src, scheme, 1);
  try {
    // Align the reference rig's 20px gutter with canvas coordinates.
    await page.addStyleTag({ content: "#root {left:0;top:0}" });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });
    await page.evaluate(replay, {
      curves: data.curves,
      images: [...data.resources].map(([id, b]) => [id, uri(b)]),
    });
    for (const {
      view,
      width,
      height,
      scale,
      intensity,
      ms,
      windowWidth,
    } of rows) {
      const frame = {
        stage,
        scheme,
        view,
        width,
        height,
        scale,
        intensity,
        ms,
        windowWidth,
      };
      const strip = view === "strip";
      await page.setViewportSize({ width: windowWidth ?? width, height });
      await page.emulateMedia({
        reducedMotion: ms === null ? "reduce" : "no-preference",
      });
      await page.evaluate((args) => window.Ref.draw(args), {
        stage,
        kind: view === "chat" ? "chat" : "shell",
        slot: strip ? "chat" : view,
        W: width,
        H: height,
        side: strip ? width : 212,
        sideH: 0,
        i: intensity,
      });
      if (ms !== null) await seek(page, ms);
      const ref = await cdp.send("Page.captureScreenshot", {
        format: "png",
        clip: { x: 0, y: 0, width, height, scale },
      });
      const slots = drawing(data, view, {
        width,
        height,
        sidebarWidth: 212,
        queue: false,
      });
      const compare = (slots, savePair = false) =>
        page.evaluate((opts) => window.compare(opts), {
          ...frame,
          ref: `data:image/png;base64,${ref.data}`,
          slots,
          savePair,
        });
      const sample =
        stage === "new-year" &&
        scheme === "dark" &&
        intensity === 1 &&
        ms === 2000;
      const pairWanted =
        sample &&
        ((view === "home" && width === 1440 && height === 1060) ||
          (view === "chat" && width === 1204 && height === 796));
      const { pair, ...metrics } = await compare(slots, pairWanted);
      if (pair)
        await writeFile(
          join(dir, `${view}.png`),
          Buffer.from(pair.split(",")[1], "base64"),
          { flag: "wx" },
        );
      const row = { ...frame, ...metrics };
      results.push({ ...row, failures: failures(row) });
      if (pairWanted && view === "chat") {
        for (const fault of ["particle density", "particle trajectory"]) {
          const copy = structuredClone(slots);
          const field = copy[0].layers[1].root;
          if (fault === "particle density")
            field.children.push(structuredClone(field.children[0]));
          else field.x += 10;
          const bad = await compare(copy);
          const issues = failures({ ...frame, ...bad });
          assert(
            !failures(row).includes(fault) && issues.includes(fault),
            fault,
          );
          controls.push({ fault, issues, particles: bad.particles });
        }
      }
    }
  } finally {
    await page.close();
  }
}
try {
  for (const stage of STAGES) {
    for (const scheme of ["dark", "light"]) {
      const rows = frames[stage].rows.filter((r) => r.scheme === scheme);
      assert(rows.length);
      const wide = (r) =>
        stage === "afterglow" &&
        r.view === "strip" &&
        r.windowWidth >= moonMaxWidth;
      await run(
        stage,
        scheme,
        rows.filter((r) => !wide(r)),
        moonMaxWidth - 1,
      );
      if (rows.some(wide))
        await run(stage, scheme, rows.filter(wide), moonMaxWidth);
    }
    console.log(stage, results.length, "measured frames so far");
  }
} finally {
  await session.browser.close();
  await writeFile(
    join(dir, "frames.json"),
    JSON.stringify({ results, controls }, null, 2),
    { flag: "wx" },
  );
}
const failed = results.filter((r) => r.failures.length);
console.log(
  "Measured",
  results.length,
  "failed",
  failed.length,
  "controls",
  controls.length,
  "max displacement",
  Math.max(...results.map((r) => r.particles.maxDistance)),
);
assert.equal(controls.length, 2);
assert.equal(failed.length, 0);
