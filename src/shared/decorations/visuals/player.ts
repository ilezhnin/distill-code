import type { Condition, Controls, Layer } from "../contract";
import {
  type ActiveDecoration,
  getDecorationState,
  subscribeDecorationState,
} from "../store";
import { Director, emblemLayers, VisibleClock } from "./clock";
import { current, Images } from "./images";
import {
  admit,
  type Box,
  type Drawing,
  drawing,
  matches,
  measure,
  type Placement,
  type Tables,
} from "./layout";
import { envelope } from "./motion";
import { Painter, releaseMipmaps } from "./paint";

interface Mount {
  slot: Placement;
  view?: Condition["view"];
  space?: Element;
  visible: boolean;
  entrance?: { start: number; layers?: Layer[] };
}

const visibilityEvents = [
  "animationstart",
  "animationend",
  "animationcancel",
  "transitionstart",
  "transitionend",
  "transitioncancel",
] as const;

function atmosphere(slot: Placement) {
  return (
    slot.startsWith("shell-") ||
    (slot.startsWith("chat-") && !["chat-rim", "chat-hang"].includes(slot))
  );
}

function enabled(slot: Placement, controls: Controls) {
  if (slot === "scene") return controls.rareScenes;
  if (slot === "avatar") return controls.avatarDecoration;
  if (atmosphere(slot)) return controls.atmosphere;
  return controls.surfaceDecoration;
}

function erase(canvas: HTMLCanvasElement) {
  if (canvas.width) canvas.width = 0;
  canvas.removeAttribute("data-behind-composer");
  canvas.style.removeProperty("opacity");
}

function watchesAncestors(slot: Placement) {
  return slot === "scene" || atmosphere(slot);
}

// One owner per webview, shared by the shell and independently mounted toasts.
class Player {
  private owners = 0;
  private release?: () => void;
  private mounts = new Map<HTMLCanvasElement, Mount>();
  private sizes?: ResizeObserver;
  private intersections?: IntersectionObserver;
  private styles?: MutationObserver;
  private motion?: MediaQueryList;
  private resolution?: MediaQueryList;
  private reduced = false;
  private active: ActiveDecoration | null = null;
  private clock = new VisibleClock();
  private director = new Director();
  private images = new Images(() => this.invalidate());
  private painter = new Painter(() => {
    // GPU-backed levels can retain their dimensions but lose every pixel.
    // Rebuild them from the original decoded atlases, including idle ones.
    for (const bitmap of this.images.ready.values()) releaseMipmaps(bitmap);
    this.invalidate();
  });
  private reported = new Set<string>();
  private frame?: number;
  private timer?: number;
  private dirty = false;
  private moving: Drawing[] = [];
  private snapshots?: Tables["current"];

  start() {
    if (++this.owners === 1) {
      this.release = subscribeDecorationState(this.sync);
      this.sync();
    }
    return () => {
      if (--this.owners) return;
      this.release?.();
      this.sync();
    };
  }

  attach(canvas: HTMLCanvasElement, slot: Placement, view?: Condition["view"]) {
    const entrance =
      slot === "toast-emblem"
        ? { start: this.clock.at(performance.now()) }
        : undefined;
    let space: Element | undefined;
    if (slot === "shell-background" && view === "home")
      space =
        canvas.parentElement?.querySelector(".decoration-home-space") ??
        undefined;
    if (slot === "composer" || slot === "composer-hang")
      space = canvas.closest("[data-decoration-chat]") ?? undefined;
    this.mounts.set(canvas, { slot, view, space, visible: false, entrance });
    canvas.addEventListener("contextrestored", this.invalidate);
    this.sizes?.observe(canvas);
    if (space) this.sizes?.observe(space);
    this.intersections?.observe(canvas);
    if (watchesAncestors(slot)) this.watchStyles();
    this.invalidate();
    return () => {
      this.mounts.delete(canvas);
      canvas.removeEventListener("contextrestored", this.invalidate);
      this.sizes?.unobserve(canvas);
      if (
        space &&
        !Array.from(this.mounts.values()).some((m) => m.space === space)
      )
        this.sizes?.unobserve(space);
      this.intersections?.unobserve(canvas);
      if (watchesAncestors(slot)) this.watchStyles();
      erase(canvas);
      this.invalidate();
    };
  }

  private watchStyles() {
    if (!this.styles) return;
    this.styles.disconnect();
    const options = {
      attributes: true,
      attributeFilter: ["class", "style", "hidden", "data-sidebar"],
    };
    this.styles.observe(document.documentElement, options);
    for (const [canvas, mount] of this.mounts) {
      if (!watchesAncestors(mount.slot)) continue;
      for (let el = canvas.parentElement; el; el = el.parentElement)
        this.styles.observe(el, options);
    }
  }

  private watchResolution = () => {
    this.resolution?.removeEventListener("change", this.watchResolution);
    this.resolution = window.matchMedia(
      `(resolution: ${window.devicePixelRatio}dppx)`,
    );
    this.resolution.addEventListener("change", this.watchResolution);
    this.invalidate();
  };

  private observe() {
    this.watchResolution();
    this.motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.motion.addEventListener("change", this.sync);
    this.sizes = new ResizeObserver(this.invalidate);
    this.styles = new MutationObserver(this.invalidate);
    this.watchStyles();
    this.intersections = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const mount = this.mounts.get(entry.target as HTMLCanvasElement);
          if (mount)
            mount.visible = entry.isIntersecting && entry.intersectionRatio > 0;
        }
        this.invalidate();
      },
      { threshold: Number.EPSILON },
    );
    for (const [canvas, { space }] of this.mounts) {
      this.sizes.observe(canvas);
      if (space) this.sizes.observe(space);
      this.intersections.observe(canvas);
    }
    document.addEventListener("visibilitychange", this.sync);
    for (const event of visibilityEvents)
      document.addEventListener(event, this.visibilityChanged, true);
    window.addEventListener("resize", this.invalidate);
  }

  // Neither resize nor intersection reports an ancestor leaving opacity zero.
  private visibilityChanged = (event: Event) => {
    if (
      "propertyName" in event &&
      event.propertyName !== "visibility" &&
      event.propertyName !== "opacity"
    )
      return;
    if (!(event.target instanceof Element)) return;
    for (const canvas of this.mounts.keys())
      if (event.target.contains(canvas)) return this.invalidate();
  };

  private stop() {
    this.sizes?.disconnect();
    this.intersections?.disconnect();
    this.styles?.disconnect();
    this.styles = undefined;
    this.intersections = undefined;
    this.sizes = undefined;
    this.motion?.removeEventListener("change", this.sync);
    this.motion = undefined;
    this.resolution?.removeEventListener("change", this.watchResolution);
    this.resolution = undefined;
    document.removeEventListener("visibilitychange", this.sync);
    for (const event of visibilityEvents)
      document.removeEventListener(event, this.visibilityChanged, true);
    window.removeEventListener("resize", this.invalidate);
    for (const mount of this.mounts.values()) {
      mount.visible = false;
      if (mount.entrance) mount.entrance = { start: 0 };
    }
    this.clock = new VisibleClock();
    this.director = new Director();
    this.images.clear();
    this.painter.clear();
    this.reported.clear();
    this.snapshots = undefined;
    this.moving = [];
  }

  private sync = () => {
    const next = this.owners ? current() : null;
    const active = next?.controls.intensity ? next : null;
    const changed = this.active?.pack !== active?.pack;
    const paused = document.hidden || getDecorationState().resuming;
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    window.clearTimeout(this.timer);
    if (changed) this.stop();
    this.active = active;
    if (active && !this.motion) this.observe();
    const wasReduced = this.reduced;
    this.reduced = this.motion?.matches ?? false;
    for (const [canvas, { slot }] of this.mounts) {
      if (
        changed ||
        paused ||
        !active ||
        !enabled(slot, active.controls) ||
        (this.reduced && !wasReduced)
      )
        erase(canvas);
    }
    if (!active) return;
    const time = this.clock.read(performance.now(), !paused);
    if (this.reduced || !active.controls.rareScenes)
      this.director = new Director();
    if (paused) {
      this.director.update(time, active.controls, []);
      this.images.pause();
      return;
    }
    this.invalidate();
  };

  private invalidate = () => {
    this.dirty = true;
    if (
      this.active &&
      !document.hidden &&
      !getDecorationState().resuming &&
      this.frame === undefined
    )
      this.frame = requestAnimationFrame(this.draw);
  };

  private report(reason: string) {
    if (this.reported.has(reason)) return;
    this.reported.add(reason);
    console.error(reason);
  }

  private layout(active: ActiveDecoration, time: number) {
    const { pack, controls } = active;
    const drawings: Drawing[] = [];
    const tables: Tables = { current: new Map(), previous: this.snapshots };
    this.snapshots = tables.current;
    const ledges: { canvas: HTMLCanvasElement; box: Box }[] = [];
    for (const [canvas, { visible, slot, view, entrance, space }] of this
      .mounts) {
      if (!visible || !enabled(slot, controls)) continue;
      try {
        const box = measure(canvas, slot, view, space);
        if (!box) continue;
        if (slot === "scene") {
          if (!this.reduced) ledges.push({ canvas, box });
          continue;
        }
        const entry = pack.slots.find((entry) => entry.slot === slot);
        if (!entry || !("layers" in entry)) continue;
        if (entrance)
          entrance.layers ??= emblemLayers(entry.layers, entrance.start);
        const source = entrance?.layers ?? entry.layers;
        const layers = source.filter((layer) => matches(layer, box, slot));
        if (!layers.length) continue;
        const mount = drawing(
          canvas,
          slot,
          box,
          layers,
          controls.intensity,
          tables,
        );
        if (mount.nodes) drawings.push(mount);
      } catch {
        this.report("A decoration could not be laid out.");
      }
    }
    window.clearTimeout(this.timer);
    if (!this.reduced && controls.rareScenes) {
      // A trim can mount after its scene anchor, or have no matching art.
      const anchors = [];
      for (const { canvas, box } of ledges) {
        box.composer = drawings.some(
          (d) =>
            d.slot === "composer" &&
            d.canvas.parentElement === canvas.parentElement,
        );
        const scenes = pack.scenes.filter((scene) =>
          scene.layers.some((layer) => matches(layer, box, "scene")),
        );
        if (scenes.length) anchors.push({ canvas, scenes, box });
      }
      const delay = this.director.update(time, controls, anchors);
      if (delay !== undefined)
        this.timer = window.setTimeout(this.invalidate, Math.ceil(delay));
      const playing = this.director.playing;
      const anchor = anchors.find((a) => a.canvas === playing?.canvas);
      if (playing && anchor) {
        playing.canvas.toggleAttribute(
          "data-behind-composer",
          anchor.box.composer &&
            playing.scene.layers.some(
              (layer) => layer.when.composer !== undefined,
            ),
        );
        const layers = playing.scene.layers.filter((layer) =>
          matches(layer, anchor.box, "scene"),
        );
        drawings.push(
          drawing(
            playing.canvas,
            "scene",
            anchor.box,
            layers,
            controls.intensity,
          ),
        );
      }
    }
    const { accepted, images, refusal } = admit(drawings, pack);
    if (refusal === "primary")
      this.report("Visible decorations exceed the drawing budget.");
    if (refusal === "repeats")
      this.report("Additional avatar decorations exceed the drawing budget.");
    const visible = new Set(accepted.map((d) => d.canvas));
    for (const canvas of this.mounts.keys())
      if (!visible.has(canvas)) erase(canvas);
    this.images.update(active, images);
    return accepted;
  }

  private draw = () => {
    this.frame = undefined;
    const active = current();
    if (
      !active ||
      active !== this.active ||
      document.hidden ||
      getDecorationState().resuming
    )
      return this.sync();
    const time = this.clock.read(performance.now(), true);
    const playing = this.director.playing;
    if (playing && time - playing.start >= playing.scene.durationMs)
      this.dirty = true;
    const drawings = this.dirty ? this.layout(active, time) : this.moving;
    this.dirty = false;
    this.moving = [];
    for (const d of drawings) {
      const scene = d.slot === "scene" ? this.director.playing : undefined;
      const elapsed = scene ? time - scene.start : time;
      if (scene)
        d.canvas.style.opacity = String(
          envelope(elapsed / scene.scene.durationMs),
        );
      try {
        const painted = this.painter.paint(
          d,
          this.images.ready,
          active.pack.curves,
          active.controls.intensity,
          this.reduced ? null : elapsed,
        );
        if (scene || (painted && !this.reduced && elapsed < d.until))
          this.moving.push(d);
      } catch {
        erase(d.canvas);
        this.report("A decoration could not be drawn.");
      }
    }
    if (this.moving.length || this.director.playing) {
      this.frame = requestAnimationFrame(this.draw);
    }
  };
}

export const player = new Player();
