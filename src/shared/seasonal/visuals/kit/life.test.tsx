import { render } from "@testing-library/react";
import type { AnimationEvent } from "react";
import { describe, expect, it } from "vitest";
import { keepTime } from "./clock";
import { BEAT, WIND_SECONDS } from "./field";
import {
  createParticles,
  Firelight,
  Flame,
  Glow,
  Hanging,
  Paper,
  Smoke,
  SoftDot,
  Spindrift,
} from "./index";
import { FLAME_SECONDS, PLUME, ROOM_SECONDS } from "./life";
import life from "./life.css?raw";
import hanging from "./paper/hanging.css?raw";

const all = (root: ParentNode, selector: string) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const read = (node: HTMLElement, ...names: readonly string[]) =>
  names.map((name) => node.style.getPropertyValue(name)).join(" ");
const seconds = (node: HTMLElement, name: string) =>
  Number.parseFloat(node.style.getPropertyValue(name));

it("lets every flame and every room burn for itself", () => {
  const { container } = render(
    <>
      {[10, 20, 30, 40].map((x) => (
        <Flame key={x} x={x} y={5} height={11} />
      ))}
      {["ochre", "red", "slate"].map((room) => (
        <Firelight key={room} room={room}>
          panes
        </Firelight>
      ))}
    </>,
  );
  const [flames, rooms] = [
    all(container, ".kit-flame"),
    all(container, ".kit-firelight"),
  ];
  for (const [nodes, [least, most]] of [
    [flames, FLAME_SECONDS],
    [rooms, ROOM_SECONDS],
  ] as const) {
    const paces = nodes.map((node) => read(node, "--time", "--late"));
    expect(new Set(paces).size).toBe(nodes.length);
    for (const node of nodes) {
      expect(seconds(node, "--time")).toBeGreaterThanOrEqual(least);
      expect(seconds(node, "--time")).toBeLessThanOrEqual(most);
    }
  }
});

it("keeps the light on the snow in step with the flame that it falls from", () => {
  const { container } = render(
    <>
      <Flame x={0} y={0} height={11} name="lantern" />
      <Firelight flame="lantern">snow</Firelight>
      <Firelight room="lantern">panes</Firelight>
    </>,
  );
  const [flame] = all(container, ".kit-flame");
  const [snow, room] = all(container, ".kit-firelight");
  expect(read(snow, "--time", "--late")).toBe(read(flame, "--time", "--late"));
  expect(read(room, "--time")).not.toBe(read(flame, "--time"));
});

it("sends the clouds of a chimney up in turn, and no two chimneys together", () => {
  const { container } = render(
    <>
      <Smoke x={5} y={5} rise={30} drift={10} size={7} />
      <Smoke x={90} y={5} rise={6} drift={-12} size={3} />
    </>,
  );
  const [tall, small] = all(container, ".kit-smoke");
  const [one, other] = [tall, small].map((plume) =>
    read(plume, "--time", "--late"),
  );
  expect(one).not.toBe(other);
  for (const plume of [tall, small]) {
    expect(all(plume, ".kit-puff")).toHaveLength(PLUME);
    expect(seconds(plume, "--time") % BEAT).toBe(0);
  }
  // Each has keyframes of its own, and all of a plume one time.
  for (let order = 1; order <= PLUME; order += 1)
    expect(life).toContain(`kit-puff-${order}`);
  // The keyframes only know the way to the right. Smoke to the left is its mirror.
  expect(small.dataset.blow).toBe("left");
  expect(read(small, "--drift")).toBe("12");
});

it("ends every loop of what lives on a beat", () => {
  const { container } = render(
    <>
      <Flame x={1} y={2} height={11} />
      <Firelight room="ochre">panes</Firelight>
      <Smoke x={5} y={5} rise={30} drift={10} size={7} />
      <Glow color="gold" x={1} y={2} size={9} strength={1} pulse="breath" />
      <Hanging x={9} thread={60}>
        toy
      </Hanging>
    </>,
  );
  const loops = [
    [".kit-flame", "--time", "--late"],
    [".kit-firelight", "--time", "--late"],
    [".kit-smoke", "--time", "--late"],
    [".kit-glow", "--pulse-time", "--pulse-delay"],
    [".kit-hanging", "--loop", "--late"],
  ] as const;
  for (const [selector, time, late] of loops) {
    const [node] = all(container, selector);
    expect(seconds(node, time) % BEAT, selector).toBe(0);
    expect(Math.abs(seconds(node, late) % BEAT), selector).toBe(0);
    expect(seconds(node, late), selector).toBeLessThan(0);
  }
});

it("hangs a loose part later in the gust and in the sway", () => {
  const { container } = render(
    <Hanging x={9} thread={60} swing={2}>
      <Hanging x={0} y={50} thread={10} swing={4}>
        <Paper viewBox="0 0 1 1">{null}</Paper>
      </Hanging>
    </Hanging>,
  );
  const [toy, loose] = all(container, ".kit-hanging");
  expect(read(loose, "--loop")).toBe(read(toy, "--loop"));
  for (const name of ["--late", "--gust-late"])
    expect(seconds(loose, name) - seconds(toy, name)).toBeCloseTo(0.45, 1);
  // Every thing sways between the gusts too.
  expect(Number.parseFloat(read(toy, "--kit-rest"))).toBeGreaterThan(0);
});

it("feels one wind of the same length everywhere", () => {
  // particles.tsx takes the seconds for the snow from field.ts itself.
  const winds = [life, hanging].flatMap((css) =>
    [...css.matchAll(/\b(kit-(?:bend|hang|spindrift)) (\S+) linear/g)].map(
      ([, name, time]) => [name, time],
    ),
  );
  expect(new Map(winds as [string, string][])).toEqual(
    new Map(
      ["kit-bend", "kit-spindrift", "kit-hang"].map((name) => [
        name,
        `${WIND_SECONDS}s`,
      ]),
    ),
  );
});

it("lets no wind wait for its turn, so every one of them is on the clock at once", () => {
  const Snow = createParticles({
    seed: "wind",
    motion: "fall",
    middle: {
      count: 60,
      size: [3, 5],
      opacity: 1,
      seconds: [40, 60],
      sprites: [<SoftDot key="flake" color="white" />],
    },
  });
  const { container } = render(
    <>
      <Snow />
      <Hanging x={0} thread={9}>
        <Hanging x={0} y={9} thread={9}>
          toy
        </Hanging>
      </Hanging>
      <Spindrift x={0} y={0} width={9} height={9} blow={20} fall={9} />
    </>,
  );
  for (const [selector, name] of [
    [".kit-wind", "--gust-delay"],
    [".kit-hanging", "--gust-late"],
    [".kit-hanging", "--late"],
    [".kit-speck", "--late"],
  ]) {
    const nodes = all(container, selector);
    expect(nodes.length).toBeGreaterThan(1);
    for (const node of nodes) expect(seconds(node, name)).toBeLessThan(0);
  }
});

it("starts nothing when the operator asks for reduced motion", () => {
  for (const css of [life, hanging]) {
    const plain = css.replaceAll(/\/\*[\s\S]*?\*\//g, "");
    const [still, ...moving] = plain.split(
      "@media (prefers-reduced-motion: no-preference)",
    );
    expect(moving).toHaveLength(1);
    expect(still).not.toMatch(/animation|transition/);
  }
});

describe("the clock", () => {
  const page: Partial<CSSAnimation>[] = [];
  const begin = (
    animationName: string,
    startTime: number,
    currentTime = 1,
    playState = "running",
  ) => {
    const animation = { animationName, startTime, currentTime, playState };
    page.push(animation as unknown as CSSAnimation);
    const target = document.createElement("span");
    target.getAnimations = () => [animation as unknown as Animation];
    keepTime({ target, animationName } as unknown as AnimationEvent);
    return animation;
  };
  document.getAnimations = () =>
    page.filter(({ currentTime }) => currentTime !== null) as Animation[];

  it("puts a loop that begins later where the first one is", () => {
    const smoke = begin("kit-bend", 4200, 900);
    const others = [
      "kit-spindrift",
      "kit-hang",
      "kit-puff-2",
      "kit-breath",
    ].map((name) => begin(name, 9900));
    for (const { startTime } of others) expect(startTime).toBe(4200);
    expect(smoke.startTime).toBe(4200);
    // A flake has to start at its own place, and what is not of the kit is not its.
    expect(begin("kit-fall", 9900).startTime).toBe(9900);
    expect(begin("somebody-else", 9900).startTime).toBe(9900);

    // In a hidden window it gets its place, and a start time would set it going.
    smoke.currentTime = 800;
    const held = begin("kit-dangle", 9900, 1, "paused");
    expect([held.startTime, held.currentTime]).toEqual([9900, 800]);

    // The first one leaves the page. The oldest that is left takes over.
    Object.assign(smoke, { currentTime: null });
    Object.assign(others[0], { startTime: 4300, currentTime: 700 });
    for (const gone of [...others.slice(1), held])
      Object.assign(gone, { currentTime: 20 });
    expect(begin("kit-bend", 20000, 1).startTime).toBe(4300);
  });
});
