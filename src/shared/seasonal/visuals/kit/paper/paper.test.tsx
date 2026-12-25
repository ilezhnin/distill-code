import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import {
  Cast,
  cutting,
  Fold,
  Hanging,
  Lamp,
  Paper,
  type ParticleSprite,
  Sheet,
  star,
} from "../index";

const all = (root: HTMLElement, selector: string) => [
  ...root.querySelectorAll<HTMLElement>(selector),
];
const Star = () => (
  <Paper viewBox="-9 -9 18 18" grain>
    <Cast step={2}>
      <Fold tone="gold" {...star({ r: 8 })} />
      <Sheet tone="berry" d="M0 0H2V2Z" />
    </Cast>
  </Paper>
);

it("gives every piece a light of its own, also when a drawing is used twice", () => {
  const { container } = render(
    <>
      <Star />
      <Star />
    </>,
  );
  const ids = all(container, "[id]").map(({ id }) => id);
  // Two halves, a sheet and the grain.
  expect(ids).toHaveLength(8);
  expect(new Set(ids).size).toBe(8);
  const used = [...container.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map(
    ([, id]) => id,
  );
  expect(new Set(used)).toEqual(new Set(ids));
});

it("lets a loose part follow what it hangs from", () => {
  const { container } = render(
    <Hanging x={20} thread={40}>
      <Hanging x={0} y={30} thread={8}>
        <Star />
      </Hanging>
    </Hanging>,
  );
  const [above, loose] = all(container, ".kit-hanging").map(({ style }) =>
    ["--loop", "--late"].map((name) =>
      Number.parseFloat(style.getPropertyValue(name)),
    ),
  );
  expect(above[0]).toBeGreaterThan(40);
  expect(loose[0]).toBe(above[0]);
  expect(loose[1] - above[1]).toBeCloseTo(0.45, 1);
});

it("draws the back of a cutting from its darker stock", () => {
  const { front, back } = cutting("petal", 8, "M0 0H4V4Z") as Exclude<
    ParticleSprite,
    { type: unknown }
  >;
  expect(render(front).container.innerHTML).toContain("--tone-petal-lit");
  expect(render(back).container.innerHTML).toContain("--tone-petal-back-lit");
});

it("breathes only in the heart of a lamp", () => {
  const { container } = render(
    <Lamp hues={["gold", "coral", "plum", "navy"]} x={90} y={80} reach={300} />,
  );
  expect(all(container, ".kit-beam")).toHaveLength(4);
  const [heart, ...others] = all(container, "[data-pulse]");
  expect(others).toEqual([]);
  expect(all(heart, ".kit-beam")).toHaveLength(2);
});
