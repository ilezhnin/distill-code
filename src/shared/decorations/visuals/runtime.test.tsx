import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Layer, Pack } from "../contract";
import { parsePack } from "../contract";
import { readDecorationResource } from "../ipc";
import type { ActiveDecoration, DecorationState } from "../store";
import { Images } from "./images";
import { sample } from "./motion";
import { Painter } from "./paint";
import {
  DecorationOrnament,
  DecorationToastOrnament,
  DecorationVisualRuntime,
} from "./runtime";

const store = vi.hoisted(() => ({
  state: {
    sequence: "1",
    active: null,
    providers: [],
    error: null,
  } as DecorationState,
  listeners: new Set<() => void>(),
}));
vi.mock("../ipc", () => ({ readDecorationResource: vi.fn() }));
vi.mock("../store", async () => {
  const { useSyncExternalStore } = await import("react");
  const getDecorationState = () => store.state;
  const subscribeDecorationState = (listener: () => void) => {
    store.listeners.add(listener);
    return () => {
      store.listeners.delete(listener);
    };
  };
  return {
    getDecorationState,
    subscribeDecorationState,
    useDecorationState: () =>
      useSyncExternalStore(subscribeDecorationState, getDecorationState),
  };
});

const pack: Pack = {
  format: "DecorationPack/1",
  id: "simple",
  curves: ["linear"],
  images: [{ id: "atlas", width: 32, height: 32 }],
  scenes: [],
  completion: null,
  slots: (["avatar", "toast-emblem"] as const).map((slot) => ({
    slot,
    layers: [
      {
        width: 32,
        height: 32,
        fit: "contain",
        when: {},
        anchor: [0, 0],
        root: {
          kind: "image",
          image: "atlas",
          source: [0, 0, 32, 32],
          x: 0,
          y: 0,
          width: 32,
          height: 32,
          tracks: [
            {
              loop: true,
              durationMs: 1000,
              delayMs: 0,
              fields: ["tx"],
              keys: [
                [0, 0, 0],
                [1, 0, 10],
              ],
            },
          ],
        },
      },
    ],
  })),
};
function select(revision: string): ActiveDecoration {
  return {
    key: {
      pluginId: "demo",
      contributionId: "demo",
      activationId: "1",
      revision,
    },
    packId: pack.id,
    pack,
    nextChangeMs: null,
    controls: {
      intensity: 1,
      atmosphere: true,
      avatarDecoration: true,
      surfaceDecoration: true,
      rareScenes: true,
      minMinutes: 1,
      maxMinutes: 1,
      soundEnabled: false,
      volume: 0.5,
    },
  };
}

function publish(active: ActiveDecoration | null, resuming = false) {
  act(() => {
    store.state = {
      ...store.state,
      sequence: String(Number(store.state.sequence) + 1),
      active,
      resuming,
    };
    for (const notify of store.listeners) notify();
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(readDecorationResource).mockReset();
  expect(store.listeners.size).toBe(0);
});

it("reissues unfinished reads, closes stale decodes and reuses approved images", async () => {
  const read = vi
    .mocked(readDecorationResource)
    .mockResolvedValue(new ArrayBuffer(4));
  const stale = { width: 32, height: 32, close: vi.fn() };
  const live = { width: 32, height: 32, close: vi.fn() };
  let finish!: () => void;
  const decode = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(stale);
        }),
    )
    .mockResolvedValue(live);
  vi.stubGlobal("createImageBitmap", decode);
  const invalidate = vi.fn();
  const cache = new Images(invalidate);
  function update(revision: string) {
    const next = select(revision);
    publish(next);
    cache.update(next, new Set(["atlas"]));
  }
  update("1");
  await Promise.resolve();
  update("2");
  finish();
  await vi.waitFor(() => expect(cache.ready.get("atlas")).toBe(live));
  update("3");
  expect(stale.close).toHaveBeenCalledOnce();
  expect(invalidate).toHaveBeenCalledOnce();
  expect(read.mock.calls.map(([key]) => key.revision)).toEqual(["1", "2"]);
  cache.clear();
  expect(live.close).toHaveBeenCalledOnce();
});

it("frees idle atlases after navigation and before loading any new image", async () => {
  vi.useFakeTimers();
  const active = select("1");
  publish(active);
  const cache = new Images(vi.fn());
  const bitmap = { width: 32, height: 32, close: vi.fn() };
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
  vi.mocked(readDecorationResource).mockResolvedValue(new ArrayBuffer(4));
  const load = async () => {
    cache.update(active, new Set(["atlas"]));
    await vi.advanceTimersByTimeAsync(0);
    expect(cache.ready.get("atlas")).toBe(bitmap);
    cache.update(active, new Set());
  };
  await load();
  expect(bitmap.close).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(bitmap.close).toHaveBeenCalledOnce();
  await load();
  cache.update(active, new Set(["other"]));
  expect(bitmap.close).toHaveBeenCalledTimes(2);
  cache.clear();
  expect(vi.getTimerCount()).toBe(0);
});

it("discards a late read even when the same key returns after revocation", async () => {
  const read = vi
    .mocked(readDecorationResource)
    .mockResolvedValue(new ArrayBuffer(4));
  const decode = vi.fn();
  vi.stubGlobal("createImageBitmap", decode);
  const cache = new Images(vi.fn());
  const first = select("1");
  publish(first);
  cache.update(first, new Set(["atlas"]));
  publish(null);
  cache.clear();
  publish(first);
  await Promise.resolve();
  expect(read).toHaveBeenCalledOnce();
  expect(decode).not.toHaveBeenCalled();
});

function playback() {
  let now = 100;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  let change!: () => void;
  const media = {
    matches: false,
    addEventListener: (_: string, fn: () => void) => {
      change = fn;
    },
    removeEventListener: vi.fn(),
  };
  const resolution = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", (query: string) =>
    query.startsWith("(resolution:") ? resolution : media,
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private accept: (entries: unknown[]) => void) {}
      observe(target: Element) {
        this.accept([{ target, isIntersecting: true, intersectionRatio: 1 }]);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  const frames = new Map<number, () => void>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => {
    frames.set(++id, fn);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  function tick(at: number) {
    now = at;
    const pending = [...frames.values()];
    frames.clear();
    for (const fn of pending) fn();
  }
  const paint = vi.spyOn(Painter.prototype, "paint").mockReturnValue(true);
  const bitmap = { width: 32, height: 32, close: vi.fn() };
  vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue(bitmap));
  vi.mocked(readDecorationResource).mockResolvedValue(new ArrayBuffer(4));
  const prepare = (node: HTMLCanvasElement | null) => {
    if (!node) throw new Error("Missing surface");
    expect(node.getAttribute("aria-hidden")).toBe("true");
    expect(node.hasAttribute("inert")).toBe(true);
    expect(node.draggable).toBe(false);
    node.style.width = "36px";
    node.style.height = "36px";
    node.checkVisibility = () => !node.closest('[data-entering="true"]');
    return node;
  };
  return {
    frames,
    tick,
    media,
    change: () => change(),
    resolution,
    paint,
    prepare,
    bitmap,
  };
}

it("shares visible time with a late toast, retains nodes, pauses on resume and stops for stills and revoke", () => {
  const { frames, tick, media, change, paint, prepare } = playback();
  const active = select("1");
  publish(active);
  const app = render(
    <DecorationVisualRuntime>
      <DecorationOrnament slot="avatar" />
    </DecorationVisualRuntime>,
  );
  const canvas = app.container.querySelector("canvas");
  prepare(canvas);
  tick(120);
  expect(paint.mock.calls.at(-1)?.[4]).toBe(20);
  const toast = render(<DecorationToastOrnament />);
  prepare(toast.container.querySelector("canvas"));
  publish(select("2"));
  tick(200);
  expect(paint.mock.calls.slice(-2).map((call) => call[4])).toEqual([100, 100]);
  expect(app.container.querySelector("canvas")).toBe(canvas);
  publish(select("2"), true);
  expect(frames.size).toBe(0);
  tick(1000);
  publish(select("2"));
  tick(1010);
  expect(paint.mock.calls.at(-1)?.[4]).toBe(110);
  media.matches = true;
  change();
  tick(1020);
  expect(paint.mock.calls.at(-1)?.[4]).toBeNull();
  expect(frames.size).toBe(0);
  publish({ ...active, controls: { ...active.controls, intensity: 0 } });
  expect(document.querySelector("canvas")).toBeNull();
  publish(null);
  expect(frames.size).toBe(0);
  expect(media.removeEventListener).toHaveBeenCalledOnce();
});

function withLayers(
  layers: Layer[],
  slots: ("composer" | "toast-emblem" | "avatar")[],
) {
  const active = select("1");
  active.pack = { ...pack, slots: slots.map((slot) => ({ slot, layers })) };
  return active;
}

const emblem = pack.slots[1];
if (!("layers" in emblem)) throw new Error("Missing emblem");
const layer = emblem.layers[0];

it("matches a fractional panel boundary independently of the fixed composer and viewport", () => {
  const { tick, paint, prepare } = playback();
  const resize = vi.fn();
  const observe = vi.fn();
  const unobserve = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(invalidate: () => void) {
        resize.mockImplementation(invalidate);
      }
      observe = observe;
      unobserve = unobserve;
      disconnect() {}
    },
  );
  const narrow = { ...layer, when: { minPanelWidth: 1, maxPanelWidth: 1100 } };
  const wide = { ...layer, when: { minPanelWidth: 1100 } };
  const home = { ...layer, when: { maxPanelWidth: 1 } };
  const active = withLayers([narrow, wide, home], ["composer"]);
  publish(active);
  const app = render(
    <DecorationVisualRuntime>
      <div data-decoration-chat style={{ width: "1099.75px" }}>
        <DecorationOrnament slot="composer" />
      </div>
      <DecorationOrnament slot="composer" />
    </DecorationVisualRuntime>,
  );
  const panel = app.container.querySelector<HTMLElement>(
    "[data-decoration-chat]",
  );
  if (!panel) throw new Error("Missing chat panel");
  for (const canvas of app.container.querySelectorAll("canvas"))
    prepare(canvas);
  tick(120);
  expect(paint.mock.calls.map(([d]) => d.layers)).toEqual([[narrow], [home]]);
  expect(observe).toHaveBeenCalledWith(panel);
  panel.style.width = "1100px";
  resize();
  paint.mockClear();
  tick(320);
  expect(paint.mock.calls.map(([d]) => d.layers)).toEqual([[wide], [home]]);
  expect(paint.mock.calls[0][0].box).toMatchObject({
    width: 36,
    availableWidth: 36,
    viewportWidth: window.innerWidth,
  });
  expect(paint.mock.calls[0][4]).toBe(220);
  app.rerender(<DecorationVisualRuntime>{null}</DecorationVisualRuntime>);
  expect(unobserve).toHaveBeenCalledWith(panel);
});

it("validates panel bounds only on composer mounts and the live trim predicate only on scene layers", () => {
  const guarded = {
    ...layer,
    when: { minPanelWidth: 0, maxPanelWidth: 16384 },
  };
  const scene = {
    id: "pass",
    durationMs: 10000,
    layers: [{ ...layer, when: { composer: false } }],
  };
  const candidate = {
    ...withLayers([guarded], ["composer"]).pack,
    scenes: [scene],
  };
  const parse = (value: unknown) => parsePack(value, pack.id);
  expect(parse(candidate)).toEqual(candidate);
  expect(() =>
    parse({
      ...candidate,
      scenes: [{ ...scene, layers: [{ ...layer, when: { composer: 1 } }] }],
    }),
  ).toThrow();
  expect(() =>
    parse({ ...candidate, scenes: [{ ...scene, layers: [guarded] }] }),
  ).toThrow();
  expect(() => parse(withLayers([guarded], ["avatar"]).pack)).toThrow();
  for (const when of [
    { composer: false },
    { maxPanelWidth: 0 },
    { minPanelWidth: 4, maxPanelWidth: 4 },
    { minPanelWidth: 16385 },
  ])
    expect(() =>
      parse(withLayers([{ ...layer, when }], ["composer"]).pack),
    ).toThrow();
});

it("keeps a shared trim on its own clock and draws the scene copy only without the live trim", () => {
  const { tick, paint, prepare } = playback();
  const active = withLayers([layer], ["composer"]);
  const fallback = { ...layer, when: { composer: false } };
  active.pack.scenes = [
    { id: "pass", durationMs: 10000, layers: [layer, fallback] },
  ];
  publish(active);
  const app = render(
    <DecorationVisualRuntime>
      <DecorationOrnament slot="composer" />
    </DecorationVisualRuntime>,
  );
  for (const canvas of app.container.querySelectorAll("canvas"))
    prepare(canvas);
  const scene = app.container.querySelector('[data-decoration-slot="scene"]');
  const ledge = scene?.parentElement;
  if (!scene || !ledge) throw new Error("Missing scene ledge");
  ledge.checkVisibility = () => true;
  tick(110);
  const layout = (at: number) => {
    paint.mockClear();
    window.dispatchEvent(new Event("resize"));
    tick(at);
    return paint.mock.calls.map(([d, , , , elapsed]) => [
      d.slot,
      d.layers,
      elapsed,
    ]);
  };
  expect(layout(60110)).toEqual([
    ["composer", [layer], 60010],
    ["scene", [layer], 0],
  ]);
  expect(scene.hasAttribute("data-behind-composer")).toBe(true);
  publish({
    ...active,
    controls: { ...active.controls, surfaceDecoration: false },
  });
  expect(layout(61110)).toEqual([["scene", [layer, fallback], 1000]]);
  expect(scene.hasAttribute("data-behind-composer")).toBe(false);
  publish(active);
  prepare(app.container.querySelector('[data-decoration-slot="composer"]'));
  expect(layout(62110)).toEqual([
    ["composer", [layer], 62010],
    ["scene", [layer], 2000],
  ]);
  expect(layout(70110)).toEqual([["composer", [layer], 70010]]);
  expect(scene.hasAttribute("data-behind-composer")).toBe(false);
  const legacy = withLayers([layer], ["composer"]);
  legacy.pack.scenes = [{ id: "legacy", durationMs: 10000, layers: [layer] }];
  publish(legacy);
  layout(70120);
  expect(layout(130120)).toEqual([
    ["composer", [layer], 60010],
    ["scene", [layer], 0],
  ]);
  expect(scene.hasAttribute("data-behind-composer")).toBe(false);
});

it("resumes a gated loop at the current phase and redraws a still on DPR change", () => {
  const { frames, tick, paint, media, change, resolution, prepare } =
    playback();
  const responsive: Layer = {
    ...layer,
    layout: [{ range: [0, 10], terms: [["availableWidth", 0.1]] }],
    root: {
      ...layer.root,
      when: { minViewportWidth: 900 },
      bind: { txGain: 0 },
    },
  };
  vi.stubGlobal("innerWidth", 899);
  publish(withLayers([responsive], ["avatar"]));
  const app = render(
    <DecorationVisualRuntime>
      <DecorationOrnament slot="avatar" />
    </DecorationVisualRuntime>,
  );
  const canvas = prepare(app.container.querySelector("canvas"));
  tick(120);
  expect(frames.size).toBe(0);
  expect(paint).not.toHaveBeenCalled();
  expect(readDecorationResource).not.toHaveBeenCalled();
  function resize(width: number, time: number) {
    vi.stubGlobal("innerWidth", width);
    window.dispatchEvent(new Event("resize"));
    tick(time);
  }
  resize(900, 350);
  const [drawing, , curves, , elapsed] = paint.mock.calls[0];
  expect(
    sample(
      responsive.root,
      curves,
      elapsed,
      drawing.visible.get(responsive.root),
    ).tx,
  ).toBeCloseTo(9);
  expect(frames.size).toBe(1);
  resize(899, 400);
  expect(canvas.width).toBe(0);
  expect(frames.size).toBe(0);
  resize(900, 850);
  expect(paint.mock.calls.at(-1)?.[4]).toBe(750);
  media.matches = true;
  change();
  tick(860);
  expect(frames.size).toBe(0);
  paint.mockClear();
  resolution.addEventListener.mock.calls[0][1]();
  tick(870);
  expect(paint.mock.calls[0][4]).toBeNull();
  expect(frames.size).toBe(0);
  app.unmount();
  expect(resolution.removeEventListener).toHaveBeenCalledTimes(2);
});

it("restores Home after chat and after leaving reduced motion without a resize or a second decode", async () => {
  const { frames, tick, media, change, paint, prepare, bitmap } = playback();
  publish(withLayers([layer], ["composer", "avatar"]));
  const page = (route: "chat" | "home") => (
    <DecorationVisualRuntime>
      <div key={route}>
        <DecorationOrnament slot={route === "chat" ? "avatar" : "composer"} />
      </div>
    </DecorationVisualRuntime>
  );
  const app = render(page("chat"));
  const chat = prepare(app.container.querySelector("canvas"));
  tick(110);
  await vi.waitFor(() => expect(createImageBitmap).toHaveBeenCalledOnce());
  tick(130);
  expect(paint.mock.calls.at(-1)?.[1].get("atlas")).toBe(bitmap);
  app.rerender(page("home"));
  const home = prepare(app.container.querySelector("canvas"));
  expect(chat.isConnected).toBe(false);
  const parent = app.container.firstElementChild as HTMLElement;
  function enter(at: number, event: string) {
    paint.mockClear();
    parent.dataset.entering = "true";
    tick(at);
    expect(paint).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    parent.dataset.entering = "false";
    parent.dispatchEvent(new Event(event, { bubbles: true }));
    tick(at + 160);
    expect(paint.mock.calls.at(-1)?.[0].canvas).toBe(home);
    expect(paint.mock.calls.at(-1)?.[1].get("atlas")).toBe(bitmap);
  }
  enter(140, "animationend");
  media.matches = true;
  change();
  tick(310);
  expect(paint.mock.calls.at(-1)?.[4]).toBeNull();
  media.matches = false;
  change();
  enter(320, "animationend");
  window.dispatchEvent(new Event("resize"));
  enter(490, "animationcancel");
  expect(readDecorationResource).toHaveBeenCalledOnce();
  app.unmount();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(frames.size).toBe(0);
});

it("repaints a restored still canvas without decoding again or waking a detached surface", async () => {
  const { frames, tick, media, paint, prepare, bitmap } = playback();
  media.matches = true;
  publish(select("1"));
  const app = render(
    <DecorationVisualRuntime>
      <DecorationOrnament slot="avatar" />
    </DecorationVisualRuntime>,
  );
  const canvas = prepare(app.container.querySelector("canvas"));
  tick(110);
  await vi.waitFor(() => expect(createImageBitmap).toHaveBeenCalledOnce());
  tick(120);
  expect(frames.size).toBe(0);
  paint.mockClear();
  canvas.dispatchEvent(new Event("contextrestored"));
  tick(130);
  expect(paint).toHaveBeenCalledOnce();
  expect(paint.mock.calls[0][1].get("atlas")).toBe(bitmap);
  expect(readDecorationResource).toHaveBeenCalledOnce();
  app.rerender(<DecorationVisualRuntime>{null}</DecorationVisualRuntime>);
  tick(140);
  canvas.dispatchEvent(new Event("contextrestored"));
  expect(frames.size).toBe(0);
});

function entrance(loop: boolean): Layer {
  return {
    ...layer,
    root: {
      ...layer.root,
      tracks: [
        ...(loop ? (layer.root.tracks ?? []) : []),
        {
          fields: ["ty"],
          durationMs: 1400,
          delayMs: 120,
          loop: false,
          keys: [
            [0, 0, 0],
            [1, 0, 1],
          ],
        },
      ],
    },
  };
}

it("times mixed emblem tracks per mount while preserving shared phase across rebind, hide and resize", () => {
  const { tick, paint, prepare, frames, media, change } = playback();
  const active = withLayers([entrance(true)], ["toast-emblem"]);
  publish(active);
  render(<DecorationVisualRuntime>{null}</DecorationVisualRuntime>);
  tick(8100);
  const mount = () => {
    const toast = render(<DecorationToastOrnament />);
    prepare(toast.container.querySelector("canvas"));
    return toast;
  };
  function poses(at: number) {
    paint.mockClear();
    tick(at);
    return paint.mock.calls.map(([d, , curves, , elapsed]) =>
      sample(d.layers[0].root, curves, elapsed),
    );
  }
  const first = mount();
  expect(poses(8100)).toEqual([{ tx: 0, ty: 0 }]);
  expect(poses(8220)[0].ty).toBe(0);
  const rebound = { ...active, key: select("2").key };
  publish(rebound);
  expect(poses(8920)[0].ty).toBe(0.5);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(frames.size).toBe(0);
  tick(18920);
  publish(rebound, true);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  expect(frames.size).toBe(0);
  publish(rebound);
  expect(poses(18920)[0].ty).toBe(0.5);
  expect(poses(19620)[0].ty).toBe(1);
  mount();
  const [a, b] = poses(19620);
  expect([a.ty, b.ty]).toEqual([1, 0]);
  expect(b.tx).toBe(a.tx);
  window.dispatchEvent(new Event("resize"));
  expect(poses(20440).map((p) => p.ty)).toEqual([1, 0.5]);
  first.unmount();
  media.matches = true;
  change();
  expect(poses(20450)).toEqual([{}]);
  expect(frames.size).toBe(0);
  media.matches = false;
  change();
  expect(poses(21140)[0].ty).toBe(1);
});

it("schedules a late one-shot until its own last frame and cancels on unmount", () => {
  const { tick, prepare, frames } = playback();
  publish(withLayers([entrance(false)], ["toast-emblem"]));
  render(<DecorationVisualRuntime>{null}</DecorationVisualRuntime>);
  tick(8100);
  const toast = render(<DecorationToastOrnament />);
  prepare(toast.container.querySelector("canvas"));
  tick(9619);
  expect(frames.size).toBe(1);
  tick(9620);
  expect(frames.size).toBe(0);
  toast.unmount();
  const second = render(<DecorationToastOrnament />);
  prepare(second.container.querySelector("canvas"));
  tick(9700);
  expect(frames.size).toBe(1);
  second.unmount();
  tick(9800);
  expect(frames.size).toBe(0);
});
