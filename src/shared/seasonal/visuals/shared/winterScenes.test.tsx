import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { winterScenes } from "./winterScenes";

it("plays the three scenes behind the wing of the occasion", () => {
  const scenes = winterScenes(() => <i data-testid="wing" />);
  expect(scenes.map(({ id }) => id)).toEqual([
    "snowman-build",
    "bullfinch",
    "fox-pounce",
  ]);
  for (const { Art } of scenes) {
    const { queryAllByTestId, unmount } = render(<Art intensity={0.5} />);
    expect(queryAllByTestId("wing")).toHaveLength(1);
    unmount();
  }
});
