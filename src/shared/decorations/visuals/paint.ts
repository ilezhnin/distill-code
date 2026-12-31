import type { Curve, Node, Picture } from "../contract";
import { type Box, type Drawing, fadeWidth, fitLayer } from "./layout";
import { projection, radians, sample, strength } from "./motion";

type Context = CanvasRenderingContext2D;

function context(canvas: HTMLCanvasElement, width: number, height: number) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.reset();
  return ctx;
}

// Leave room for overlapping crops and different projected axes while
// bounding the reduced levels to twice the decoded atlas area.
const mipmaps = new WeakMap<
  ImageBitmap,
  { levels: Map<string, ImageBitmap>; pixels: number }
>();

export function releaseMipmaps(bitmap: ImageBitmap) {
  const cache = mipmaps.get(bitmap);
  if (!cache) return;
  for (const level of cache.levels.values()) level.close();
  mipmaps.delete(bitmap);
}

function guard(ctx: Context, { box, slot }: Drawing) {
  const { width, height, rise } = box;
  ctx.beginPath();
  if (slot === "shell-corner") ctx.rect(0, 12, width, height - 12);
  else if (slot === "chat-rim") {
    // The last 390px (including the 12px inset) only take the edge strip.
    ctx.rect(0, -rise, Math.max(0, width - 378), rise + 6);
    ctx.rect(0, 6, width, 2);
  } else {
    ctx.rect(0, -rise, width, height + rise);
    if (slot === "avatar") {
      ctx.moveTo(width * 0.75, height / 2);
      ctx.ellipse(
        width / 2,
        height / 2,
        width / 4,
        height / 4,
        0,
        0,
        2 * Math.PI,
      );
    }
  }
  ctx.clip("evenodd");
}

function available(
  node: Node,
  images: Map<string, ImageBitmap>,
  visible: Drawing["visible"],
): boolean {
  if (!visible.has(node)) return true;
  if (node.kind === "image") return images.has(node.image);
  return node.children.every((child) => available(child, images, visible));
}

export class Painter {
  // Shared by all placements. Scratch buffers never follow transformed extents.
  private groups: HTMLCanvasElement[] = [];
  private tile?: HTMLCanvasElement;
  private reduction?: OffscreenCanvasRenderingContext2D;

  constructor(private readonly onLoss?: () => void) {}

  private lost = () => {
    this.clear();
    this.onLoss?.();
  };

  clear() {
    for (const canvas of [...this.groups, this.tile, this.reduction?.canvas]) {
      if (!canvas) continue;
      canvas.removeEventListener("contextlost", this.lost);
      canvas.width = 0;
    }
    this.groups = [];
    this.tile = undefined;
    this.reduction = undefined;
  }

  private scratch() {
    const canvas = document.createElement("canvas");
    canvas.addEventListener("contextlost", this.lost);
    return canvas;
  }

  private buffer(depth: number, target: HTMLCanvasElement) {
    this.groups[depth] ??= this.scratch();
    return context(this.groups[depth], target.width, target.height);
  }

  private crop(bitmap: ImageBitmap, picture: Picture) {
    const [x, y, w, h] = picture.source;
    if (w === bitmap.width && h === bitmap.height) return bitmap;
    // Crop at 1:1 first. Filtering outside the source rectangle would
    // otherwise sample adjacent sprites during rotation and downscaling.
    this.tile ??= this.scratch();
    const tile = context(this.tile, w, h);
    tile.imageSmoothingEnabled = false;
    tile.drawImage(bitmap, x, y, w, h, 0, 0, w, h);
    return this.tile;
  }

  private reduce(
    source: ImageBitmap | HTMLCanvasElement,
    w: number,
    h: number,
  ) {
    // Rotation can expose a new level even in a warm cache. Transfer the
    // pixels and reuse the now-blank canvas for the next reduction.
    if (!this.reduction) {
      const ctx = new OffscreenCanvas(w, h).getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.canvas.addEventListener("contextlost", this.lost);
      this.reduction = ctx;
    }
    const { canvas } = this.reduction;
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    this.reduction.drawImage(source, 0, 0, w, h);
    return canvas.transferToImageBitmap();
  }

  private sprite(
    bitmap: ImageBitmap,
    picture: Picture,
    { a, b, c, d }: DOMMatrix,
    scale: number,
  ) {
    // Keep the original detail on high-density displays.
    if (scale >= 2) return this.crop(bitmap, picture);
    // Project each axis perpendicular to the other, including layer fit,
    // nested transforms and backing-store rounding. Leave some margin below
    // the two-texel bilinear limit so a thin line survives all pixel phases.
    const area = Math.abs(a * d - b * c);
    if (!area) return null;
    const maxWidth = Math.max(
      1,
      (1.5 * picture.width * area) / Math.hypot(c, d),
    );
    const maxHeight = Math.max(
      1,
      (1.5 * picture.height * area) / Math.hypot(a, b),
    );
    let [, , w, h] = picture.source;
    if (w <= maxWidth && h <= maxHeight) return this.crop(bitmap, picture);

    let cache = mipmaps.get(bitmap);
    if (!cache) {
      cache = { levels: new Map(), pixels: 0 };
      mipmaps.set(bitmap, cache);
    }
    const crop = picture.source.join(",");
    let level: ImageBitmap | undefined;
    do {
      // Round up so even odd-sized stages never stride past two texels.
      if (w > maxWidth) w = Math.ceil(w / 2);
      if (h > maxHeight) h = Math.ceil(h / 2);
      const key = `${crop}:${w}x${h}`;
      const cached = cache.levels.get(key);
      if (cached) {
        level = cached;
        continue;
      }
      level = this.reduce(level ?? this.crop(bitmap, picture), w, h);
      cache.levels.set(key, level);
      cache.pixels += w * h;
      for (const [id, oldest] of cache.levels) {
        if (cache.pixels <= 2 * bitmap.width * bitmap.height) break;
        cache.levels.delete(id);
        cache.pixels -= oldest.width * oldest.height;
        oldest.close();
      }
    } while (w > maxWidth || h > maxHeight);
    return level;
  }

  paint(
    drawing: Drawing,
    images: Map<string, ImageBitmap>,
    curves: Curve[],
    intensity: number,
    elapsed: number | null,
  ) {
    const { canvas, box, slot } = drawing;
    const scale = window.devicePixelRatio * canvas.currentCSSZoom;
    if (!Number.isFinite(scale) || scale <= 0)
      throw new Error("Invalid canvas scale");
    const height =
      slot === "sidebar-rim" || slot === "chat-rim"
        ? 18
        : box.height + box.rise;
    const target = context(
      canvas,
      Math.ceil(box.width * scale),
      Math.ceil(height * scale),
    );
    if (target.isContextLost()) return false;
    target.scale(canvas.width / box.width, canvas.height / height);
    target.translate(0, box.rise);
    guard(target, drawing);

    const draw = (
      ctx: Context,
      node: Node,
      area: Pick<Box, "width" | "height">,
      depth: number,
    ) => {
      const bound = drawing.visible.get(node);
      if (!bound) return;
      const response = strength(node, intensity);
      if (!response) return;
      const pose = sample(node, curves, elapsed, bound);
      const alpha = (pose.opacity ?? 1) * response;
      const projected = projection(pose, node.face);
      if (!projected || !alpha) return;
      const px = bound.pivotX ?? node.pivot?.[0] ?? 0;
      const py = bound.pivotY ?? node.pivot?.[1] ?? 0;
      ctx.save();
      ctx.translate(
        (bound.x ?? node.x) + (pose.tx ?? 0) + (pose.ux ?? 0) * area.width,
        (bound.y ?? node.y) + (pose.ty ?? 0) + (pose.uy ?? 0) * area.height,
      );
      ctx.translate(px, py);
      ctx.rotate((pose.angle ?? 0) * radians);
      ctx.transform(...projected, 0, 0);
      ctx.transform(1, 0, Math.tan((pose.skewX ?? 0) * radians), 1, 0, 0);
      ctx.scale(pose.sx ?? 1, pose.sy ?? 1);
      ctx.translate(-px, (pose.dy ?? 0) - py);
      const matrix = ctx.getTransform();
      if (
        ![matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].every(
          Number.isFinite,
        )
      )
        throw new Error("Invalid decoration transform");
      ctx.globalAlpha *= alpha;
      if (node.kind === "image") {
        const bitmap = images.get(node.image);
        if (!bitmap) throw new Error("Missing image");
        const sprite = this.sprite(bitmap, node, matrix, scale);
        if (sprite) ctx.drawImage(sprite, 0, 0, node.width, node.height);
      } else {
        if (node.clip) {
          ctx.beginPath();
          ctx.rect(...node.clip);
          ctx.clip();
        }
        if (ctx.globalAlpha < 1 && node.children.length > 1) {
          // Blend overlapping children at full strength before applying group alpha.
          const group = this.buffer(depth, canvas);
          group.setTransform(matrix);
          for (const child of node.children)
            draw(group, child, area, depth + 1);
          ctx.resetTransform();
          ctx.drawImage(group.canvas, 0, 0);
        } else {
          for (const child of node.children) draw(ctx, child, area, depth);
        }
      }
      ctx.restore();
    };

    let painted = false;
    for (const layer of drawing.layers) {
      if (
        !drawing.visible.has(layer.root) ||
        !available(layer.root, images, drawing.visible)
      )
        continue;
      const { x, y, a, b } = fitLayer(layer, box);
      const fade = fadeWidth(box.width, layer.edgeFade);
      const ctx = fade ? this.buffer(0, canvas) : target;
      target.save();
      if (fade) ctx.setTransform(target.getTransform());
      ctx.translate(x, y);
      ctx.scale(a, b);
      draw(
        ctx,
        layer.root,
        { width: box.width / a, height: box.height / b },
        fade ? 1 : 0,
      );
      if (fade) {
        // Mask the flattened layer in backing pixels, independent of its fit.
        // A negative start preserves the slope for boxes narrower than the fade.
        ctx.resetTransform();
        const start = canvas.width - (fade * canvas.width) / box.width;
        const mask = ctx.createLinearGradient(start, 0, canvas.width, 0);
        mask.addColorStop(0, "black");
        mask.addColorStop(1, "transparent");
        ctx.globalCompositeOperation = "destination-in";
        ctx.fillStyle = mask;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        target.resetTransform();
        target.drawImage(ctx.canvas, 0, 0);
      }
      target.restore();
      painted = true;
    }
    return painted;
  }
}
