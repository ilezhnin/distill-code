import { render } from "@testing-library/react";
import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { SEASONAL_EVENT_IDS } from "../..";
import type { SeasonalStage } from "../../calendar";
import type { SeasonalVisuals } from "../theme";
import { seasonalThemes } from "../themes";
import baked from "./baked.css?raw";
import { Smoke } from "./index";

/** What of the kit's living parts goes wrong only in the place where an occasion puts
 * it. All occasions are checked, so a new one needs no test of its own. */
const STAGES: readonly SeasonalStage[] = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
];

/** How many px a slot shows above its edge, as in seasonal.css. */
const ROOM = {
  "sidebar-rim": 18,
  "chat-rim": 18,
  composer: 25,
  "toast-rim": 8,
} as const;

const number = (node: HTMLElement, name: string) =>
  Number.parseFloat(node.style.getPropertyValue(name));

/** Every place of the clouds of a plume while they can be seen, their end included: the
 * way up in shares of the rise, and the size. A gust leans smoke but never lifts it. */
const whiffs = [1, 2, 3].map((order) =>
  [
    ...(
      new RegExp(`@keyframes kit-puff-${order} .*`).exec(baked)?.[0] ?? ""
    ).matchAll(/translate\(\S+ (-?\d+)%\) scale\(([\d.]+)\);/g),
  ].map(([, up, scale]) => [Number(up) / 1000, Number(scale)] as const),
);

/** The highest point that a plume ever reaches, in px of its box. */
function topOf(smoke: HTMLElement) {
  const clouds = [...smoke.querySelectorAll<SVGElement>(".kit-puff > svg")];
  expect(clouds).toHaveLength(whiffs.length);
  return Math.min(
    ...clouds.flatMap((cloud, order) => {
      const top = Number(cloud.getAttribute("viewBox")?.split(" ")[1]);
      return whiffs[order].map(
        ([up, scale]) =>
          number(smoke, "--y") + number(smoke, "--rise") * up + top * scale,
      );
    }),
  );
}
const smokesIn = (root: ParentNode) => [
  ...root.querySelectorAll<HTMLElement>(".kit-smoke"),
];

/** Everything that is on the page in one stage, in a chat. */
function draw({ Atmosphere, ornaments = {} }: SeasonalVisuals) {
  return render(
    <>
      {Atmosphere && <Atmosphere intensity={1} placement="chat" />}
      {Object.entries(ornaments).map(([slot, Art]) => (
        <span key={slot} data-seasonal-slot={slot}>
          {createElement(Art, { intensity: 1 })}
        </span>
      ))}
    </>,
  );
}

it("knows when smoke does not fit", () => {
  const { container } = render(
    <Smoke x={57.6} y={-14.4} rise={2} drift={17} size={2.4} />,
  );
  // This is the wisp that the sidebar's rim once cut off.
  expect(topOf(smokesIn(container)[0])).toBeLessThan(1 - ROOM["sidebar-rim"]);
});

/** To draw an occasion takes a second, so only those that have such parts are drawn. */
const sources = Object.entries(
  import.meta.glob<string>("../themes/*/*.tsx", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);
const living = SEASONAL_EVENT_IDS.filter((id) =>
  sources.some(
    ([path, text]) =>
      path.includes(`/${id}/`) &&
      /import \{[^}]*\b(Smoke|Flame|Firelight)\b[^}]*\} from "\.\.\/\.\.\/kit"/.test(
        text,
      ),
  ),
);

it("finds the occasions with living parts", () => {
  expect(living).toContain("christmas-and-new-year");
  expect(living).toContain("winter-wonderland");
});

describe.each(living)("%s", (id) => {
  it("keeps all smoke a px inside its slot, and lets no neighbours burn in step", async () => {
    const theme = (await seasonalThemes[id]()).default;
    for (const stage of STAGES) {
      const { container, unmount } = draw(theme(stage));
      for (const [slot, room] of Object.entries(ROOM)) {
        const place = container.querySelector(`[data-seasonal-slot="${slot}"]`);
        for (const smoke of place ? smokesIn(place) : [])
          expect(topOf(smoke), `${stage}, ${slot}`).toBeGreaterThanOrEqual(
            1 - room,
          );
      }
      // One set piece or one slot is what somebody sees at a glance.
      const places = container.querySelectorAll(
        ".kit-margin, [data-seasonal-slot]",
      );
      for (const place of places)
        for (const kind of [".kit-flame", '[data-of="room"]', ".kit-smoke"]) {
          const paces = [...place.querySelectorAll<HTMLElement>(kind)].map(
            (node) => `${number(node, "--time")}/${number(node, "--late")}`,
          );
          // Two that share a pace need another `name` or `room` for one of them.
          const twice = paces.filter((pace, at) => paces.indexOf(pace) !== at);
          expect(twice, `${stage}, ${kind} in step`).toEqual([]);
        }
      unmount();
    }
  });
});
