import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import christmasAndNewYear from "../themes/christmas-and-new-year";
import winterWonderland from "../themes/winter-wonderland";

const winterStates = [
  ["wonderland", winterWonderland("ambient")],
  ...(
    [
      "ambient",
      "buildup",
      "celebration",
      "new-year-countdown",
      "new-year",
      "afterglow",
    ] as const
  ).map((stage) => [stage, christmasAndNewYear(stage)] as const),
] as const;

it("gives winter and Christmas their own objects on both rims and in the chat", () => {
  const occasions = [
    winterWonderland("ambient"),
    christmasAndNewYear("celebration"),
  ];
  for (const slot of ["sidebar-rim", "chat-rim", "chat-hang"] as const) {
    const drawings = occasions.map(({ ornaments }) => {
      const Art = ornaments?.[slot];
      if (!Art) throw new Error(`Nothing is drawn on ${slot}`);
      const { container, unmount } = render(<Art intensity={0.5} />);
      const shapes = [...container.querySelectorAll("[d], circle, text")]
        .map((shape) => shape.getAttribute("d") ?? shape.outerHTML)
        .join();
      unmount();
      return shapes;
    });
    expect(new Set(drawings).size).toBe(occasions.length);
  }
});

it.each(
  winterStates,
)("keeps festive scenes out of %s unless it is Christmas", (state, {
  scenes = [],
}) => {
  const festive = scenes.some(({ id }) =>
    ["sleigh-delivery", "midnight-clock"].includes(id),
  );
  expect(festive).toBe(state !== "wonderland");
});
