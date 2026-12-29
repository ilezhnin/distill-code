import assert from "node:assert/strict";

// kit/margin.css queries the full kit surface, before the host takes a gap
// out of either side. Only on shell-background are these C1 box bounds.
export const tallHome = { minHeight: 980, maxWidth: 1600 };

// Accept a piece from arrange(). The right-hand drawings are shared with
// chat, so the target view comes from the surface, not the piece's slot.
export function marginPlacement(
  piece,
  { view, width, height, sidebarWidth, queue },
) {
  const home = view === "home";
  assert(home || view === "chat", "Expected a Home or chat surface");
  assert(/^(shell|chat)-(left|right)$/.test(piece.slot), "Not a margin");
  if (home) {
    assert(Number.isFinite(sidebarWidth) && sidebarWidth >= 0);
    assert.equal(typeof queue, "boolean", "Missing Home queue state");
  }
  const left = piece.slot.endsWith("-left");
  const start = home ? sidebarWidth : 0;
  const column = Math.min(width, home ? 664 : 860);
  const center = (width + start) / 2;
  const expand =
    home && !queue && height >= tallHome.minHeight && width < tallHome.maxWidth;
  const over = expand
    ? Math.max(0, Math.min((1600 - width) * 0.45, (column - 420) / 2))
    : 0;
  const free = left
    ? Math.max(0, center - column / 2) - start + over
    : Math.max(0, width - center - column / 2) + over;
  const strip = free - Math.min(40, Math.max(24, free * 0.065));
  const high = expand ? height / 2 - 190 : height;
  const scale = Math.min(1, strip / piece.width, high / piece.height);
  // Both kit-spare dimensions must be strictly positive.
  if (scale <= piece.least) return null;
  const w = piece.width * scale;
  const h = piece.height * scale;
  return {
    x: left ? start : width - w,
    y: left ? 0 : height - h,
    width: w,
    height: h,
    scale,
    // Only .kit-lamp-still shrinks about its center. Keep the heart intact.
    stillScale: left && expand ? 0.78 : 1,
  };
}

// theme.css uses a media query, independent of the C2 sidebar allocation.
// Do not put this limit in shell-corner.when.maxWidth.
export const moonMaxWidth = 1540;
export function cornerPlacement(stage, { windowWidth, width, height }) {
  assert(Number.isFinite(windowWidth) && windowWidth > 0, "Missing viewport");
  if (width <= 0 || height <= 150 + 12) return null;
  return {
    x: 0,
    y: height - 150,
    fade: width < 370 ? 22 : 0,
    moon: stage === "afterglow" && windowWidth < moonMaxWidth,
  };
}
