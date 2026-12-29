// node tests/occasions/shard-c/compare.mjs OUTPUT_ROOT HOST_ROOT DISPOSABLE_SHEETS
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { launch } from "../../../tooling/occasions/shard-c/index.mjs";
import { build, normalizePath } from "vite";
import { readVisual } from "../../../build/pack.mjs";
import { studio, names } from "../../../tooling/occasions/shard-c/studio.mjs";

async function player(root) {
  const entry = normalizePath(
    join(root, "src/shared/decorations/test-player.ts"),
  );
  const [{ output }] = await build({
    root,
    configFile: false,
    publicDir: false,
    envFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "test-player",
        resolveId(id) {
          if (normalizePath(id) === entry) return entry;
        },
        load(id) {
          if (id === entry)
            return `
 export {Painter} from './visuals/paint';
 export {matches,drawing} from './visuals/layout';
 export {parsePack} from './contract';
 export {cardPaint} from './visuals/card';`;
        },
      },
    ],
    build: {
      write: false,
      lib: { entry, name: "Host", formats: ["iife"], fileName: "host" },
    },
  });
  return output.find((o) => o.type === "chunk").code;
}

function cases(width, height, sidebar) {
  const boxes = [];
  const add = (slot, width, height, rise = 0, props = {}) =>
    boxes.push({
      id: `case${boxes.length}`,
      slot,
      width,
      height,
      rise,
      ...props,
    });
  add("shell-background", width, height, 0, { view: "home", sidebar });
  add("chat-background", width - sidebar, height, 0, { view: "chat" });
  add("shell-corner", sidebar, 190, 0, { view: "strip", sidebar });
  add("sidebar-rim", sidebar - 24, 9, 10);
  add("chat-rim", width - sidebar - 24, 9, 10);
  add("chat-hang", width - sidebar - 24, 17);
  add("composer", 548, 9, 17, { chatWidth: width, home: true });
  add("composer", 600, 9, 17, { chatWidth: 660 });
  add("composer", 748, 9, 17, { chatWidth: width - sidebar });
  for (const play of [0, 1])
    add("composer", 748, 9, 25, { chatWidth: width - sidebar, play });
  add("avatar", 36, 36);
  add("avatar", 160, 160);
  add("toast-card", 356, 74);
  add("toast-rim", 330, 9);
  add("toast-emblem", 28, 28);
  return boxes;
}

async function compare(page, source, code, scheme, pack, images, still) {
  const width = still ? 2220 : 1440,
    height = still ? 800 : 900,
    sidebar = still ? 430 : 300;
  await page.setViewportSize({ width, height: 2600 });
  await page.emulateMedia({
    reducedMotion: still ? "reduce" : "no-preference",
  });
  const boxes = cases(width, height, sidebar);
  const { scenes } = await source(page, scheme, boxes);
  await page.addStyleTag({
    path: join(host, "src/shared/seasonal/visuals/seasonal.css"),
  });
  await page.addStyleTag({
    content: "[data-seasonal-chat-atmosphere]{transition:none}",
  });
  for (const box of boxes)
    if (box.play !== undefined) box.scene = scenes[box.play];
  await page.addScriptTag({ content: code });
  await page.evaluate(
    async ({ boxes, scheme, pack, images, still }) => {
      const { Painter, parsePack, matches, drawing, cardPaint } = window.Host;
      const model = parsePack(pack, pack.id);
      const bitmap = new Map();
      for (const [id, b64] of images) {
        const binary = Uint8Array.fromBase64(b64);
        bitmap.set(
          id,
          await createImageBitmap(new Blob([binary], { type: "image/png" })),
        );
      }
      // Check the stroke pixels, not just the existence of an image node.
      const strokes = {
        "duck-untangles": [
          [38, 12],
          [52, 12],
        ],
        "lunar-dragon": Array(5).fill([12, 56]),
        "harvest-scarecrow": [[14, 12]],
      };
      for (const scene of model.scenes) {
        if (!Object.hasOwn(strokes, scene.id)) continue;
        const expected = strokes[scene.id].slice();
        function visit(n) {
          if (n.kind === "group") return n.children.forEach(visit);
          const i = expected.findIndex(
            ([w, h]) => n.width === w && n.height === h,
          );
          if (i < 0) return;
          const [x, y, w, h] = n.source;
          const ctx = new OffscreenCanvas(w, h).getContext("2d");
          ctx.drawImage(bitmap.get(n.image), x, y, w, h, 0, 0, w, h);
          if (
            !ctx
              .getImageData(0, 0, w, h)
              .data.some((v, k) => k % 4 === 3 && v > 64)
          )
            throw Error(`Blank stroke: ${scene.id}`);
          expected.splice(i, 1);
        }
        visit(scene.layers.find((l) => l.when.scheme === scheme).root);
        if (expected.length) throw Error(`Missing strokes: ${scene.id}`);
      }
      const painter = new Painter();
      document.body.style.setProperty(
        "--spacing-app-panel-gutter-bottom",
        "0px",
      );
      document.body.style.background =
        scheme === "dark" ? "#191b22" : "#f7f8fc";
      let y = 0;
      for (const b of boxes) {
        const { id, width, height, rise, slot, view, sidebar } = b;
        const el = document.getElementById(id);
        const item = model.slots.find((s) => s.slot === slot);
        const host = document.createElement("div");
        const ref = document.createElement("div");
        for (const panel of [ref, host]) {
          Object.assign(panel.style, {
            position: "absolute",
            left: "0",
            top: `${y}px`,
            width: `${width}px`,
            height: `${height + rise - (rise === 10 ? 1 : 0)}px`,
            overflow: "hidden",
          });
          document.body.append(panel);
        }
        host.className = "actual";
        ref.className = "expected";
        const container = b.view ? el : el.parentElement;
        ref.classList.add("app-zoom-scope");
        ref.append(container);
        if (b.home) container.style.containerName = "none";
        if (slot === "avatar") {
          ref.style.borderRadius = "32%";
          host.style.borderRadius = "32%";
        }
        if (b.scene) {
          const scene = document.getElementById(b.scene.id);
          const surface = document.createElement("span");
          surface.className = "seasonal-surface-art";
          surface.append(...el.childNodes);
          const anchor = document.createElement("span");
          anchor.className = "seasonal-scene-anchor";
          anchor.append(scene);
          el.append(surface, anchor);
          el.style.height = "34px";
          const ledge = document.createElement("div");
          ledge.className = "seasonal-composer-ledge";
          container.append(ledge);
          ledge.append(el);
          if (still) anchor.remove();
          else if (
            getComputedStyle(anchor).display === "none" ||
            getComputedStyle(scene.querySelector(".kit-ledge-wing")).display !==
              "none"
          )
            throw Error("React foreground not suppressed");
        }
        if (slot === "sidebar-rim") {
          ref.style.maskImage = getComputedStyle(el).maskImage;
          el.style.maskImage = "none";
        }
        if (view === "home") {
          el.style.setProperty("--app-sidebar-outer-height", "420px");
          for (const panel of [ref, host])
            panel.style.maskImage =
              "linear-gradient(transparent, #00000029 14px, #00000080 28px, #000000d6 42px, black 56px)";
        }
        container.style.position = "absolute";
        container.style.top = `${b.scene ? 0 : rise}px`;
        if (slot === "toast-card") {
          const { background, line } = cardPaint(item[scheme]);
          host.style.background = background;
          const border = document.createElement("div");
          border.className = "kit-tint-line";
          border.style.background = line;
          host.append(border);
        } else {
          const box = {
            ...b,
            scheme,
            view:
              view === "strip" ? "chat" : view === "home" ? view : undefined,
            viewportWidth: innerWidth,
            viewportHeight: innerHeight,
            insetLeft: view === "home" ? sidebar : 0,
            availableWidth: width - (view === "home" ? sidebar : 0),
            availableHeight: height,
            clear: view === "home",
          };
          if (b.scene) box.rise = 17;
          const layers = item.layers.filter((l) => matches(l, box, slot));
          const canvas = document.createElement("canvas");
          canvas.style.display = "block";
          host.append(canvas);
          // The window and the scene have independent clocks.
          const t = slot === "toast-emblem" ? 420 : 20550;
          const time = b.scene && b.scene.durationMs * (b.play ? 0.7 : 0.4);
          if (b.scene && !still) {
            const stage = document.createElement("canvas");
            Object.assign(stage.style, {
              position: "absolute",
              left: 0,
              top: 0,
            });
            host.append(stage);
            const scene = model.scenes.find((s) => s.id === b.scene.id);
            const bounds = {
              ...box,
              width: 360,
              availableWidth: 360,
              height: 34,
              availableHeight: 34,
              rise: 0,
            };
            const layers = scene.layers.filter((l) =>
              matches(l, bounds, "scene"),
            );
            const sceneDraw = drawing(stage, "scene", bounds, layers, 1);
            if (!sceneDraw.nodes) throw Error("Empty scene");
            painter.paint(sceneDraw, bitmap, model.curves, 1, time);
          }
          if (b.scene)
            Object.assign(canvas.style, {
              position: "absolute",
              left: 0,
              bottom: 0,
            });
          const draw = drawing(canvas, slot, box, layers, 1);
          if (!draw.nodes) throw Error(`Empty ${slot}`);
          painter.paint(draw, bitmap, model.curves, 1, still ? null : t);
          for (const animation of el.getAnimations({ subtree: true })) {
            if (still) animation.cancel();
            else {
              animation.pause();
              animation.currentTime = animation.effect.target.closest(
                ".seasonal-scene",
              )
                ? time
                : t;
            }
          }
        }
        y += height + rise + 5;
      }
      window.show = (actual) => {
        for (const el of document.querySelectorAll(".actual"))
          el.style.display = actual ? "block" : "none";
        for (const el of document.querySelectorAll(".expected"))
          el.style.visibility = actual ? "hidden" : "visible";
      };
      window.show(false);
    },
    { boxes, scheme, pack, images, still },
  );
  const reference = await page.screenshot();
  await page.evaluate(() => window.show(true));
  const actual = await page.screenshot();
  return page.evaluate(
    async ({ a, b, boxes }) => {
      const png = async (s) =>
        createImageBitmap(
          new Blob([Uint8Array.fromBase64(s)], { type: "image/png" }),
        );
      const frames = await Promise.all([png(a), png(b)]);
      const sheet = document.createElement("canvas");
      sheet.width = 1500;
      sheet.height = 1900;
      const ctx = sheet.getContext("2d", { willReadFrequently: true });
      const stats = [];
      let top = 0,
        y = 0;
      for (const { slot, width, height, rise, scene } of boxes) {
        const h = height + rise - (rise === 10 ? 1 : 0);
        const w = Math.min(750, width),
          dest = Math.round((w * h) / width);
        frames.forEach((f, i) => {
          ctx.drawImage(f, 0, top, width, h, i * 750, y, w, dest);
        });
        const [u, v] = [0, 750].map(
          (x) => ctx.getImageData(x, y, w, dest).data,
        );
        let error = 0,
          ink = 0;
        for (let j = 0; j < u.length; j += 4)
          for (let k = 0; k < 3; k++) {
            error += Math.abs(u[j + k] - v[j + k]);
            ink += Math.abs(u[j + k] - u[k]);
          }
        stats.push([
          scene?.id ?? slot,
          Math.round((error / Math.max(ink, 1)) * 100),
        ]);
        top += height + rise + 5;
        y += dest + 4;
      }
      if (y > sheet.height) throw Error("Sheet overflow");
      return { stats, sheet: sheet.toDataURL().split(",")[1] };
    },
    {
      a: reference.toString("base64"),
      b: actual.toString("base64"),
      boxes,
    },
  );
}

const [root, host, out, ...only] = process.argv.slice(2);
const code = await player(host);
mkdirSync(out, { recursive: true });
const browser = await launch();
try {
  for (const name of names.filter((n) => !only.length || only.includes(n))) {
    const { content } = readVisual(root, name);
    const pack = JSON.parse(content);
    assert(pack.images.every((i) => i.id.startsWith(`${name}-`)));
    const images = pack.images.map(({ id }) => [
      id,
      readFileSync(
        join(root, "decorations/paper/images", `${id}.png`),
      ).toString("base64"),
    ]);
    const source = await studio(name, host);
    for (const scheme of ["dark", "light"])
      for (const still of [false, true]) {
        const page = await browser.newPage({ offline: true });
        try {
          const result = await compare(
            page,
            source,
            code,
            scheme,
            pack,
            images,
            still,
          );
          const label = `${name}-${scheme}${still ? "-still" : ""}`;
          writeFileSync(
            join(out, `${label}.png`),
            Buffer.from(result.sheet, "base64"),
          );
          console.log(
            label,
            result.stats.map(([s, n]) => `${s}=${n}`).join(" "),
          );
        } finally {
          await page.close();
        }
      }
  }
} finally {
  await browser.close();
}
