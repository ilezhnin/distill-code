// node compare.mjs <independent acceptance scripts/lib.mjs> <evidence> [stage]
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { mapTrack } from "../../../../tooling/motion.mjs";
import { collect } from "../../../../tooling/paper.mjs";
import { validate } from "../../../../tooling/validate.mjs";
import {
  arrange,
  prepare,
  showSheet,
} from "../../../../tooling/winter/F/atlas.mjs";
import { fieldAt } from "../../../../tooling/winter/F/fields.mjs";
import { marginPlacement } from "../../../../tooling/winter/F/geometry.mjs";
import { lightingAt } from "../../../../tooling/winter/F/lighting.mjs";
import { studio } from "../../../../tooling/winter/F/studio.mjs";

const [lib, dir, only] = process.argv.slice(2);
const { original, refPage, rigPage, seek, judge, uri, STAGES } = await import(
  pathToFileURL(lib)
);
await mkdir(dir, { recursive: true });
const src = await original();
const session = await studio();
const { browser } = session;
const rows = [];
const frames = [
  ["chat", 820, 540],
  ["chat", 1204, 796],
  ["chat", 1440, 860],
  ["chat", 1560, 900],
  ["chat", 1900, 1060],
  ["chat", 1204, 1000, 0.2, null],
  ["chat", 1440, 860, 0.5, 900000],
  ["home", 1440, 860],
  ["home", 1440, 1060],
  ["home", 1900, 1060],
];

async function compile(stage, scheme) {
  const page = await session.original(stage, scheme);
  try {
    const names = await page.evaluate(prepare);
    const { curves, groups, tracks } = await page.evaluate(collect, null);
    let i = 0;
    const motions = groups.map((g, j) =>
      g.map(({ count, rest }) => {
        assert(count && !rest);
        return Array.from({ length: count }, () =>
          mapTrack(tracks[i++], names[j]),
        );
      }),
    );
    assert.equal(i, tracks.length);
    const args = {
      motions,
      paper: "paper",
      lights: "lights",
      corner: "corner",
    };
    if (stage === "new-year" && scheme === "dark") {
      const hidden = await session.original(stage, scheme);
      try {
        await hidden.evaluate(prepare);
        await hidden.addStyleTag({
          content: "#chat .kit-lamp-edge { display:none }",
        });
        await assert.rejects(
          hidden.evaluate(arrange, args),
          /Hidden winter art: kit-lamp-edge/,
        );
      } finally {
        await hidden.close();
      }
    }
    const { pieces, sheets, winds } = await page.evaluate(arrange, args);
    const pack = {
      id: "lamp",
      format: "DecorationPack/1",
      completion: null,
      scenes: [],
      curves,
      images: [],
      slots: [],
    };
    const images = {},
      resources = new Map();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setDefaultBackgroundColorOverride", {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });
    for (const id of ["lights", "paper"]) {
      const { width, height, density } = sheets[id];
      await page.setViewportSize({ width, height });
      await page.evaluate(showSheet, id);
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png",
        clip: { x: 0, y: 0, width, height, scale: density },
      });
      const png = Buffer.from(data, "base64");
      images[id] = uri(png);
      resources.set(id, png);
      pack.images.push({
        id,
        width: width * density,
        height: height * density,
      });
    }
    assert.deepEqual(lightingAt(pieces, "page", scheme, {}), []);
    assert.deepEqual(lightingAt(pieces, "strip", scheme, {}), []);
    const checked = new Set();
    for (const [view, width, height] of frames) {
      const slot = `${view + width}x${height}`;
      if (checked.has(slot)) continue;
      checked.add(slot);
      const box = { width, height, sidebarWidth: 212, queue: false };
      const layers = lightingAt(pieces, view, scheme, box);
      pack.slots.push({ slot, layers });
      if (!layers.length) continue;
      const name = view === "chat" ? "chat" : "shell";
      const paper = pieces.find((p) => p.slot === `${name}-left` && !p.center);
      const { x, y, scale } = marginPlacement(paper, { ...box, view });
      const complete = [
        ...layers,
        ...fieldAt(winds, view, scheme, box),
        {
          ...layers[0],
          root: {
            kind: "group",
            x,
            y,
            base: { sx: scale, sy: scale },
            children: [paper.root],
          },
        },
      ];
      // Use the real slot name for validation. The comparison player indexes
      // each measured pack by frame name so it can share the decoded atlas.
      validate(
        { ...pack, slots: [{ slot: `${name}-background`, layers: complete }] },
        resources,
      );
      pack.slots.push({ slot: `complete${slot}`, layers: complete });
      if (view === "chat" && width === 1204 && height === 796) {
        const cut = structuredClone(layers);
        cut[0].root.clip = [0, 0, 148, 796];
        pack.slots.push({ slot: "cut", layers: cut });
        const unlit = structuredClone(layers);
        unlit[0].root.children.splice(0, 2);
        pack.slots.push({ slot: "unlit", layers: unlit });
      }
    }
    return await rigPage(browser, { pack, images }, 1);
  } finally {
    await page.close();
  }
}

// Four CSS pixels across the old strip boundary, plus two perpendicular
// profiles comparing the outside pixel with the one two pixels inside.
async function profile({ ref, got, seam }) {
  async function read(u) {
    const im = await createImageBitmap(await (await fetch(u)).blob());
    const c = new OffscreenCanvas(im.width, im.height).getContext("2d");
    c.drawImage(im, 0, 0);
    const d = c.getImageData(0, 0, im.width, im.height).data;
    const diff = (x, y, X, Y) =>
      Math.max(
        ...[0, 1, 2].map((i) =>
          Math.abs(
            d[(y * im.width + x) * 4 + i] - d[(Y * im.width + X) * 4 + i],
          ),
        ),
      );
    const steps = Array.from({ length: im.height }, (_, y) =>
      diff(seam - 2, y, seam + 2, y),
    );
    const top = [],
      left = [];
    for (let j = 20; j < 600; j += 20) {
      top.push(diff(j, 0, j, 2));
      left.push(diff(0, j, 2, j));
    }
    return {
      max: Math.max(...steps),
      rows: steps.filter((v) => v > 3).length,
      top,
      left,
    };
  }
  const a = await read(ref),
    b = await read(got);
  const error = (k) => Math.max(...a[k].map((v, j) => Math.abs(v - b[k][j])));
  return {
    original: a,
    output: b,
    topError: error("top"),
    leftError: error("left"),
  };
}

async function run(stage, scheme, J) {
  const R = await refPage(browser, src, scheme, 1);
  // The light is its own piece. Mask siblings to keep snow and thread
  // contrast out of the one-pixel profiles.
  await R.addStyleTag({
    content:
      ".kit-corner,.kit-margin[data-side=right],.isolated .kit-particles,.isolated .kit-margin:not(:has(.kit-lamp)){display:none!important}",
  });
  const G = await compile(stage, scheme);
  try {
    for (const [view, W, H, i = 1, ms = 2000] of frames) {
      const chat = view === "chat",
        side = chat ? 0 : 212;
      const bg = chat
        ? scheme === "dark"
          ? [21, 43, 56]
          : [255, 255, 255]
        : scheme === "dark"
          ? [13, 27, 38]
          : [238, 247, 253];
      for (const p of [R, G])
        await p.evaluate((b) => {
          document.body.style.background = `rgb(${b})`;
        }, bg);
      await R.emulateMedia({
        reducedMotion: ms === null ? "reduce" : "no-preference",
      });
      await R.evaluate((a) => window.Ref.draw(a), {
        stage,
        kind: chat ? "chat" : "shell",
        slot: view,
        W,
        H,
        side,
        sideH: 560,
        i,
      });
      if (ms !== null) await seek(R, ms);
      const clip = {
        x: 20 + side,
        y: 20,
        width: 620,
        height: Math.min(H, 600),
      };

      const free = (W - side - (chat ? 860 : 664)) / 2;
      const seam = Math.floor(free - Math.min(40, Math.max(24, free * 0.065)));
      const negative = stage === "new-year" && chat && W === 1204 && i === 1;
      for (const variant of [
        "isolated",
        ...(negative ? ["cut", "unlit"] : []),
        ...(W === 820 ? [] : ["complete"]),
      ]) {
        const complete = variant === "complete";
        const id = `${view + W}x${H}`;
        const slot = complete
          ? `complete${id}`
          : variant === "isolated"
            ? id
            : variant;
        await R.evaluate(
          (v) => document.body.classList.toggle("isolated", v),
          !complete,
        );
        if (ms !== null) await seek(R, ms);
        const ref = uri(await R.screenshot({ clip }));
        const matched = await G.evaluate((a) => window.mount(a), {
          scheme,
          i,
          boxes: [{ slot, view, W, H, left: 0, top: 0 }],
        });
        assert.equal(
          matched[slot]?.length ?? 0,
          W === 820 ? 0 : complete ? 3 : 1,
        );
        await G.evaluate((t) => window.seek(t), ms);
        const got = uri(await G.screenshot({ clip }));
        const pair =
          complete &&
          stage === "new-year" &&
          i === 1 &&
          [1204, 1440].includes(W);
        const { url, mae, rel } = await J.evaluate((a) => window.judge(a), {
          ref,
          got,
          bg,
          pair,
        });
        if (pair)
          await writeFile(
            join(dir, `${[stage, scheme, view, W, H].join("-")}.png`),
            Buffer.from(url, "base64"),
          );
        const values =
          W === 820 ? null : await J.evaluate(profile, { ref, got, seam });
        const issues = [];
        if (mae > 2 || rel > 0.3) issues.push("visible ink");
        if (values && !complete) {
          if (
            values.output.max > values.original.max + 8 ||
            values.output.rows > values.original.rows + 15
          )
            issues.push("seam");
          if (chat && Math.max(values.topError, values.leftError) > 12)
            issues.push("rim");
        }
        rows.push({
          stage,
          scheme,
          view,
          W,
          H,
          i,
          ms,
          variant,
          mae,
          rel,
          values,
          issues,
        });
      }
    }
  } finally {
    await R.close();
    await G.close();
  }
}

try {
  const J = await judge(browser);
  for (const stage of only ? [only] : STAGES) {
    for (const scheme of ["dark", "light"]) await run(stage, scheme, J);
    await writeFile(join(dir, "profiles.json"), JSON.stringify(rows, null, 2));
    console.log(stage, rows.length, "samples");
  }
  const failed = rows.filter((r) =>
    r.variant === "cut"
      ? !r.issues.includes("seam")
      : r.variant === "unlit"
        ? !r.issues.includes("rim")
        : r.issues.length,
  );
  console.log(
    "Failed:",
    failed.length,
    failed.slice(0, 5).map(({ values, ...r }) => r),
  );
  assert.equal(failed.length, 0);
} finally {
  await browser.close();
}
