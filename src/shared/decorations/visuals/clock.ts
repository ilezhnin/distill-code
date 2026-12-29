import type { Controls, Layer, Node, Scene } from "../contract";

export class VisibleClock {
  private held = 0;
  private since: number | null = null;

  at(now: number) {
    return (
      this.held + (this.since === null ? 0 : Math.max(0, now - this.since))
    );
  }

  read(now: number, visible: boolean) {
    this.held = this.at(now);
    this.since = visible ? now : null;
    return this.held;
  }
}

// Express the entrance on the shared timeline once per mount. The sampler
// and the last-frame calculation then use the same deadline, even on nodes
// that also have loops. Never change the pack or copy keyframes.
export function emblemLayers(layers: Layer[], start: number) {
  if (!start) return layers;
  function bind(node: Node): Node {
    const tracks = node.tracks?.map((track) =>
      track.loop ? track : { ...track, delayMs: start + track.delayMs },
    );
    return node.kind === "group"
      ? { ...node, tracks, children: node.children.map(bind) }
      : { ...node, tracks };
  }
  return layers.map((layer) => ({ ...layer, root: bind(layer.root) }));
}

interface Anchor {
  canvas: HTMLCanvasElement;
  scenes: Scene[];
}
interface Playing {
  canvas: HTMLCanvasElement;
  scene: Scene;
  start: number;
}

function choose<T>(list: T[]) {
  return list[Math.floor(Math.random() * list.length)];
}

// Time comes from the window's visible clock. A single timeout is enough
// between scenes, including when the only visible ornament is a still.
export class Director {
  private previous?: string;
  private bounds?: string;
  private remaining = 0;
  private waitingSince?: number;
  playing?: Playing;

  update(now: number, controls: Controls, anchors: Anchor[]) {
    const { minMinutes, maxMinutes } = controls;
    const bounds = `${minMinutes}/${maxMinutes}`;
    if (this.playing) {
      const { canvas, scene, start } = this.playing;
      if (
        now - start < scene.durationMs &&
        anchors.some(
          (a) => a.canvas === canvas && a.scenes.some((s) => s.id === scene.id),
        )
      )
        return;
      this.playing = undefined;
      this.bounds = undefined;
    }
    if (this.bounds !== bounds) {
      this.bounds = bounds;
      this.remaining =
        60000 * (minMinutes + Math.random() * (maxMinutes - minMinutes));
    } else if (this.waitingSince !== undefined) {
      this.remaining -= now - this.waitingSince;
    }
    this.waitingSince = undefined;
    if (!anchors.length) return;
    if (this.remaining > 0) {
      this.waitingSince = now;
      return this.remaining;
    }
    const { canvas, scenes } = choose(anchors);
    const different = scenes.filter((s) => s.id !== this.previous);
    const scene = choose(different.length ? different : scenes);
    this.previous = scene.id;
    this.playing = { canvas, scene, start: now };
  }
}
