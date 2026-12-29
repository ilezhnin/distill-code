// node tests/occasions/shard-a/compare.mjs <output root> <host checkout> <scratch> [occasion] [--preview]
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { readVisual } from "../../../build/pack.mjs";
import { capture } from "../../../tooling/occasions/shard-a/index.mjs";
import {
  bundle,
  occasions,
  studio,
} from "../../../tooling/occasions/shard-a/studio.mjs";

const [root, host, scratch, only] = process.argv
  .slice(2)
  .filter((a) => a !== "--preview");
const preview = process.argv.includes("--preview");
const scripts = [];
for (const [file, name] of [
  ["contract", "Contract"],
  ["visuals/layout", "Layout"],
  ["visuals/paint", "Paint"],
  ["visuals/card", "Card"],
]) {
  scripts.push(
    (await bundle(join(host, "src/shared/decorations", `${file}.ts`), name))
      .code,
  );
}

function mount({ pack, id, scheme, boxes, scenes, samples, mode, reduced }) {
  const parsed = window.Contract.parsePack(JSON.parse(pack), id);
  function checkLight(node) {
    if (node.kind === "image") {
      const density = node.source[2] / node.width;
      if (![1, 3].includes(density) || density * node.height !== node.source[3])
        throw Error("Unexpected texture density");
      return;
    }
    if (
      node.children.length === 4 &&
      node.children.every((c) => c.kind === "image" && c.base?.sx && c.base?.sy)
    )
      throw Error("Mirrored glow quadrants");
    node.children.forEach(checkLight);
  }
  for (const slot of parsed.slots)
    for (const layer of slot.layers ?? []) checkLight(layer.root);
  const frames = [],
    images = new Map();
  const surface = (
    el,
    slot,
    width,
    height,
    x,
    y,
    view,
    scene,
    clock,
    panelWidth = 0,
    composer = true,
  ) => {
    const rise =
      slot.endsWith("-rim") && !slot.startsWith("toast")
        ? 10
        : slot === "composer"
          ? 17
          : 0;
    const total = rise === 10 ? 18 : height + rise;
    const parent = document.createElement("div");
    parent.style.cssText = `position:absolute;left:${x}px;top:${y}px;width:${width}px;height:${total}px;overflow:clip;`;
    document.body.append(parent);
    parent.append(el);
    Object.assign(el.style, {
      display: "block",
      width: `${width}px`,
      height: `${height}px`,
      top: `${rise}px`,
    });
    const insetLeft = view === "home" ? 260 : 0;
    const box = {
      width,
      height,
      rise,
      view,
      scheme,
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      panelWidth,
      composer,
      insetLeft,
      availableWidth: width - insetLeft,
      availableHeight: height,
      clear: view === "home",
    };
    const item = scene
      ? parsed.scenes.find((s) => s.id === scene.id)
      : parsed.slots.find((s) => s.slot === slot);
    if (!item) throw Error(`Missing ${slot}`);
    const time =
      clock ??
      (scene ? scene.durationMs * 0.52 : slot === "toast-emblem" ? 490 : 5300);
    const canvas = document.createElement("canvas");
    const layers = item.layers?.filter((l) =>
      window.Layout.matches(l, box, slot),
    );
    const drawing =
      layers && window.Layout.drawing(canvas, slot, box, layers, 1);
    if (
      scene &&
      composer &&
      [...drawing.visible.keys()].some((n) => n.tracks?.some((t) => t.loop))
    )
      throw Error(`Scene repeats live motion: ${scene.id}`);
    if (slot === "composer" && id === "easter") {
      const lamp = layers[0].root.children.find(
        (n) => n.when?.maxPanelWidth === 1210,
      );
      const lit = panelWidth < 1210;
      if (lamp && drawing.visible.has(lamp) !== lit)
        throw Error("Wrong Easter lamp");
    }
    frames.push({
      x,
      y,
      width,
      height: total,
      slot,
      el,
      parent,
      item,
      canvas,
      drawing,
      time,
    });
  };
  const lookup = (id) => document.getElementById(id);
  if (mode === "combined") {
    for (const [i, scene] of scenes.entries()) {
      const responsive = parsed.scenes
        .find((s) => s.id === scene.id)
        .layers.some((l) => l.when.composer !== undefined);
      for (const [j, [width, phase, panel]] of samples.entries()) {
        if (!responsive && (panel === 0 || panel >= 1210)) continue;
        const x = i * 752,
          y = j * 38;
        const time = scene.durationMs * phase;
        const copy = lookup(`${scene.id}-${j}-trim`);
        const puppet = lookup(`${scene.id}-${j}`);
        if (!panel) {
          surface(
            puppet,
            "scene",
            width,
            34,
            x,
            y,
            undefined,
            scene,
            time,
            0,
            false,
          );
          continue;
        }
        surface(
          copy,
          "composer",
          width,
          9,
          x,
          y + 8,
          undefined,
          undefined,
          time + 61200,
          panel,
        );
        surface(
          puppet,
          "scene",
          Math.min(width, 360),
          34,
          x,
          y,
          undefined,
          scene,
          time,
        );
        // The built-in CSS moves the live trim above the puppet and hides
        // its fallback wing. The new host opts in via layer.when.composer.
        if (responsive) frames.at(-2).parent.style.zIndex = "1";
        const slot = frames.at(-1).parent;
        slot.dataset.seasonalSlot = "composer";
        slot.style.width = `${panel}px`;
        slot.style.clipPath = `inset(0 ${panel - width}px 0 0)`;
        slot.style.container = "seasonal-chat / inline-size";
        slot.prepend(copy);
        Object.assign(copy.style, {
          position: "absolute",
          top: "25px",
          left: "0",
        });
        if (
          getComputedStyle(puppet.querySelector(".kit-ledge-wing")).display !==
          "none"
        )
          throw Error("Duplicate React wing");
      }
    }
    for (const source of document.querySelectorAll("[data-reference]"))
      source.remove();
  } else {
    const sidebar = lookup("home");
    sidebar.style.setProperty("--app-sidebar-outer-width", "260px");
    surface(
      sidebar,
      "shell-background",
      reduced ? 1440 : 1860,
      reduced ? 1080 : 870,
      0,
      0,
      "home",
    );
    surface(
      lookup("chat"),
      "chat-background",
      reduced ? 1280 : 1740,
      850,
      0,
      1090,
    );
    surface(lookup("strip"), "shell-corner", 430, 210, 0, 1950, "chat");
    const used = new Set();
    const positions = {
      "sidebar-rim": [450, 1950],
      "chat-rim": [450, 1980],
      "chat-hang": [450, 2010],
      composer: [450, 2050],
      "toast-card": [450, 2090],
      "toast-rim": [820, 2098],
      "toast-emblem": [830, 2120],
    };
    for (const { slot, id, width, height } of boxes) {
      if (slot !== "avatar" && used.has(slot)) continue;
      used.add(slot);
      const [x, y] =
        slot === "avatar"
          ? [width === 36 ? 1180 : 1240, 2020]
          : positions[slot];
      const measured =
        reduced && slot === "chat-rim"
          ? 1186
          : reduced && slot === "sidebar-rim"
            ? 379
            : width;
      surface(lookup(id), slot, measured, height, x, y);
    }
    for (const el of document.querySelectorAll("body>div"))
      if (!frames.some((f) => f.parent === el)) el.remove();
  }
  for (const f of frames) {
    for (const a of f.el.getAnimations({ subtree: true })) {
      a.pause();
      a.currentTime =
        a.animationName === "cosmos-flown" ? f.time - 61200 : f.time;
    }
  }
  const all = frames.map((f) => f.drawing).filter(Boolean);
  const admission = window.Layout.admit(all, parsed);
  if (admission.refusal) throw Error(admission.refusal);
  window.loadImage = async (name, encoded) => {
    const blob = await (await fetch(`data:image/png;base64,${encoded}`)).blob();
    images.set(name, await createImageBitmap(blob));
  };
  window.replay = () => {
    const painter = new window.Paint.Painter();
    for (const { drawing, slot, item, time, el, parent, canvas } of frames) {
      el.remove();
      if (slot === "toast-card") {
        const { background, line } = window.Card.cardPaint(item[scheme]);
        parent.style.background = background;
        const border = document.createElement("span");
        border.className = "kit-tint-line";
        border.style.background = line;
        parent.append(border);
      } else {
        canvas.style.display = "block";
        parent.append(canvas);
        if (
          !painter.paint(
            drawing,
            images,
            parsed.curves,
            1,
            reduced ? null : time,
          )
        )
          throw Error(`Empty ${slot}`);
      }
    }
  };
  return {
    rects: frames.map(({ x, y, width, height, slot }) => ({
      x,
      y,
      width,
      height,
      slot,
    })),
    images: [...new Set(all.flatMap((d) => [...d.images]))],
  };
}

async function compare({ ref, actual, rects }) {
  const bitmaps = [];
  for (const png of [ref, actual])
    bitmaps.push(
      await createImageBitmap(
        await (await fetch(`data:image/png;base64,${png}`)).blob(),
      ),
    );
  const c = document.createElement("canvas"),
    ctx = c.getContext("2d", { willReadFrequently: true });
  c.width = bitmaps[0].width;
  c.height = bitmaps[0].height;
  const result = rects.map(({ x, y, width, height, slot }) => {
    const [a, b] = bitmaps.map((img) => {
      ctx.drawImage(img, 0, 0);
      return ctx.getImageData(x, y, width, height).data;
    });
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    return [slot, Math.round((diff / (width * height * 3)) * 100) / 100];
  });
  const sheet = document.createElement("canvas"),
    out = sheet.getContext("2d");
  const scenes = c.height < 300;
  sheet.width = scenes ? c.width : 1360;
  sheet.height = scenes ? c.height * 2 : 856;
  bitmaps.forEach((img, i) => {
    if (scenes) out.drawImage(img, 0, i * c.height);
    else {
      out.drawImage(img, 0, 0, 1860, 1080, i * 680, 0, 680, 395);
      out.drawImage(img, 0, 1090, 1740, 850, i * 680, 396, 680, 332);
      out.drawImage(img, 0, 1950, 430, 210, i * 680, 730, 230, 112);
      out.drawImage(img, 450, 1950, 1280, 105, i * 680 + 232, 730, 448, 37);
      out.drawImage(img, 450, 2050, 750, 120, i * 680 + 232, 774, 375, 60);
      out.drawImage(img, 1240, 2020, 160, 160, i * 680 + 610, 775, 70, 70);
    }
  });
  return { result, sheet: sheet.toDataURL().split(",")[1] };
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
try {
  const draw = await studio(browser);
  for (const id of only ? [only] : occasions) {
    const { content } = readVisual(root, id);
    let pack = content.toString();
    if (preview) {
      // Exercise the panel-aware host while the release builder still
      // accepts only the original conditions. Use the same verified PNGs.
      const candidate = await capture(draw, id);
      for (const [name, bytes] of candidate.images)
        assert(
          bytes.equals(
            readFileSync(join(root, "decorations/paper/images", `${name}.png`)),
          ),
        );
      pack = JSON.stringify({
        ...candidate.pack,
        completion: JSON.parse(pack).completion,
      });
    }
    for (const scheme of ["dark", "light"])
      for (const variant of ["combined", "motion", "reduced"]) {
        const mode = variant === "combined" ? "combined" : "art",
          reduced = variant === "reduced";
        const { page, boxes, scenes, samples } = await draw(
          id,
          scheme,
          mode,
          reduced,
        );
        try {
          await page.setViewportSize(
            mode === "art"
              ? { width: 1860, height: 2180 }
              : { width: 1504, height: 228 },
          );
          await page.addStyleTag({
            content: `body {background:${scheme === "dark" ? "#1c1d20" : "#f8f8f8"}}`,
          });
          for (const code of scripts)
            await page.addScriptTag({ content: code });
          const { rects, images } = await page.evaluate(mount, {
            pack,
            id,
            scheme,
            boxes,
            scenes,
            samples,
            mode,
            reduced,
          });
          for (const name of images) {
            const bytes = readFileSync(
              join(root, "decorations/paper/images", `${name}.png`),
            );
            await page.evaluate(
              ([name, b64]) => window.loadImage(name, b64),
              [name, bytes.toString("base64")],
            );
          }
          const ref = await page.screenshot();
          await page.evaluate(() => window.replay());
          const actual = await page.screenshot();
          const { result, sheet } = await page.evaluate(compare, {
            ref: ref.toString("base64"),
            actual: actual.toString("base64"),
            rects,
          });
          writeFileSync(
            join(
              scratch,
              `${preview ? "preview-" : ""}${[id, scheme, variant].join("-")}.png`,
            ),
            Buffer.from(sheet, "base64"),
          );
          console.log(
            id,
            scheme,
            variant,
            Math.max(...result.map(([, v]) => v)),
          );
          assert(
            result.every(
              ([slot, value]) =>
                value <
                (slot.endsWith("background") ? 3 : slot === "scene" ? 6 : 12),
            ),
            JSON.stringify(result),
          );
        } finally {
          await page.close();
        }
      }
  }
} catch (e) {
  console.log(`Failed ${e.stack.slice(0, 430).replaceAll("\n", " ")}`);
  process.exitCode = 1;
} finally {
  await browser.close();
}
