import assert from "node:assert/strict";
import { marginPlacement } from "./geometry.mjs";

// Compile at the same measured bounds as fieldAt. Prepend to the full
// background, then paint the field, then the pieces without a lamp center.
// Recompile when the panel, Home sidebar or queue state changes.
export function lightingAt(pieces, view, scheme, box) {
  assert(["chat", "home", "page", "strip"].includes(view));
  assert(["dark", "light"].includes(scheme));
  if (view === "page" || view === "strip") return [];
  const { width, height } = box;
  assert(
    Number.isFinite(width) &&
      width > 0 &&
      Number.isFinite(height) &&
      height > 0,
  );
  const home = view === "home";
  const slot = home ? "shell-left" : "chat-left";
  const lamps = pieces.filter((p) => p.slot === slot && p.center);
  assert.equal(lamps.length, 1, `Expected one lamp in ${slot}`);
  const [lamp] = lamps;
  const {
    center: [cx, cy],
    edge,
    root,
  } = lamp;
  assert.equal(Boolean(edge), !home, "Unexpected panel edge");
  assert(
    root.response === "offset" &&
      root.children.length === 2 &&
      root.children.every(
        (n) => n.kind === "image" && n.response === "quadratic",
      ),
    "Unexpected winter lamp stack",
  );
  const placement = marginPlacement(lamp, { ...box, view });
  if (!placement) return [];
  const { x, y, scale, stillScale } = placement;
  const children = [];
  if (edge) {
    // Move the gradient to the lamp center. Its 400px radius and 1px
    // stroke stay in panel space, even when the lamp shrinks. Disjoint
    // clips avoid applying the alpha twice at the corner.
    const wash = {
      ...edge,
      x: edge.x + cx * (scale - 1),
      y: edge.y + cy * (scale - 1),
    };
    for (const clip of [
      [0, 0, edge.width, 1],
      [0, 1, 1, edge.height - 1],
    ]) {
      children.push({ kind: "group", x: 0, y: 0, clip, children: [wash] });
    }
  }
  // The outer disc tightens about its own center on tall Home. The
  // breathing heart retains its independent track and intensity response.
  root.children.forEach((sprite, i) => {
    const factor = scale * (i === 0 ? stillScale : 1);
    const bounds = {
      x: cx * scale + (sprite.x - cx) * factor,
      y: cy * scale + (sprite.y - cy) * factor,
      width: sprite.width * factor,
      height: sprite.height * factor,
    };
    children.push({ ...sprite, ...bounds });
    if (!i && lamp.grain) children.push({ ...lamp.grain, ...bounds });
  });
  return [
    {
      when: home ? { scheme, view } : { scheme },
      width: 1,
      height: 1,
      fit: "fixed",
      anchor: [0, 0],
      root: {
        ...root,
        x,
        y,
        children,
        ...(home && {
          clip: [0, 0, Math.min(width - x, 8192), Math.min(height, 8192)],
        }),
      },
    },
  ];
}
