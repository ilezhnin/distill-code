import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SEASONAL_EVENT_IDS, type SeasonalStage } from "../../../calendar";
import type { SeasonalVisuals } from "../../theme";
import { seasonalThemes } from "../../themes";

const sheets = import.meta.glob<string>(
  ["../../themes/*/*.css", "../../shared/*.css"],
  { query: "?raw", import: "default", eager: true },
);

const stages: readonly SeasonalStage[] = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
];

/** The colours that a stylesheet sets, for each scheme. */
function palette(files: readonly string[]) {
  const light = new Set<string>();
  const dark = new Set<string>();
  const css = files.join("\n").replaceAll(/\/\*[\s\S]*?\*\//g, "");
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const [, name] of body.matchAll(/(--[\w-]+)\s*:/g)) {
      (/dark/.test(selector) ? dark : light).add(name);
    }
  }
  return { light, dark };
}

/** Everything one stage puts on the screen. */
const drawn = ({ Atmosphere, ornaments, scenes = [] }: SeasonalVisuals) => (
  <>
    {Atmosphere && (
      <>
        <Atmosphere intensity={1} placement="shell" />
        <Atmosphere intensity={1} placement="chat" />
      </>
    )}
    {Object.entries(ornaments ?? {}).map(([slot, Art]) => (
      <Art key={slot} intensity={1} />
    ))}
    {scenes.map(({ id, Art }) => (
      <Art key={id} intensity={1} />
    ))}
  </>
);

const paper = /^--(tone-|ink$|glow$)/;
const firstWord = (name: string) => name.split("-")[2];

/** Only these two load the stylesheets in shared/. */
const winter = ["winter-wonderland", "christmas-and-new-year"];

describe.each(SEASONAL_EVENT_IDS)("the paper of %s", (event) => {
  const folders = winter.includes(event) ? [event, "shared"] : [event];
  const { light, dark } = palette(
    Object.entries(sheets)
      .filter(([path]) => folders.includes(path.split("/").at(-2) ?? ""))
      .map(([, css]) => css),
  );

  it("has a colour for every tone it is cut from, in both schemes", async () => {
    const { default: theme } = await seasonalThemes[event]();
    const markup = new Set(
      [...new Set(stages.map(theme))].map((visuals) =>
        renderToStaticMarkup(drawn(visuals)),
      ),
    );
    const used = new Set(
      [...markup].flatMap((text) => [
        ...[...text.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name),
        ...(text.includes("kit-cast") ? ["--ink"] : []),
      ]),
    );
    const tones = [...used].filter((name) => paper.test(name));
    expect(tones.filter((name) => !light.has(name))).toEqual([]);
    expect(tones.filter((name) => !dark.has(name))).toEqual([]);
    // A lamp whose colour is missing would only be gone.
    const inline = [...markup].flatMap((text) =>
      [...text.matchAll(/(--[\w-]+):/g)].map(([, name]) => name),
    );
    const set = new Set([...light, ...dark, ...inline]);
    const words = new Set([...light].map(firstWord));
    expect(
      [...used].filter((name) => words.has(firstWord(name)) && !set.has(name)),
    ).toEqual([]);
  });
});
