// Runs in compare.mjs's browser with the host player and decoded Halloween art.
export function pumpkinGlow(scheme) {
  const { Player, pack, bitmaps } = window;
  const painter = new Player.Painter();
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const peaks = {};
  for (const view of ["home", "chat"]) {
    // 1440 x 900 window, 212px sidebar. Sample the smooth area immediately
    // left of the pumpkin, spanning both ground sprite boundaries.
    const home = view === "home";
    const slot = home ? "shell-background" : "chat-background";
    const width = home ? 1440 : 1204;
    const height = home ? 872 : 804;
    const insetLeft = home ? 212 : 0;
    const box = {
      width,
      height,
      view,
      scheme,
      insetLeft,
      rise: 0,
      clear: home,
      availableWidth: width - insetLeft,
      availableHeight: height,
      viewportWidth: 1440,
      viewportHeight: 900,
    };
    const layers = pack.slots
      .find((s) => s.slot === slot)
      .layers.filter((l) => Player.matches(l, box, slot));
    const drawing = Player.drawing(canvas, slot, box, layers, 1);
    for (const scale of [1, 1.25, 1.5, 2]) {
      canvas.style.zoom = String(scale);
      if (
        !painter.paint(drawing, bitmaps, pack.curves, 1, 20000) ||
        canvas.width !== width * scale
      )
        throw Error("Missing scaled background");
      const ctx = canvas.getContext("2d");
      const x = width - (home ? 320 : 188);
      const y = height - (home ? 92 : 56);
      const w = (home ? 80 : 52) * scale;
      const h = (home ? 44 : 28) * scale;
      const { data } = ctx.getImageData(x * scale, y * scale, w, h);
      let peak = 0,
        ink = 0;
      // A thin line changes the mean premultiplied colour or alpha of
      // a whole 20px run relative to the rows one or two pixels away.
      const run = 20 * scale;
      for (let start = 0; start + run <= w; start += Math.floor(run / 2)) {
        for (let c = 0; c < 4; c++) {
          const rows = new Float64Array(h);
          for (let j = 0; j < h; j++) {
            for (let i = start; i < start + run; i++) {
              const p = 4 * (j * w + i);
              const a = data[p + 3];
              rows[j] += (c === 3 ? a : (data[p + c] * a) / 255) / run;
            }
          }
          ink = Math.max(ink, ...rows);
          for (const d of [1, 2])
            for (let j = d; j < h - d; j++)
              peak = Math.max(
                peak,
                Math.abs(rows[j] - (rows[j - d] + rows[j + d]) / 2),
              );
        }
      }
      if (ink < 20) throw Error("Empty pumpkin glow");
      peaks[`${view}-${scale}`] = peak;
    }
  }
  canvas.remove();
  return peaks;
}
