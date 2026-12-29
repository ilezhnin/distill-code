import assert from "node:assert/strict";

// Container queries in kit.css, particles.css and the winter theme. Column
// data-wide does not participate in the margin density queries.
const heights = [40, 480, 820, 1160];
const widths = [960, 1220, 1460, 1700, 1940];

export function condition(wind, path, view) {
  const minHeight = heights[path.tall - 1];
  assert(minHeight, "Unknown height tier");
  const margin = path.zone !== "column";
  if (view === "strip" || view === "page") {
    if (margin || wind.quiet) return null;
  }
  if (margin) {
    const minWidth = widths[path.wide - 1];
    assert(minWidth && !wind.quiet, "Unknown margin tier");
    return { minHeight, minWidth };
  }
  return wind.quiet ? { minHeight, maxWidth: 1100 } : { minHeight };
}

// Resolve in the original kit container, before host margin gaps and clips.
// Winter's four snow fields and QuietSnow all use lean 0.18 (snow.tsx).
export function layout(wind, view, { width, height, sidebarWidth }) {
  const home = view === "home";
  const side = wind.paths[0].zone !== "column";
  const full = view === "strip" || view === "page";
  const column = full ? width : Math.min(width, home ? 664 : 860);
  const center = (width + (home ? sidebarWidth : 0)) / 2;
  const before = Math.max(0, center - column / 2);
  const after = Math.max(0, width - center - column / 2);
  const room =
    full || width < 960 || wind.quiet ? width * 0.4 : Math.min(before, after);
  const push = Math.min(wind.gust * wind.depth, room * (side ? 0.08 : 0.16));
  const swing = Math.min(wind.sway * wind.depth, room * (side ? 0.04 : 0.07));
  const narrow = width < 1580;
  const lane = Math.min(
    0.18 * 1.2 * height,
    room * (side ? (narrow ? 0.14 : 0.2) : 0.36),
  );

  // [ux, tx, delta ux, delta tx] in the same basis as the fall track.
  // Center the absolute offset to keep the right margin in range.
  function travel(left, way) {
    return [0.5, left - width / 2, way / width, 0];
  }

  function path({ zone, x, size, turn }) {
    assert.equal(zone !== "column", side, "Mixed wind zones");
    const reach = swing * (turn ? 2.5 : 1);
    const near = reach + size * 0.2 + 14;
    switch (zone) {
      case "left": {
        const last = before - near - push - size;
        const from = home ? Math.min(sidebarWidth, last) : reach;
        return travel(
          from + x * (last - lane * 0.25 - from),
          lane * (1 - 0.75 * x),
        );
      }
      case "right": {
        const blown = narrow ? push + reach : 0;
        const span = Math.max(0, after - near - lane - blown - size - 14);
        return travel(
          width - after + near + x * span,
          lane * (0.25 + 0.75 * x),
        );
      }
      case "column": {
        const span = column + 2 * Math.min(room * 0.15, 90);
        return travel(center + (x - 0.5) * span - lane / 2, lane);
      }
      default:
        throw Error(`Unknown path zone ${zone}`);
    }
  }

  return { strip: view === "strip", push, swing, path };
}
