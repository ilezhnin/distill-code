import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { readVisual } from "../../../build/pack.mjs";
import {
  occasions,
  ornaments,
  studio,
} from "../../../tooling/occasions/shard-e/studio.mjs";

function tracks(node) {
  return [...(node.tracks ?? []), ...(node.children ?? []).flatMap(tracks)];
}

export function checkScene(scene) {
  for (const scheme of ["dark", "light"]) {
    const layers = scene.layers.filter((l) => l.when.scheme === scheme);
    assert.equal(
      layers.filter((l) => l.when.composer === false).length,
      1,
      "Expected one fallback wing per palette",
    );
    const actions = layers.filter((l) => l.when.composer !== false);
    assert(actions.length, "Missing scene action");
    for (const { root } of actions) {
      const motion = tracks(root);
      assert(motion.length, "Static scene action");
      assert(!motion.some((t) => t.loop), "Ambient motion in a scene");
    }
  }
}

const hostModules = `
export {parsePack} from "../../decorations/contract";
export {Painter} from "../../decorations/visuals/paint";
export {matches,drawing} from "../../decorations/visuals/layout";
export {cardPaint} from "../../decorations/visuals/card";
export {envelope, sample, strength} from "../../decorations/visuals/motion";
`;

async function compose({ scheme, boxes, still, width, composer }) {
  const { pack, images, Stage } = window;
  for (const el of document.querySelectorAll("[data-output]")) el.remove();
  document.body.classList.add("app-zoom-scope");
  Stage.draw(
    boxes.map((b) => ({
      ...b,
      combined: b.slot !== "scene" || composer,
      height: ["sidebar-rim", "chat-rim"].includes(b.slot)
        ? 18
        : b.slot === "composer"
          ? 26
          : b.height,
    })),
  );
  const painter = new Stage.Painter();
  const background = scheme === "dark" ? "#18191f" : "#f7f8fc";
  document.body.style.background = background;
  for (const b of boxes) {
    const { name, slot, view, x, y } = b;
    const original = document.getElementById(name);
    const mount =
      original.parentElement.tagName === "MAIN"
        ? original.parentElement
        : original;
    original.style.setProperty("--spacing-app-panel-gutter-bottom", "0px");
    original.style.setProperty(
      "--app-sidebar-outer-height",
      view === "home" ? `${b.height}px` : "0px",
    );
    original.style.setProperty("--seasonal-sidebar-height", "0px");
    original.style.setProperty("--seasonal-bottom-gap", "0px");
    original.style.setProperty("--seasonal-radius", "0px");
    Object.assign(mount.style, {
      position: "absolute",
      top: `${y}px`,
      left: `${slot === "chat-hang" ? x - 12 : x}px`,
      overflow: "visible",
    });
    if (view || slot === "scene")
      Object.assign(original.style, {
        overflow: "clip",
        transition: "none",
        opacity: "1",
      });
    if (
      slot === "chat-hang" &&
      original.querySelector(".seasonal-surface-art").clientWidth !== b.width
    )
      throw Error("Chat inset counted twice");
    if (slot === "scene") {
      const wing = original.querySelector(".kit-ledge-wing");
      if (
        !wing ||
        (getComputedStyle(wing).display === "none") !== composer ||
        !(composer ? original.querySelector(".seasonal-scene") : original)
          ?.clientWidth
      )
        throw Error("Wrong reference wing or hidden scene");
    }
  }
  // Paint a live trim once, independently of the scene clock. With the
  // composer absent the matching fallback is part of the scene itself.
  for (const b of boxes.flatMap((b) =>
    b.slot === "scene" && composer
      ? [{ ...b, slot: "composer", height: 9, y: b.y + 8 }, b]
      : [b],
  )) {
    const { name, slot, view, x, y, inset = 0 } = b;
    const rise = ["sidebar-rim", "chat-rim"].includes(slot)
      ? 10
      : slot === "composer"
        ? 17
        : 0;
    const entry =
      slot === "scene"
        ? pack.scenes.find((s) => s.id === name)
        : pack.slots.find((s) => s.slot === slot);
    if (!entry) throw Error(`Missing ${name}`);
    const target = document.createElement(
      slot === "toast-card" ? "div" : "canvas",
    );
    Object.assign(target.style, {
      position: "absolute",
      left: `${x + width}px`,
      top: `${y}px`,
      width: `${b.width}px`,
      height: `${rise === 10 ? 18 : b.height + rise}px`,
    });
    if (b.slot === "composer" && pack.scenes.some((s) => s.id === name))
      target.style.zIndex = "1";
    target.dataset.output = "";
    document.body.append(target);
    if (slot === "toast-card") {
      const paint = Stage.cardPaint(entry[scheme]);
      target.style.background = paint.background;
      const stroke = document.createElement("div");
      stroke.className = "kit-tint-line";
      stroke.style.background = paint.line;
      target.append(stroke);
      continue;
    }
    const box = {
      width: b.width,
      height: b.height,
      rise,
      insetLeft: inset,
      availableWidth: b.width - inset,
      availableHeight: b.height,
      scheme,
      view,
      clear: view === "home",
      composer,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
    };
    const layers = entry.layers.filter((l) => Stage.matches(l, box, slot));
    if (slot === "scene") {
      const wings = layers.filter((l) => l.when.composer === false);
      if (wings.length !== Number(!composer) || layers.length === wings.length)
        throw Error("Wrong scene composition");
    }
    const drawing = Stage.drawing(target, slot, box, layers, 1);
    if (
      !painter.paint(
        drawing,
        images,
        pack.curves,
        1,
        still ? null : slot === "scene" ? 6200 : 720,
      )
    )
      throw Error(`Empty ${slot}`);
    if (slot === "scene")
      target.style.opacity = String(Stage.envelope(6200 / entry.durationMs));
  }
  await new Promise(requestAnimationFrame);
  for (const anim of document.getAnimations()) {
    anim.pause();
    const scene = anim.effect.target.closest(".seasonal-scene");
    if (still && scene) {
      const id = scene.closest("[id]").id;
      anim.currentTime =
        { "snowman-build": 9800, "fox-pounce": 3500, bullfinch: 3200 }[id] ??
        pack.scenes.find((s) => s.id === id).durationMs / 2;
    } else anim.currentTime = scene ? 6200 : 720;
  }
}

async function summarize(png) {
  const bitmap = await createImageBitmap(
    await (await fetch(`data:image/png;base64,${png}`)).blob(),
  );
  const canvas = document.createElement("canvas");
  const w = bitmap.width / 2,
    h = bitmap.height;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const a = ctx.getImageData(0, 0, w, h).data;
  ctx.drawImage(bitmap, -w, 0);
  const b = ctx.getImageData(0, 0, w, h).data;
  let sum = 0,
    bad = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(
      Math.abs(a[i] - b[i]),
      Math.abs(a[i + 1] - b[i + 1]),
      Math.abs(a[i + 2] - b[i + 2]),
    );
    sum += d;
    if (d > 45) bad++;
  }
  canvas.width = w;
  canvas.height = Math.ceil(h / 2);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h / 2);
  return { mean: sum / w / h, bad, preview: canvas.toDataURL().split(",")[1] };
}

export async function compare(browser, root, host, scratch, id) {
  const modules = hostModules.replaceAll(
    "../../decorations",
    resolve(host, "src/shared/decorations").replaceAll("\\", "/"),
  );
  const render = await studio(id, undefined, modules);
  const { content, stats } = readVisual(root, id);
  assert(
    stats.pixels < 23000000 && stats.nodes < 3600,
    "Insufficient pack headroom",
  );
  const pack = JSON.parse(content);
  assert.equal(pack.slots.length, 11);
  const slot = (name) => pack.slots.find((item) => item.slot === name);
  function checkLight(n) {
    if (
      n.response === "quadratic" &&
      n.children?.some(
        (c) => c.kind === "image" && (c.base?.sx === -1 || c.base?.sy === -1),
      ) &&
      n.children.length === 4
    )
      assert.fail("Mirrored glow quadrants");
    for (const child of n.children ?? []) checkLight(child);
  }
  for (const name of ["shell-background", "chat-background"])
    for (const layer of slot(name).layers) checkLight(layer.root);
  for (const { root } of slot("toast-emblem").layers) {
    assert(
      tracks(root).some(
        (t) => !t.loop && t.durationMs === 1400 && t.delayMs === 120,
      ),
    );
  }
  for (const layer of slot("sidebar-rim").layers.filter(
    (l) => l.fit === "fixed" && !l.anchor[0],
  )) {
    assert.deepEqual(layer.edgeFade, {
      rightPx: 32,
      belowWidth: 380,
      mode: "shrink",
    });
  }
  if (id === "winter-wonderland") {
    const lights = slot("sidebar-rim").layers.filter(
      (l) => l.anchor[0] && !l.when.minWidth,
    );
    assert.equal(lights.length, 2, "Fence light missing on narrow sidebars");
  }
  for (const scene of pack.scenes) checkScene(scene);
  for (const scheme of ["dark", "light"]) {
    const page = await browser.newPage({
      offline: true,
      viewport: { width: 3600, height: 1900 },
    });
    try {
      const scenes = await render(page, scheme);
      // The standalone authoring sheet leaves the app's mounting boxes to us.
      await page.addStyleTag({
        content: `
        .seasonal-surface-art { position:absolute; inset:0 }
        [data-seasonal-slot="chat-hang"] > .seasonal-surface-art { inset-inline:12px }
        [data-seasonal-slot="composer"] > .seasonal-surface-art,
        [data-seasonal-slot$="-rim"] > .seasonal-surface-art { top:auto; height:9px }
        .seasonal-scene-anchor { position:absolute; inset:0 }
      `,
      });
      assert.deepEqual(
        pack.scenes.map(({ layers, ...s }) => s),
        scenes,
      );
      await page.evaluate(
        ({ pack, id }) => {
          window.pack = window.Stage.parsePack(pack, id);
          window.images = new Map();
        },
        { pack, id },
      );
      if (id === "tanabata") {
        const poses = await page.evaluate((scheme) => {
          const { pack, Stage } = window;
          const stars = [];
          function visit(n) {
            if (n.appear && n.tracks?.[0].fields.join() === "opacity") {
              const track = n.tracks[0];
              const start = track.durationMs + track.delayMs;
              stars.push([
                Stage.strength(n, 1),
                Stage.sample(n, pack.curves, null).opacity,
                Stage.sample(n, pack.curves, start).opacity,
              ]);
            }
            n.children?.forEach(visit);
          }
          for (const layer of pack.slots.find(
            (s) => s.slot === "chat-background",
          ).layers)
            if (layer.when.scheme === scheme) visit(layer.root);
          return stars;
        }, scheme);
        assert.equal(
          poses.filter(
            ([strength, base, first]) =>
              strength === 1 && base === 0.14 && first === 0.042,
          ).length,
          8,
        );
        assert.equal(
          poses.filter(([, base, first]) => base === 1 && first === 0.3).length,
          22,
        );
      }
      for (const { id: key } of pack.images) {
        assert(key.startsWith(`${id}-`));
        const png = readFileSync(
          join(root, "decorations/paper/images", `${key}.png`),
          "base64",
        );
        await page.evaluate(
          async ({ key, png }) => {
            const bytes = await (
              await fetch(`data:image/png;base64,${png}`)
            ).blob();
            window.images.set(key, await createImageBitmap(bytes));
          },
          { key, png },
        );
      }
      for (const still of [false, true]) {
        await page.emulateMedia({
          reducedMotion: still ? "reduce" : "no-preference",
        });
        const width = 1800;
        const boxes = [
          {
            name: "home",
            view: "home",
            inset: 240,
            width: still ? 1800 : 1440,
            height: 900,
            x: 0,
            y: 0,
            slot: "shell-background",
          },
          {
            name: "panel",
            view: "panel",
            width: still ? 1160 : 1520,
            height: 620,
            x: 0,
            y: 908,
            slot: "chat-background",
          },
          {
            name: "corner",
            view: "chat",
            inset: 270,
            width: 270,
            height: 218,
            x: 1526,
            y: 960,
            slot: "shell-corner",
          },
        ];
        const positions = [
          [0, 1550],
          [450, 1550],
          [450, 1576],
          [0, 1600],
          [1410, 1550],
          [1510, 1550],
          [610, 1600],
          [610, 1591],
          [1000, 1620],
        ];
        ornaments.forEach(([slot, w, h], i) => {
          const [x, y] = positions[i];
          boxes.push({ slot, width: w, height: h, x, y, name: `trim${i}` });
        });
        boxes.push(
          {
            slot: "sidebar-rim",
            width: 204,
            height: 9,
            x: 0,
            y: 1576,
            name: "narrow",
          },
          {
            slot: "chat-rim",
            width: 859,
            height: 9,
            x: 0,
            y: 1770,
            name: "small-rim",
          },
          {
            slot: "chat-hang",
            width: 967,
            height: 17,
            x: 0,
            y: 1790,
            name: "narrow-hang",
          },
          {
            slot: "chat-hang",
            width: 968,
            height: 17,
            x: 0,
            y: 1820,
            name: "wide-hang",
          },
        );
        scenes.forEach((s, i) => {
          boxes.push({
            name: s.id,
            slot: "scene",
            width: 360,
            height: 34,
            x: 370 * i,
            y: 1710,
          });
        });
        for (const composer of [true, false]) {
          const mode =
            (still ? "still" : "motion") + (composer ? "-live" : "-wing");
          await page.evaluate(compose, {
            scheme,
            boxes,
            still,
            width,
            composer,
          });
          const png = await page.screenshot();
          if (process.env.FULL_SHEETS)
            writeFileSync(
              join(scratch, `${id}-${scheme}-${mode}-full.png`),
              png,
            );
          const { mean, bad, preview } = await page.evaluate(
            summarize,
            png.toString("base64"),
          );
          console.log(id, scheme, mode, mean.toFixed(3), bad);
          writeFileSync(
            join(scratch, `${id}-${scheme}-${mode}.png`),
            Buffer.from(preview, "base64"),
          );
        }
      }
    } finally {
      await page.close();
    }
  }
}

if (import.meta.main) {
  const [root, host, scratch, ...ids] = process.argv.slice(2);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    for (const id of ids.length ? ids : occasions) {
      try {
        await compare(browser, root, host, scratch, id);
      } catch (e) {
        process.exitCode = 1;
        console.log(id, e.stack.slice(0, 900));
      }
    }
  } finally {
    await browser.close();
  }
}
