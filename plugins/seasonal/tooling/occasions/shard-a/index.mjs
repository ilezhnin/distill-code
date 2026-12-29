// node tooling/occasions/shard-a/index.mjs <new output root> [--verify] [--legacy]
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import {
  EASE,
  easeCss,
  valueAt,
} from "../../../authoring/scripts/seasonal-scenes/keys.mjs";
import { readVisual } from "../../../build/pack.mjs";
import { condition } from "../../responsive-validation.mjs";
import { validate } from "../../validate.mjs";
import { assemble } from "../../winter/index.mjs";
import { analyze, raster } from "./atlas.mjs";
import { atmosphere } from "./layout.mjs";
import { occasions, studio } from "./studio.mjs";

const eases = new Map(Object.keys(EASE).map((name) => [easeCss(name), name]));
function freeze(node, curves, time) {
  if (node.tracks) {
    node.base ??= {};
    for (const track of node.tracks) {
      if (track.loop) continue;
      const keys = track.keys.map(([offset, , ...values], i) => {
        const curve = i ? curves[track.keys[i - 1][1]] : "linear";
        const css = Array.isArray(curve)
          ? `cubic-bezier(${curve.join(", ")})`
          : curve;
        const ease = curve === "hold" ? "cut" : eases.get(css);
        assert(ease, css);
        return [offset, values, ease];
      });
      const values = valueAt(keys, time / track.durationMs);
      track.fields.forEach((field, i) => {
        node.base[field] = values[i];
      });
    }
  }
  for (const child of node.children ?? []) freeze(child, curves, time);
}

function layer(box, scheme, root) {
  const { slot, width, height, side, when } = box;
  const scale = slot === "avatar" || slot === "toast-emblem";
  const result = {
    when: { ...when, scheme },
    width,
    height,
    root,
    fit: scale ? "contain" : "fixed",
    anchor: scale ? [0.5, 0.5] : [side === "right" ? 1 : 0, 1],
  };
  if (slot === "sidebar-rim" && side === "left")
    result.edgeFade = { rightPx: 32, belowWidth: 380, mode: "shrink" };
  return result;
}

export async function capture(draw, id) {
  assert(occasions.includes(id));
  const fragments = [];
  for (const mode of ["art", "scenes"]) {
    const palettes = [];
    for (const scheme of ["dark", "light"]) {
      const source = await draw(id, scheme, mode);
      const { page, scenes, boxes } = source;
      try {
        const data = await analyze(source, mode);
        const prefix = `${id}-${scheme[0]}${mode[0]}`;
        const assets = await raster(page, data, prefix);
        const fragment = { ...assets, curves: data.curves };
        if (mode === "art") {
          fragment.slots = atmosphere(data, id, scheme);
          const slots = new Map();
          for (const box of boxes) {
            if (box.slot === "toast-card") continue;
            if (!slots.has(box.slot)) slots.set(box.slot, []);
            slots.get(box.slot).push(layer(box, scheme, data.drawings[box.id]));
          }
          assert.deepEqual(
            [...slots.keys(), "toast-card"].sort(),
            source.slots.sort(),
          );
          for (const [slot, layers] of slots)
            fragment.slots.push({ slot, layers });
          fragment.slots.push({ slot: "toast-card", [scheme]: data.card });
        } else {
          fragment.scenes = scenes.map((scene) => {
            // The live trim runs on the window clock. Only show the fallback
            // wing on the scene clock when the user has disabled that trim.
            const { children } = data.drawings[scene.id];
            assert.equal(children.length, 2);
            const [root, wing] = children;
            assert.equal(root.response, "saturate");
            assert.equal(wing.y, 25);
            freeze(root, data.curves, scene.durationMs * 0.52);
            const drawing = {
              when: { scheme },
              width: 360,
              height: 34,
              anchor: [0, 1],
              fit: "fixed",
              root,
            };
            // The sea dissolves at the far end of the original 360 px stage.
            // Keep the smaller stage crops intact before this point.
            const layers =
              scene.id === "hatchling-meets-tide"
                ? [
                    { ...drawing, when: { scheme, maxWidth: 322 } },
                    {
                      ...drawing,
                      when: { scheme, minWidth: 322 },
                      edgeFade: { rightPx: 64, belowWidth: 361, mode: "fixed" },
                    },
                  ]
                : [drawing];
            layers.push({
              ...drawing,
              when: { scheme, composer: false },
              root: wing,
            });
            return { ...scene, layers };
          });
        }
        palettes.push(fragment);
      } finally {
        await page.close();
      }
    }
    const [dark, light] = palettes;
    assert.deepEqual(dark.curves, light.curves);
    const key = mode === "art" ? "slots" : "scenes";
    for (const [i, item] of dark[key].entries()) {
      const other = light[key][i];
      assert.equal(item.slot ?? item.id, other.slot ?? other.id);
      if (item.layers) item.layers.push(...other.layers);
      else item.light = other.light;
    }
    fragments.push({
      ...dark,
      images: [...dark.images, ...light.images],
      resources: new Map([...dark.resources, ...light.resources]),
    });
  }
  return assemble(id, fragments, new Map());
}

// For the original pack validator, before composer presence and panel
// width were added. Never start the live wing again on the scene clock.
function originalContract(pack) {
  const composer = pack.slots.find((s) => s.slot === "composer");
  for (const scene of pack.scenes)
    scene.layers = scene.layers.filter((l) => l.when.composer === undefined);
  if (pack.id === "easter") {
    for (const layer of composer.layers.filter((l) => !l.anchor[0])) {
      const lamp = layer.root.children.find(
        (n) => n.when?.maxPanelWidth === 1210,
      );
      assert(lamp);
      delete lamp.when;
    }
  }
  // This host stacks scenes on top. Keep only the static shore in front.
  if (pack.id === "earth-day") {
    for (const scene of pack.scenes) {
      for (const layer of composer.layers) {
        const children = layer.root.children.filter((n) => n.kind === "image");
        assert(children.length);
        scene.layers.push({
          ...layer,
          when: {
            ...layer.when,
            ...(layer.anchor[0] === 1 && { maxWidth: 360 }),
          },
          root: { ...layer.root, children },
        });
      }
    }
  }
}
// The shard can be assembled in parallel with the validator update.
// Select the schema explicitly and fail if only half of it is installed.
function originalSchema() {
  const panel = condition.safeParse({ maxPanelWidth: 1210 }).success;
  const composer = condition.safeParse({ composer: false }).success;
  assert.equal(panel, composer, "Incomplete composer conditions");
  if (!panel)
    console.warn(
      "Original pack schema: no panel width or fallback wing conditions",
    );
  return !panel;
}
export async function compile(draw, id, legacy = originalSchema()) {
  const visual = await capture(draw, id);
  const { pack, images } = visual;
  if (legacy) originalContract(pack);
  assert.equal(pack.slots.length, 11);
  assert.equal(pack.scenes.length, 2);
  const stats = validate(pack, images);
  return { ...visual, stats };
}

export async function exportAll(
  root,
  verify = false,
  legacy = originalSchema(),
) {
  const directory = join(root, "decorations/paper");
  if (!verify) {
    mkdirSync(root, { recursive: true });
    mkdirSync(join(root, "decorations"));
    for (const dir of ["images", "packs"])
      mkdirSync(join(directory, dir), { recursive: true });
  }
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM,
  });
  try {
    const draw = await studio(browser);
    for (const id of occasions) {
      const { pack, images } = await compile(draw, id, legacy);
      const emit = (file, buffer) => {
        const path = join(directory, file);
        if (verify)
          assert(buffer.equals(readFileSync(path)), `Export changed ${path}`);
        else writeFileSync(path, buffer, { flag: "wx" });
      };
      for (const [name, bytes] of images) {
        assert(name.startsWith(`${id}-`) && /^[a-z0-9-]{1,32}$/.test(name));
        emit(`images/${name}.png`, bytes);
      }
      emit(`packs/${id}.json`, Buffer.from(JSON.stringify(pack)));
      const { stats } = readVisual(root, id);
      console.log(id, verify ? "repeat" : "export", JSON.stringify(stats));
    }
  } finally {
    await browser.close();
  }
}
if (import.meta.main) {
  try {
    await exportAll(
      process.argv[2],
      process.argv.includes("--verify"),
      process.argv.includes("--legacy") || originalSchema(),
    );
  } catch (e) {
    console.error(e);
    console.log(`Failed: ${e.message.slice(0, 500)}`);
    process.exitCode = 1;
  }
}
