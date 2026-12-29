import type { Card, Color, Slot } from "../contract";

type Stops = [number, number][];
const tint: Stops = [
  [0, 1],
  [14, 0.62],
  [32, 0.26],
  [50, 0.07],
  [68, 0],
];
const line: Stops = [
  [0, 1],
  [16, 0.7],
  [40, 0.26],
  [72, 0],
];
function oklch([l, c, h, a]: Color, strength: number) {
  return `oklch(${l} ${c} ${h} / ${strength * a})`;
}

function gradient(deg: number, color: Color, stops: Stops) {
  const values = stops.map(([p, factor]) => `${oklch(color, factor)} ${p}%`);
  return `linear-gradient(${deg}deg, ${values.join(", ")})`;
}

export function cardPaint(card: Card) {
  return {
    background: gradient(100, card.tint, tint),
    line: gradient(96, card.line, line),
  };
}

export function tintFactor(percent: number) {
  for (let i = 1; i < tint.length; i++) {
    const [end, b] = tint[i];
    const [start, a] = tint[i - 1];
    if (percent <= end)
      return a + (b - a) * Math.max(0, (percent - start) / (end - start));
  }
  return 0;
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map((c) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function over(top: number[], below: number[], alpha = top[3]) {
  return below.map((c, i) => c + (top[i] - c) * alpha);
}

// Channel-wise extrema enclose every possible glass backdrop and every
// gradient position under the foreground, including intermediate luminances.
export function readable(
  foreground: number[],
  glass: number[],
  color: number[],
  low: number,
  high: number,
  background: number[],
  minimum: number,
) {
  const bounds = [0, 1].flatMap((value) =>
    [low, high].map((factor) =>
      over(
        background,
        over(color, over(glass, [value, value, value]), color[3] * factor),
      ),
    ),
  );
  const dark = [0, 1, 2].map((i) => Math.min(...bounds.map((rgb) => rgb[i])));
  const light = [0, 1, 2].map((i) => Math.max(...bounds.map((rgb) => rgb[i])));
  return (
    (luminance(over(foreground, dark)) + 0.05) / (luminance(light) + 0.05) >=
      minimum ||
    (luminance(dark) + 0.05) / (luminance(over(foreground, light)) + 0.05) >=
      minimum
  );
}

function safe(card: Card, element: HTMLElement, toast: HTMLElement) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  function color(value: string) {
    if (!ctx || !CSS.supports("color", value))
      throw new Error("Unresolved toast color");
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data, (v) => v / 255);
  }
  const host = getComputedStyle(toast);
  if (host.backgroundImage !== "none") return false;
  const glass = color(host.backgroundColor);
  const ink = color(oklch(card.tint, 1));
  ink[3] = card.tint[3];
  const rect = element.getBoundingClientRect();
  const dx = Math.sin((100 * Math.PI) / 180);
  const dy = -Math.cos((100 * Math.PI) / 180);
  const span = rect.width * dx + rect.height * dy;
  const factor = (x: number, y: number) =>
    tintFactor((100 * ((x - rect.left) * dx + (y - rect.top) * dy)) / span);
  const parts = toast.querySelectorAll<HTMLElement>(
    "[data-title],[data-description],[data-icon],button",
  );
  if (!span || !parts.length) return false;
  for (const part of parts) {
    const bounds = part.getBoundingClientRect();
    if (!bounds.width || !bounds.height) continue;
    const style = getComputedStyle(part);
    if (style.backgroundImage !== "none") return false;
    const foreground = color(style.color);
    foreground[3] *= Number(style.opacity);
    const large =
      Number.parseFloat(style.fontSize) >=
      (Number(style.fontWeight) >= 700 ? 18.667 : 24);
    const icon = part.hasAttribute("data-icon");
    const high = factor(bounds.left, bounds.top);
    const low = factor(bounds.right, bounds.bottom);
    if (
      !readable(
        foreground,
        glass,
        ink,
        low,
        high,
        color(style.backgroundColor),
        large || icon ? 3 : 4.5,
      )
    )
      return false;
    if (
      part.matches(":focus-visible") &&
      !readable(
        color(style.getPropertyValue("--ring").trim()),
        glass,
        ink,
        factor(bounds.right + 2, bounds.bottom + 2),
        factor(bounds.left - 2, bounds.top - 2),
        [0, 0, 0, 0],
        3,
      )
    )
      return false;
  }
  return true;
}

export function watchCard(
  element: HTMLElement,
  palettes: Extract<Slot, { slot: "toast-card" }>,
) {
  const toast = element.closest<HTMLElement>(
    '[data-sonner-toast][data-styled="true"]',
  );
  if (!toast) return;
  let reported = false;
  const update = () => {
    // The host bounds its glass backdrop only while this card is present.
    element.dataset.decorationSlot = "toast-card";
    element.hidden = false;
    const palette = document.documentElement.classList.contains("dark")
      ? palettes.dark
      : palettes.light;
    try {
      if (safe(palette, element, toast)) {
        const paint = cardPaint(palette);
        element.style.backgroundImage = paint.background;
        element.style.setProperty("--decoration-line", paint.line);
        return;
      }
    } catch {
      // An unavailable color conversion cannot establish contrast.
    }
    element.style.removeProperty("background-image");
    element.style.removeProperty("--decoration-line");
    delete element.dataset.decorationSlot;
    element.hidden = true;
    if (!reported)
      console.warn(
        "Toast decoration omitted because contrast could not be guaranteed.",
      );
    reported = true;
  };
  const observer = new ResizeObserver(update);
  observer.observe(toast);
  for (const part of toast.querySelectorAll(
    "[data-title],[data-description],[data-icon],button",
  ))
    observer.observe(part);
  const styles = new MutationObserver((entries) => {
    if (entries.some((entry) => entry.target !== element)) update();
  });
  styles.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style"],
  });
  styles.observe(toast, { attributes: true, childList: true, subtree: true });
  const events = [
    "focusin",
    "focusout",
    "pointerover",
    "pointerout",
    "transitionend",
  ];
  for (const event of events) toast.addEventListener(event, update);
  update();
  return () => {
    observer.disconnect();
    styles.disconnect();
    for (const event of events) toast.removeEventListener(event, update);
  };
}
