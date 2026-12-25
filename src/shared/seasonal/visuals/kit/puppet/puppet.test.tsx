import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SEASONAL_EVENT_IDS, type SeasonalStage } from "../../../calendar";
import type { SeasonalArtProps } from "../../theme";
import { seasonalThemes } from "../../themes";
import { Cut, Ledge, Part } from "./puppet";

const sheets = import.meta.glob<string>(
  ["../../themes/*/*.css", "../../shared/*.css"],
  { query: "?raw", import: "default", eager: true },
);

/** The css that scripts/seasonal-scenes compiled, scene by scene. */
const scores = Object.values(sheets)
  .filter((css) =>
    css.startsWith("/* Generated from scripts/seasonal-scenes/scores/"),
  )
  .flatMap((css) => css.split(/^\/\* [\w-]+: [\w-]+\.mjs \*\/$/m).slice(1))
  .map((block) => ({
    block,
    parts: new Set(
      [...block.matchAll(/^\.([\w-]+) \{/gm)].map(([, name]) => name),
    ),
  }));

const stages: readonly SeasonalStage[] = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
];

const partsOf = (root: HTMLElement) =>
  [...root.querySelectorAll(".kit-part")].map((part) =>
    [...part.classList].filter((name) => name !== "kit-part").join(" "),
  );

describe("the rig", () => {
  it("pins the parts of a puppet to each other", () => {
    const { container } = render(
      <Ledge intensity={0.5}>
        <Part className="body">
          <Cut>
            <path d="M0 0h1" />
          </Cut>
          <Part className="head">
            <Cut unit={0.5}>
              <path d="M0 0h2" />
            </Cut>
          </Part>
        </Part>
      </Ledge>,
    );
    expect(partsOf(container)).toEqual(["body", "head"]);
    expect(container.querySelector(".body > .head > svg")).toBeTruthy();
    expect(container.querySelector(".kit-ledge-wing")).toBeNull();
  });

  it("draws the wing of an occasion after the puppets, as strong as they are", () => {
    const Wing = ({ intensity }: SeasonalArtProps) => <i>{intensity}</i>;
    const { container } = render(
      <Ledge front={Wing} intensity={0.7}>
        <Part className="body">{null}</Part>
      </Ledge>,
    );
    const [ledge, wing] = container.children;
    expect(ledge.className).toBe("kit-ledge");
    expect(wing.className).toBe("kit-ledge-wing");
    expect(wing.textContent).toBe("0.7");
  });
});

describe.each(SEASONAL_EVENT_IDS)("the puppets of %s", (event) => {
  it("have all the parts that their score moves, for as long as the scene lasts", async () => {
    const { default: theme } = await seasonalThemes[event]();
    const scenes = new Map(
      stages.flatMap((stage) =>
        (theme(stage).scenes ?? []).map((scene) => [scene.id, scene]),
      ),
    );
    for (const { id, durationMs, Art } of scenes.values()) {
      const { container, unmount } = render(<Art intensity={0.5} />);
      const drawn = new Set(partsOf(container));
      unmount();
      if (!drawn.size) continue;
      const [score, another] = scores.filter(({ parts }) =>
        [...drawn].some((name) => parts.has(name)),
      );
      expect(score, `${id} has no score`).toBeDefined();
      expect(another, `${id} has two scores`).toBeUndefined();
      // The other way round is fine: a part that rests at 0 0 needs no css.
      const missing = [...score.parts].filter((name) => !drawn.has(name));
      expect(missing, `${id} does not draw all its parts`).toEqual([]);

      const lengths = score.block.matchAll(
        / ([\d.]+)s [\w-]+(?:\([^)]*\))? both/g,
      );
      expect(
        [...new Set([...lengths].map(([, seconds]) => +seconds))],
        id,
      ).toEqual([durationMs / 1000]);
      const moved = [...score.block.matchAll(/% \{ ([\w-]+):/g)].map(
        ([, property]) => property,
      );
      // The compositor moves these alone, without a style or a layout.
      expect([...new Set(moved)].join(" "), id).toMatch(
        /^((translate|rotate|scale|transform|opacity) ?)+$/,
      );
    }
  });
});
