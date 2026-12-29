// node tests/export/motion.mjs <app> [chromium-executable]
import assert from "node:assert/strict";
import { mapTrack } from "../../tooling/motion.mjs";
import { collect } from "../../tooling/paper.mjs";
import { studio } from "../../tooling/winter.mjs";
import { replay } from "./replay.mjs";

const [, , app, executable] = process.argv;
const session = await studio(app, executable);
try {
  const source = await session.original(1);
  const cases = await source.evaluate(() => {
    document.body.className = "";
    document.body.innerHTML = `<style>
      .stage,.pin { width:60px; height:40px }
      .pin { position:absolute; inset:0; transform-origin:11px 17px }
      @keyframes blade {
        from {transform:rotateX(-36deg) rotateY(0deg) rotateX(62deg)}
        to {transform:rotateX(-36deg) rotateY(10080deg) rotateX(62deg)}
      }
      @keyframes arc {
        from {rotate:-11deg}
        40% {rotate:72deg}
        to {rotate:21deg}
      }
    </style>`;
    const svg = (color) =>
      `<svg width="60" height="40"><path d="M5 6H50L28 33Z" fill="${color}"/></svg>`;
    const samples = {};
    function stage(name, animation, times) {
      const root = document.createElement("div");
      root.id = name;
      root.className = "stage";
      root.innerHTML = `<div class="pin">${svg("red")}</div>`;
      document.body.append(root);
      const pin = root.firstElementChild;
      if (animation) pin.style.animation = animation;
      samples[name] = times;
      return pin;
    }
    for (const direction of [
      "normal",
      "reverse",
      "alternate",
      "alternate-reverse",
    ]) {
      stage(
        direction,
        `arc 1000.25ms cubic-bezier(.2,.1,.7,1) -125.125ms infinite ${direction}`,
        [0, 275, 600, 875, 875.125, 875.25, 1500, 1875.375, 2400, 3250],
      );
    }
    stage("finite", "arc 500ms linear reverse both", [0, 200, 500, 600]);
    stage(
      "clock",
      "",
      Array.from({ length: 61 }, (_, i) => [
        i * 1000,
        i * 1000 + 0.1,
        (i + 1) * 1000 - 0.1,
      ]).flat(),
    ).classList.add("christmas-seconds");
    stage(
      "reverseClock",
      "christmas-seconds 60s steps(60) infinite alternate-reverse",
      [0, 999.9, 1000, 1000.1, 29000, 59000, 60000, 61000, 120000],
    );
    const flutter = stage(
      "flutter",
      "kit-flutter 10000ms ease-in-out infinite reverse",
      [0, 110, 520, 1260, 2570, 4980, 6781, 7510, 9020, 9410, 10000],
    );
    flutter.classList.add("kit-path");
    flutter.dataset.faces = "";
    flutter.style.cssText +=
      ";width:60px;height:40px;transform-origin:11px 17px;translate:none";
    flutter.innerHTML = ["red", "blue"]
      .map(
        (color) =>
          `<span class="kit-face" style="width:60px;height:40px;opacity:1;rotate:none;scale:none">${svg(color)}</span>`,
      )
      .join("");
    const outer = stage(
      "nested",
      "blade 40s linear infinite",
      [0, 119, 521, 20344, 39999],
    );
    outer.innerHTML = `<div class="pin" style="transform-origin:32px 10px;animation:kit-rock 20s ease-in-out infinite reverse">${svg("red")}</div>`;
    stage(
      "fall",
      "kit-fall 2539190ms linear -30550ms infinite",
      [0, 85000, 89000, 500000, 2508640, 2612000],
    );
    stage(
      "smoke",
      "kit-bend 576s linear infinite",
      [0, 3650, 10070, 28000, 111111, 287500, 575999, 576000],
    );
    const long = stage("long", "", [0, 150, 50000, 1250000, 2539000, 2730000]);
    long.animate(
      Array.from({ length: 414 }, (_, i) => ({ rotate: `${(i % 11) * 6}deg` })),
      { duration: 2539190.625, delay: -0.375, iterations: Infinity },
    );
    const times = [0, 65, 179, 250, 355, 500, 611, 750, 895, 999, 1000];
    const timing = { duration: 1000, fill: "both" };
    const sparse = stage("sparse", "", times);
    sparse.style.cssText = "opacity:.35; scale:1.2 .7; translate:8px -4px";
    sparse.animate(
      [
        { offset: 0, translate: "0px", easing: "ease" },
        { offset: 0.25, opacity: 0.9 },
        { offset: 0.5, scale: "2 1.3", easing: "ease" },
        { offset: 0.75, opacity: 0.15 },
        { offset: 1, translate: "50% 20%" },
      ],
      timing,
    );
    const underlying = stage("underlying", "", times);
    underlying.style.transform = "rotate(17deg)";
    underlying.animate([{ offset: 0.5, transform: "rotate(-42deg)" }], timing);
    for (const [name, from, to] of [
      [
        "skew",
        "translate(2px) skewX(-12deg)",
        "translate(-9px, 14px) skewX(21deg)",
      ],
      ["burn", "skewX(-9deg) scaleY(.82)", "skewX(2deg) scaleY(1.19)"],
      ["glide", "none", "translate(25%, -30%) rotate(76deg)"],
      [
        "wing",
        "rotate(118deg) scaleX(.2) rotate(-118deg)",
        "rotate(125deg) scaleX(1) rotate(-118deg)",
      ],
      ["vane", "scaleX(-1)", "scaleX(.4)"],
    ]) {
      stage(name, "", times).animate(
        [{ transform: from, easing: "ease" }, { transform: to }],
        timing,
      );
    }
    const wind = stage("wind", "", times);
    wind.animate({ translate: ["0px", "12px 5px"] }, timing);
    wind.animate(
      { transform: ["translate(-5px)", "translate(5px, 4px)"] },
      { duration: 775, iterations: Infinity },
    );
    stage("thread", "", times).animate({ scale: ["1 .1", "1 20"] }, timing);
    for (const a of document.getAnimations()) {
      a.pause();
      a.currentTime = 0;
    }
    return samples;
  });

  // Ask the browser for the authored pose before packing. Flatten each
  // transform list only after Chromium has interpolated all its functions.
  const expected = await source.evaluate((cases) => {
    const rows = [];
    for (const [name, times] of Object.entries(cases)) {
      const stage = document.getElementById(name);
      const animations = stage.getAnimations({ subtree: true });
      if (!animations.length) throw Error(`No animation for ${name}`);
      for (const ms of times) {
        for (const animation of animations) animation.currentTime = ms;
        const matrix = new DOMMatrix();
        let back = false;
        let alpha = 1;
        for (const pin of stage.querySelectorAll(".pin")) {
          const style = getComputedStyle(pin);
          alpha *= Number(style.opacity);
          const [x, y] = style.transformOrigin.split(" ").map(parseFloat);
          if (style.translate !== "none") {
            const [dx, dy] = pin
              .computedStyleMap()
              .get("translate")
              .toString()
              .split(" ")
              .map((v, i) =>
                v.endsWith("%")
                  ? parseFloat(v) * (i ? 0.4 : 0.6)
                  : parseFloat(v),
              );
            matrix.translateSelf(dx, dy ?? 0);
          }
          matrix.translateSelf(x, y);
          if (style.rotate !== "none")
            matrix.rotateSelf(parseFloat(style.rotate));
          if (style.scale !== "none") {
            const [sx, sy = sx] = style.scale.split(" ").map(Number);
            matrix.scaleSelf(sx, sy);
          }
          if (style.transform !== "none") {
            const m = new DOMMatrix(style.transform);
            back = m.m33 < 0;
            matrix.multiplySelf(new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f]));
          }
          matrix.translateSelf(-x, -y);
        }
        const { a, b, c, d, e, f } = matrix;
        rows.push({ name, ms, matrix: [a, b, c, d, e, f, alpha], back });
      }
    }
    return rows;
  }, cases);
  const { size, ...json } = await source.evaluate(collect, Object.keys(cases));
  json.density = 1;
  const track = (name) => json.drawings[name].root.tracks[0];
  assert.equal(track("long").keys.length, 414);
  assert.equal(track("long").duration, 2539190.625);
  assert.equal(track("long").delay, -0.375);
  assert.equal(track("alternate-reverse").direction, "alternate-reverse");
  assert.deepEqual(track("nested").fields, ["rotateX", "rotateY", "rotateX"]);
  const smoke = track("smoke").keys;
  assert.equal(smoke.length, 3);
  assert.equal(
    json.curves[smoke[0][1]].length + json.curves[smoke[1][1]].length - 1,
    184,
  );
  const sparse = json.drawings.sparse.root.tracks.map((t) =>
    mapTrack(t, "sparse"),
  );
  const alpha = sparse.find((t) => t.fields.includes("opacity"));
  assert.deepEqual(
    alpha.keys.map(([x, , v]) => [x, v]),
    [
      [0, 0.35],
      [0.25, 0.9],
      [0.75, 0.15],
      [1, 0.35],
    ],
  );
  const glide = sparse.find((t) => t.fields.includes("tx"));
  assert.equal(glide.keys.length, 2);
  assert.deepEqual(json.curves[glide.keys[0][1]], [0.25, 0.1, 0.25, 1]);
  assert.equal(
    json.drawings.thread.root.rest.sy *
      json.drawings.thread.root.children[0].rest.sy,
    1,
  );
  const wing = json.drawings.wing.root;
  assert.equal((wing.rest?.turn ?? 0) + (wing.children[0].rest?.turn ?? 0), 0);
  assert.deepEqual(json.curves[track("clock").keys[0][1]], { steps: 60 });
  await source.setViewportSize(size);
  const png =
    "data:image/png;base64," +
    (await source.screenshot({ omitBackground: true })).toString("base64");
  const player = await session.browser.newPage({ offline: true });
  await player.evaluate(replay, {
    json: JSON.parse(JSON.stringify(json)),
    png,
  });
  // Observe the final Canvas transform and sprite selection, without calling
  // or sharing any interpolation or timing helper with the player.
  const actual = await player.evaluate(
    ({ samples, backU }) => {
      const proto = CanvasRenderingContext2D.prototype;
      const draw = proto.drawImage;
      const rows = [];
      proto.drawImage = function (image, u, ...args) {
        const { a, b, c, d, e, f } = this.getTransform();
        rows.push({
          matrix: [a, b, c, d, e, f, this.globalAlpha],
          back: u === backU,
        });
        return draw.call(this, image, u, ...args);
      };
      for (const [name, times] of Object.entries(samples))
        for (const ms of times) window.frame(name, ms, 1);
      return rows;
    },
    {
      samples: cases,
      backU:
        json.drawings.flutter.root.children[1].children?.[0]?.u ??
        json.drawings.flutter.root.children[1].u,
    },
  );
  assert.equal(actual.length, expected.length);
  const worst = {};
  for (const [i, row] of expected.entries()) {
    const delta = Math.max(
      ...row.matrix.map((n, j) => Math.abs(n - actual[i].matrix[j])),
    );
    const detail = JSON.stringify({ expected: row, actual: actual[i], delta });
    assert(delta < 0.002, detail);
    if (row.name === "flutter") assert.equal(actual[i].back, row.back, detail);
    worst[row.name] = Math.max(worst[row.name] ?? 0, delta);
  }
  assert(expected.some((r) => r.name === "flutter" && r.back));
  console.log(
    `${actual.length} timed poses matched Chromium. Maximum matrix component errors`,
    worst,
  );
} finally {
  await session.browser.close();
}
