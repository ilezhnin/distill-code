import { describe, expect, it } from "vitest";
import { SEASONAL_EVENT_IDS, type SeasonalEventId } from "../..";
import { seasonalThemes } from ".";

/** The files of every theme as text, by path. */
const sources = import.meta.glob<string>("./*/*.{css,ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
});

const filesOf = (id: SeasonalEventId) =>
  Object.entries(sources).filter(([path]) => path.startsWith(`./${id}/`));

const stages = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
] as const;

const winter: readonly SeasonalEventId[] = [
  "winter-wonderland",
  "christmas-and-new-year",
];

/** The first word of every class, keyframe and property a theme names. Classes in
 * a selector may also belong to the app, the runtime, the kit or shared art. */
function prefixes(id: SeasonalEventId) {
  const shared = winter.includes(id)
    ? /^(dark$|seasonal-|kit-|winter-)/
    : /^(dark$|seasonal-|kit-)/;
  const css = filesOf(id)
    .filter(([path]) => path.endsWith(".css"))
    .map(([, text]) => text)
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"[^"]*"/g, '""');
  const names = (pattern: RegExp) =>
    [...css.matchAll(pattern)].map(([, name]) => name);
  return new Set(
    [
      ...names(/\.([a-z][\w-]*)/gi).filter((name) => !shared.test(name)),
      ...names(/@keyframes\s+([\w-]+)/g),
      ...names(/@property\s+--([\w-]+)/g),
    ].map((name) => name.split("-")[0]),
  );
}

it("has one folder for every calendar event", () => {
  const folders = Object.keys(sources).map((path) => path.split("/")[1]);
  expect([...new Set(folders)].sort()).toEqual([...SEASONAL_EVENT_IDS].sort());
  expect(Object.keys(seasonalThemes).sort()).toEqual(
    [...SEASONAL_EVENT_IDS].sort(),
  );
});

describe("the css minifier of the build", () => {
  const sheets = Object.entries(
    import.meta.glob<string>("../**/*.css", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ).map(([path, css]) => [path, css.replace(/\/\*[\s\S]*?\*\//g, "")]);

  it("would drop transform next to translate, rotate or scale", () => {
    const torn = sheets.filter(([, css]) =>
      [...css.matchAll(/\{([^{}]*)\}/g)].some(
        ([, block]) =>
          /(^|[\s;])transform:/.test(block) &&
          /(^|[\s;])(translate|rotate|scale):/.test(block),
      ),
    );
    expect(torn.map(([path]) => path)).toEqual([]);
  });

  it("would read an animation without the name of its keyframes as none", () => {
    const names = new Set(["none", "var(--go)"]);
    for (const [, css] of sheets)
      for (const [, name] of css.matchAll(/@keyframes\s+([\w-]+)/g))
        names.add(name);
    const still = sheets.flatMap(([path, css]) =>
      [...css.matchAll(/[\s;{]animation:([^;}]*)/g)]
        .filter(([, value]) => !value.split(/\s+/).some((it) => names.has(it)))
        .map(([, value]) => `${path}: ${value.trim()}`),
    );
    expect(still).toEqual([]);
  });
});

describe.each(SEASONAL_EVENT_IDS)("%s", (id) => {
  it("uses names no other occasion has", () => {
    const [prefix, ...others] = prefixes(id);
    expect(prefix).toMatch(/^[a-z]+$/);
    expect(others).toEqual([]);
    const owners = SEASONAL_EVENT_IDS.filter((event) =>
      prefixes(event).has(prefix),
    );
    expect(owners).toEqual([id]);
    for (const [path, text] of filesOf(id)) {
      expect(text, path).not.toMatch(/\sid="/);
      expect(text, path).not.toMatch(/from "\.\.\/[^.]/);
    }
  });

  it("has an atmosphere, its ornaments and long scenes in every stage", async () => {
    const { default: theme } = await seasonalThemes[id]();
    for (const stage of stages) {
      const { Atmosphere, ornaments, scenes = [] } = theme(stage);
      expect(Atmosphere, stage).toBeTypeOf("function");
      for (const slot of [
        "sidebar-rim",
        "chat-rim",
        "avatar",
        "toast-rim",
        "toast-emblem",
      ]) {
        expect(ornaments, stage).toHaveProperty(slot, expect.any(Function));
      }
      expect(
        ornaments?.composer ?? ornaments?.["composer-hang"],
        stage,
      ).toBeTypeOf("function");
      expect(scenes.length, stage).toBeGreaterThanOrEqual(
        winter.includes(id) ? 3 : 2,
      );
      expect(new Set(scenes.map((scene) => scene.id)).size).toBe(scenes.length);
      for (const { id: scene, durationMs } of scenes) {
        expect(durationMs, `${stage}/${scene}`).toBeGreaterThanOrEqual(
          [...winter, "halloween", "sakura"].includes(id) ? 10_500 : 10_000,
        );
      }
    }
  });

  it("resolves a stage to the same components every time", async () => {
    const { default: theme } = await seasonalThemes[id]();
    for (const stage of stages) {
      const { Atmosphere, ornaments, scenes } = theme(stage);
      const again = theme(stage);
      expect(again.Atmosphere, stage).toBe(Atmosphere);
      expect(again.scenes, stage).toBe(scenes);
      for (const [slot, Art] of Object.entries(ornaments ?? {})) {
        expect(again.ornaments, stage).toHaveProperty(slot, Art);
      }
    }
  });
});
