import type {
  Binding,
  Condition,
  DrawingSlot,
  Layer,
  Node,
  Pack,
  Row,
} from "../contract";
import { strength } from "./motion";

export type Placement = DrawingSlot | "scene";
export interface Box {
  width: number;
  height: number;
  rise: number;
  scheme: "light" | "dark";
  view?: Condition["view"];
  viewportWidth?: number;
  viewportHeight?: number;
  panelWidth?: number;
  composer?: boolean;
  insetLeft?: number;
  availableWidth?: number;
  availableHeight?: number;
  clear?: boolean;
}

export function measure(
  canvas: HTMLCanvasElement,
  slot: Placement,
  view?: Condition["view"],
  space?: Element,
): Box | null {
  const style = getComputedStyle(canvas);
  if (
    !canvas.checkVisibility({
      visibilityProperty: true,
      opacityProperty: slot !== "scene",
    }) ||
    (slot === "scene" &&
      !canvas.parentElement?.checkVisibility({ opacityProperty: true }))
  )
    return null;
  const width = finite(Number.parseFloat(style.width));
  const total = finite(Number.parseFloat(style.height));
  if (!(width > 0 && total > 0)) return null;
  const rim = slot === "sidebar-rim" || slot === "chat-rim";
  const height = rim || slot === "composer" ? 9 : total;
  let insetLeft: number | undefined = 0;
  let clear: boolean | undefined = false;
  if (slot === "shell-background" && view === "home") {
    const scope = canvas.closest(".app-zoom-scope");
    clear = scope ? !scope.querySelector(".home-review-queue") : undefined;
    const sidebar = canvas.parentElement?.dataset.sidebar;
    if (sidebar !== "false") {
      const value = style.getPropertyValue("--app-sidebar-outer-width").trim();
      const measured =
        value.length > 2 && value.endsWith("px")
          ? Number(value.slice(0, -2))
          : NaN;
      insetLeft =
        sidebar === "true" && Number.isFinite(measured)
          ? Math.max(0, Math.min(width, measured))
          : undefined;
    }
  }
  return {
    width,
    height,
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    panelWidth:
      slot === "composer" || slot === "composer-hang"
        ? space
          ? Number.parseFloat(getComputedStyle(space).width)
          : 0
        : undefined,
    insetLeft,
    availableWidth: insetLeft === undefined ? undefined : width - insetLeft,
    availableHeight: height,
    clear,
    rise: rim ? 10 : slot === "composer" ? 17 : 0,
    scheme: document.documentElement.classList.contains("dark")
      ? "dark"
      : "light",
    view,
  };
}

function finite(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value))
    throw new Error("Invalid decoration measurement");
  return value;
}

function within(value: number | undefined, min?: number, max?: number) {
  if (min === undefined && max === undefined) return true;
  const size = finite(value);
  return size >= (min ?? 0) && size < (max ?? Infinity);
}

function condition(c: Condition | undefined, box: Box) {
  if (!c) return true;
  const { width, height, scheme, view } = box;
  if (c.clear !== undefined && box.clear === undefined)
    throw new Error("Missing decoration clearance");
  return (
    (!c.scheme || scheme === c.scheme) &&
    (!c.view || c.view === view) &&
    (c.clear === undefined || c.clear === box.clear) &&
    (c.composer === undefined || c.composer === box.composer) &&
    within(box.panelWidth, c.minPanelWidth, c.maxPanelWidth) &&
    within(width, c.minWidth, c.maxWidth) &&
    within(height, c.minHeight, c.maxHeight) &&
    within(box.viewportWidth, c.minViewportWidth, c.maxViewportWidth) &&
    within(box.viewportHeight, c.minViewportHeight, c.maxViewportHeight)
  );
}

export function matches(layer: Layer, box: Box, slot: Placement) {
  return (
    box.width > 0 &&
    box.height > 0 &&
    condition(layer.when, box) &&
    (slot !== "shell-corner" ||
      (box.view === "chat" && box.height > layer.height + 12))
  );
}

type Values = Omit<Binding, "above">;
const fixed: Values = {};

type Snapshots = Map<Row[], Map<string, number[]>>;
// Share equal placements and carry forward only snapshots used in this pass.
// A decode completion can invalidate paint without changing any geometry.
export interface Tables {
  current: Snapshots;
  previous?: Snapshots;
}

function calculate(rows: Row[], box: Box, tables: Tables) {
  const key = JSON.stringify(box);
  let snapshots = tables.current.get(rows);
  if (!snapshots) {
    snapshots = new Map();
    tables.current.set(rows, snapshots);
  }
  const cached = snapshots.get(key);
  if (cached) return cached;
  const prior = tables.previous?.get(rows)?.get(key);
  if (prior) {
    snapshots.set(key, prior);
    return prior;
  }
  const values: number[] = [];
  for (const row of rows) {
    if (!condition(row.when, box)) {
      values.push(0);
      continue;
    }
    let sum = row.bias ?? 0;
    for (const [source, coefficient] of row.terms) {
      const input = typeof source === "number" ? values[source] : box[source];
      sum += finite(input) * coefficient;
    }
    const [lo, hi] = row.range;
    values.push(Math.max(lo, Math.min(hi, finite(sum))));
  }
  snapshots.set(key, values);
  return values;
}

function resolve(node: Node, box: Box, values: number[]): Values | undefined {
  if (!condition(node.when, box)) return;
  const b = node.bind;
  if (!b) return fixed;
  if (b.above && finite(values[b.above[0]]) <= b.above[1]) return;
  const read = (index?: number) =>
    index === undefined ? undefined : finite(values[index]);
  return {
    x: read(b.x),
    y: read(b.y),
    pivotX: read(b.pivotX),
    pivotY: read(b.pivotY),
    sx: read(b.sx),
    sy: read(b.sy),
    txGain: read(b.txGain),
    tyGain: read(b.tyGain),
  };
}

export function fadeWidth(width: number, fade: Layer["edgeFade"]) {
  if (!fade || width >= fade.belowWidth) return 0;
  return fade.mode === "shrink"
    ? Math.min(fade.rightPx, fade.belowWidth - width)
    : fade.rightPx;
}

export function fitLayer(layer: Layer, { width, height }: Box) {
  let a = width / layer.width;
  let b = height / layer.height;
  switch (layer.fit) {
    case "contain":
      a = b = Math.min(a, b);
      break;
    case "cover":
      a = b = Math.max(a, b);
      break;
    case "fixed":
      a = b = 1;
      break;
  }
  const x = layer.anchor[0] * (width - a * layer.width);
  const y = layer.anchor[1] * (height - b * layer.height);
  if (![a, b, x, y, width / a, height / b].every(Number.isFinite))
    throw new Error("Invalid layer geometry");
  return { a, b, x, y };
}

export interface Drawing {
  canvas: HTMLCanvasElement;
  box: Box;
  slot: Placement;
  layers: Layer[];
  until: number;
  images: Set<string>;
  nodes: number;
  visible: Map<Node, Values>;
}

export function drawing(
  canvas: HTMLCanvasElement,
  slot: Placement,
  box: Box,
  layers: Layer[],
  intensity: number,
  tables: Tables = { current: new Map() },
) {
  const images = new Set<string>();
  const visible = new Map<Node, Values>();
  let nodes = 0;
  let until = 0;
  let values: number[];
  function visit(node: Node) {
    if (!strength(node, intensity)) return;
    const bound = resolve(node, box, values);
    if (!bound) return;
    if (node.kind === "image") images.add(node.image);
    else {
      const before = nodes;
      node.children.forEach(visit);
      if (nodes === before) return;
    }
    visible.set(node, bound);
    nodes++;
    for (const track of node.tracks ?? []) {
      until = Math.max(
        until,
        track.loop ? Infinity : track.delayMs + track.durationMs,
      );
    }
  }
  for (const layer of layers) {
    values = layer.layout ? calculate(layer.layout, box, tables) : [];
    visit(layer.root);
  }
  return { canvas, box, slot, layers, until, images, nodes, visible };
}

// Reserve complete mounts, sharing atlas pixels across copies.
export function admit(drawings: Drawing[], pack: Pack) {
  const pixels = new Map(
    pack.images.map((image) => [image.id, image.width * image.height]),
  );
  const images = new Set<string>();
  const accepted: Drawing[] = [];
  let free = 16777216;
  let nodes = 2048;
  let refusal: "primary" | "repeats" | undefined;
  const avatars = drawings
    .filter((d) => d.slot === "avatar")
    .sort((a, b) =>
      a.canvas.compareDocumentPosition(b.canvas) &
      window.Node.DOCUMENT_POSITION_PRECEDING
        ? 1
        : -1,
    );
  for (const d of [
    ...drawings.filter((d) => d.slot !== "avatar"),
    ...avatars,
  ]) {
    const fresh = [...d.images].filter((id) => !images.has(id));
    const cost = fresh.reduce(
      (sum, id) => sum + (pixels.get(id) ?? Infinity),
      0,
    );
    if (cost > free || d.nodes > nodes) {
      if (d.slot !== "avatar") {
        accepted.length = 0;
        images.clear();
        refusal = "primary";
        break;
      }
      refusal = "repeats";
      continue;
    }
    free -= cost;
    nodes -= d.nodes;
    for (const id of fresh) images.add(id);
    accepted.push(d);
  }
  return { accepted, images, refusal };
}
