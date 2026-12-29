import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldAt } from "../../../../tooling/winter/F/fields.mjs";
import { background } from "../../../../tooling/winter/F/responsive.mjs";
import { resolve } from "../resolve.mjs";
import { studio } from "../../../../tooling/winter/F/studio.mjs";
import { capture } from "./capture.mjs";

// Check centers at the pivot of the cutting, independent of atlas padding.
// A rotation around the Y axis does not displace a point on that axis.
function ease(curve, f) {
  if (curve === "linear" || f === 0 || f === 1) return f;
  if (curve === "jump") return 1;
  if (curve === "hold") return 0;
  if (Array.isArray(curve[0])) {
    const j = curve.findIndex(([x]) => x >= f);
    const [x, y] = curve[j - 1],
      [end, value] = curve[j];
    return y + ((value - y) * (f - x)) / (end - x);
  }
  const bez = (t, a, b) => 3 * t * (1 - t) * ((1 - t) * a + t * b) + t ** 3;
  let lo = 0,
    hi = 1;
  for (let n = 0; n < 28; n++) {
    const m = (lo + hi) / 2;
    if (bez(m, curve[0], curve[2]) < f) lo = m;
    else hi = m;
  }
  return bez(hi, curve[1], curve[3]);
}

function frame(layers, curves, { width, height, ms, intensity }) {
  const points = new Map();
  function visit(node, x, y, opacity, key) {
    const pose = { ...node.base };
    for (const t of node.tracks ?? []) {
      if (t.fields.includes("uy")) key = `${t.durationMs}/${t.delayMs}`;
      if (ms === null) continue;
      assert(t.loop);
      let f = ((ms - t.delayMs) / t.durationMs) % 1;
      if (t.direction === "reverse") f = 1 - f;
      const j = t.keys.findIndex(([time]) => time >= f);
      const b = t.keys[j],
        a = b[0] === f ? b : t.keys[j - 1];
      const u = a === b ? 0 : ease(curves[a[1]], (f - a[0]) / (b[0] - a[0]));
      t.fields.forEach((name, k) => {
        pose[name] = a[k + 2] + u * (b[k + 2] - a[k + 2]);
      });
    }
    if (node.appear) {
      assert.equal(node.response, "quadratic");
      const [lo, hi] = node.appear;
      opacity *=
        (1 - 0.9 * (1 - intensity) ** 2) *
        Math.min(1, Math.max(0, (intensity - lo) / (hi - lo)));
    }
    opacity *= pose.opacity ?? 1;
    if (!opacity) return;
    const cos = Math.cos(((pose.turnY ?? 0) * Math.PI) / 180);
    if (
      (node.face === "front" && cos <= 0) ||
      (node.face === "back" && cos >= 0)
    )
      return;
    x += node.x + (pose.tx ?? 0) + width * (pose.ux ?? 0);
    y += node.y + (pose.ty ?? 0) + height * (pose.uy ?? 0);
    if (node.kind === "image") {
      assert(!points.has(key), "Duplicate visible face");
      points.set(key, { x: x + node.pivot[0], y: y + node.pivot[1], opacity });
      return;
    }
    if (pose.angle) {
      const angle = (pose.angle * Math.PI) / 180;
      const lift = node.pivot[0] - node.pivot[1];
      x -= lift * Math.sin(angle);
      y += lift * (Math.cos(angle) - 1);
    }
    for (const child of node.children) visit(child, x, y, opacity, key);
  }
  if (intensity)
    for (const layer of layers) {
      const [ax, ay] = layer.anchor;
      visit(
        layer.root,
        ax * (width - layer.width),
        ay * (height - layer.height),
        1,
      );
    }
  return points;
}

// Read the live kit before the atlas forces unit motion. The CSS itself
// decides which winds and paths survive both container queries.
function reference({ view, width, height, sidebarWidth, ms, intensity }) {
  const section = document.getElementById(view === "page" ? "home" : view);
  if (section.id === "home") section.dataset.seasonalShell = view;
  section.style.width = `${width}px`;
  section.style.height = `${height}px`;
  section.style.setProperty(
    "--app-sidebar-outer-width",
    `${view === "strip" ? width : sidebarWidth}px`,
  );
  section.style.setProperty("--seasonal-intensity", String(intensity));
  const box = section.getBoundingClientRect();
  if (!intensity) return [];
  if (ms !== null)
    for (const a of section.getAnimations({ subtree: true })) {
      a.pause();
      a.currentTime = ms;
    }
  const result = [];
  for (const path of section.querySelectorAll(".kit-path")) {
    if (!path.checkVisibility()) continue;
    const opacity = Number(getComputedStyle(path.firstElementChild).opacity);
    if (!opacity) continue;
    const style = getComputedStyle(path);
    const time = (k) =>
      Math.round(1000 * parseFloat(style.getPropertyValue(`--path-${k}`)));
    const r = path.firstElementChild.getBoundingClientRect();
    result.push({
      key: `${time("time")}/${time("delay")}`,
      x: r.x + r.width / 2 - box.x,
      y: r.y + r.height / 2 - box.y,
      opacity,
    });
  }
  return result;
}

const stages = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
];
test("winter field matches CSS membership, rank opacity and timed paths", async () => {
  const session = await studio();
  try {
    for (const stage of stages)
      for (const scheme of ["dark", "light"]) {
        const atlas = await session.original(stage, scheme);
        const data = await capture(atlas, stage, scheme);
        const { winds, curves } = data;
        const fields = new Map();
        for (const view of ["chat", "home", "page", "strip"]) {
          const slot =
            view === "chat"
              ? "chat-background"
              : view === "strip"
                ? "shell-corner"
                : "shell-background";
          const layers = background(data, view).filter(
            (l) => l.when.minHeight === 40,
          );
          assert.equal(layers.length, 1);
          fields.set(view, JSON.parse(JSON.stringify([{ slot, layers }])));
        }
        await atlas.close();
        const page = await session.original(stage, scheme);
        const rank = winds
          .flatMap((w) => w.paths)
          .find((p) => p.rank > 0.5 && p.zone === "left").rank;
        const partial = (rank + 1 / 120 - 0.5) / 0.7;
        const cases = [
          ...[860, 960, 1100, 1220, 1460, 1580, 1700, 1940].flatMap((w) =>
            [w - 1, w].map((width) => ["chat", width, 1160, 2000, 1]),
          ),
          ...[40, 480, 820, 1160].flatMap((h) =>
            [h - 1, h].map((height) => ["home", 1940, height, 900000, 1]),
          ),
          ["chat", 560, 600, 2000, 1],
          ["chat", 1204, 796, 2000, 1],
          ["chat", 1560, 900, 900000, 0.5],
          ["home", 1100, 840, 6200, 0.1],
          ["home", 1440, 1060, 20000, 1, 330],
          ["home", 1900, 1060, 2000, 0],
          ["page", 1200, 840, 2000, 1],
          ["strip", 369, 183, 6200, 1],
          ["chat", 1940, 1160, 6200, partial],
          ["chat", 820, 540, null, 0.5],
          ["home", 1900, 1060, null, 1],
          ["strip", 212, 860, null, 1],
        ];
        let worst = 0,
          count = 0;
        for (const [
          view,
          width,
          height,
          ms,
          intensity,
          sidebarWidth = 212,
        ] of cases) {
          const box = { view, width, height, ms, intensity, sidebarWidth };
          if (ms === null) await page.emulateMedia({ reducedMotion: "reduce" });
          const ref = await page.evaluate(reference, box);
          const layers = fieldAt(winds, view, scheme, box);
          assert(layers.length <= 1);
          const [{ layers: responsive }] = resolve(fields.get(view), {
            ...box,
            scheme,
          });
          const got = frame(responsive, curves, box);
          const measured = frame(layers, curves, box);
          const label = [
            stage,
            scheme,
            view,
            width,
            height,
            ms,
            intensity,
          ].join("/");
          assert.equal(got.size, ref.length, label);
          assert.equal(measured.size, ref.length, label);
          for (const p of ref) {
            const q = got.get(p.key);
            assert(q, `${label} missing ${p.key}`);
            const m = measured.get(p.key);
            assert(
              m && Math.hypot(q.x - m.x, q.y - m.y) < 0.01,
              `${label} oracle ${p.key}`,
            );
            assert(Math.abs(m.opacity - p.opacity) < 0.00001);
            assert(Math.hypot(m.x - p.x, m.y - p.y) < 0.3);
            assert(
              Math.abs(q.opacity - p.opacity) < 0.00001,
              `${label} rank ${p.key}`,
            );
            const d = Math.hypot(q.x - p.x, q.y - p.y);
            assert(d < 0.3, `${label} ${p.key} error ${d}px`);
            worst = Math.max(worst, d);
            count++;
          }
        }
        console.log(
          stage,
          scheme,
          cases.length,
          "frames",
          count,
          "centers, max",
          worst,
        );
        await page.close();
      }
  } finally {
    await session.browser.close();
  }
});
