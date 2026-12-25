import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import baked from "./baked.css?raw";
import { createParticles, Glow, MarginPiece, SoftDot } from "./index";
import kit from "./kit.css?raw";
import life from "./life.css?raw";
import light from "./light.css?raw";
import margin from "./margin.css?raw";
import hanging from "./paper/hanging.css?raw";
import material from "./paper/material.css?raw";
import trim from "./paper/trim.css?raw";
import particles from "./particles.css?raw";

const flake = <SoftDot color="white" />;
const Flakes = createParticles({
  seed: "flakes",
  motion: "fall",
  far: {
    count: 12,
    size: [3, 5],
    opacity: 0.6,
    seconds: [40, 60],
    sprites: [flake],
  },
  near: {
    count: 6,
    size: [14, 20],
    opacity: 0.4,
    seconds: [16, 24],
    sprites: [{ front: flake, back: flake }],
    turn: { kind: "flutter", seconds: 4 },
  },
});
const all = (root: HTMLElement, selector: string) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];

describe("particles", () => {
  it("draws every particle once and hides the field from assistive tools", () => {
    const { container } = render(<Flakes />);
    expect(all(container, ".kit-path")).toHaveLength(18);
    expect(all(container, "[data-faces] > .kit-face")).toHaveLength(12);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });

  it("keeps its markup when the theme around it renders again", () => {
    expect(Flakes()).toBe(Flakes());
    const { container, rerender } = render(<Flakes />);
    const [first] = all(container, ".kit-path");
    rerender(<Flakes />);
    expect(all(container, ".kit-path")[0]).toBe(first);
  });
});

describe("light", () => {
  it("never lets two lamps flicker together or faster than their curve allows", () => {
    const { container } = render(
      <>
        <Glow
          color="gold"
          x={20}
          y={50}
          size={200}
          strength={0.3}
          pulse="flicker"
        />
        <Glow
          color="gold"
          x={60}
          y={50}
          size={200}
          strength={0.3}
          pulse="flicker"
        />
        <Glow color="gold" x={80} y={50} size={[300, 80]} strength={0.3} />
      </>,
    );
    const times = all(container, ".kit-glow").map(({ style }) =>
      Number.parseFloat(style.getPropertyValue("--pulse-time")),
    );
    expect(times[0]).toBeGreaterThanOrEqual(48);
    expect(times[1]).toBeGreaterThanOrEqual(48);
    expect(times[0]).not.toBe(times[1]);
    expect(times[2]).toBeNaN();
  });
});

describe("margin piece", () => {
  it("hands its room and its smallest size to the stylesheet", () => {
    const { container, getByText } = render(
      <MarginPiece side="right" anchor="bottom-corner" width={300} height={200}>
        lantern
      </MarginPiece>,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.dataset).toMatchObject({
      side: "right",
      anchor: "bottom-corner",
    });
    expect(root.style.getPropertyValue("--kit-ratio")).toBe("1.5");
    expect(root.style.getPropertyValue("--kit-least")).toBe("0.7");
    expect(getByText("lantern").className).toBe("kit-piece");
  });
});

describe("stylesheets", () => {
  const sheets = {
    baked,
    hanging,
    kit,
    life,
    light,
    margin,
    material,
    particles,
    trim,
  };
  const plain = (css: string) => css.replaceAll(/\/\*[\s\S]*?\*\//g, "");

  it("moves only what the compositor can move alone", () => {
    const moved = Object.values(sheets).flatMap((css) =>
      [...plain(css).matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})*)/g)]
        .flatMap(([, frames]) => [...frames.matchAll(/([\w-]+):/g)])
        .map(([, property]) => property),
    );
    expect(new Set(moved)).toEqual(
      new Set([
        "animation-timing-function",
        "opacity",
        "rotate",
        "transform",
        "translate",
      ]),
    );
  });

  it("starts nothing when the operator asks for reduced motion", () => {
    for (const [name, css] of Object.entries(sheets)) {
      const [still, ...moving] = plain(css).split(
        "@media (prefers-reduced-motion: no-preference) {",
      );
      expect(still, name).not.toMatch(/(^|[\s;{])(animation|transition)\s*:/);
      expect(moving.length, name).toBeLessThanOrEqual(1);
    }
  });

  it("fades a set piece in, because its start comes after its opacity", () => {
    const css = plain(margin);
    expect(css.indexOf("@starting-style")).toBeGreaterThan(
      css.lastIndexOf("opacity: min("),
    );
  });

  it("types the variables that keyframes read, so a frame stays cheap", () => {
    const css = plain(Object.values(sheets).join("\n"));
    const read = [
      ...css.matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})*)/g),
    ].flatMap(([, frames]) =>
      [...frames.matchAll(/var\((--kit-[\w-]+)/g)].map(([, name]) => name),
    );
    const typed = [...css.matchAll(/@property (--[\w-]+) \{/g)].map(
      ([, name]) => name,
    );
    expect(new Set(read)).toEqual(new Set(typed));
  });
});
