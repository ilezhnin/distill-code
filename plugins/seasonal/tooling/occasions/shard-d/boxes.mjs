// The chat container has two 12 px insets around its slot.
export function boxes(id) {
  const result = [];
  function add(slot, width, height, side, when = {}) {
    result.push({ id: `box${result.length}`, slot, width, height, side, when });
  }
  if (id === "summer-solstice") add("sidebar-rim", 430, 9, "sky");
  add("sidebar-rim", 430, 9, "left");
  add("sidebar-rim", 430, 9, "right", { minWidth: 380 });
  if (id === "saint-patrick") add("chat-rim", 760, 9, "run");
  for (const slot of ["chat-rim", "chat-hang"]) {
    const h = slot === "chat-rim" ? 9 : 17;
    if (id === "sakura") {
      add(slot, 920, h, "left", { maxWidth: 957 });
      add(slot, 1050, h, "left", { minWidth: 957, maxWidth: 1186 });
      add(slot, 1200, h, "left", { minWidth: 1186 });
    } else add(slot, 1200, h, "left");
  }
  add("chat-rim", 1200, 9, "right", { minWidth: 860 });
  if (id === "saint-patrick")
    add("chat-hang", 960, 17, "right", { minWidth: 860, maxWidth: 1076 });
  for (const side of ["left", "right"]) add("composer", 540, 9, side);
  const large = 72 + 2 ** -46;
  add("avatar", 36, 36, null, { maxWidth: large });
  add("avatar", 160, 160, null, { minWidth: large });
  add("toast-rim", 180, 9, id === "sakura" ? "right" : "left");
  add("toast-emblem", 28, 28);
  add("toast-card", 356, 74);
  return result;
}

export function prepare(boxes) {
  const all = (s) => [...document.querySelectorAll(s)];
  const style = document.createElement("style");
  style.textContent = `
#chat .kit-wind{display:block;--kit-push:1px;--kit-swing:1px}
#chat .kit-path{display:block;width:10px;height:10px}
section .kit-margin .kit-piece{display:block;width:var(--kit-width);height:var(--kit-height);--kit-unit:1px}
section .kit-margin .spring-lift{display:block}
`;
  document.head.append(style);
  for (const el of all(
    "#strip .kit-particles,#strip .kit-margin,#home .kit-particles,#home .kit-corner",
  ))
    el.remove();
  const tint = document.querySelector(".kit-tint");
  function color(key) {
    const v = getComputedStyle(tint).getPropertyValue(key).trim();
    const m =
      /^oklch\(([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(
        v,
      );
    if (!m) throw Error(v);
    return [m[1] / (m[2] ? 100 : 1), +m[3], +m[4], +(m[5] ?? 1)];
  }
  const card = { tint: color("--tint"), line: color("--line") };
  // The host accepts one tint and fades it faster. Take the hue of the
  // authored golden/rose transition but keep the full golden chroma.
  if (
    tint.closest(".solstice-paper") &&
    document.documentElement.dataset.theme === "light"
  ) {
    tint.style.color =
      "oklch(from color-mix(in oklab, var(--solstice-tint-near) 60%, var(--solstice-tint-far)) l c h)";
    const hue = Number(getComputedStyle(tint).color.split(" ")[2]);
    if (!Number.isFinite(hue)) throw Error("Missing solstice hue");
    card.tint[2] = hue;
    card.tint[3] = 1;
  }
  tint.closest("[data-seasonal-slot]").remove();
  for (const { id, side } of boxes) {
    if (!side) continue;
    const root = document.getElementById(id);
    for (const el of root.querySelectorAll(".kit-rim>*,.kit-hang>*")) {
      const group = el.matches(".solstice-gate-sky")
        ? "sky"
        : el.matches(".kit-run")
          ? "run"
          : el.matches(".kit-answer,.sakura-path-light,.patrick-drops")
            ? "right"
            : "left";
      if (side !== group) el.remove();
    }
  }
  // Preserve the translated petals inside SVGs after query containers go away.
  for (const el of all("svg .sakura-fallen"))
    el.style.transform = getComputedStyle(el).transform;
  const targets = [
    ...new Set(document.getAnimations().map((a) => a.effect.target)),
  ];
  targets.forEach((el, i) => {
    el.dataset.index = i;
  });
  return { card, targets: targets.map((el) => el.getAttribute("class")) };
}
