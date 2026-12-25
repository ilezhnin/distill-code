import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { SeasonalEventId } from "..";
import type { SeasonalVisuals, SeasonalVisualTheme } from "./theme";

interface PendingImport {
  id: SeasonalEventId;
  resolve: (module: { default: SeasonalVisualTheme }) => void;
  reject: (error: Error) => void;
}

/** Every import the loader started. The test decides when and how it ends. */
const { imports, reportRendererError } = vi.hoisted(() => ({
  imports: [] as PendingImport[],
  reportRendererError: vi.fn(),
}));

vi.mock("@/app/lib/rendererDiagnostics", () => ({ reportRendererError }));
vi.mock("./themes", () => {
  const start = (id: SeasonalEventId) => () =>
    new Promise((resolve, reject) => imports.push({ id, resolve, reject }));
  return {
    seasonalThemes: {
      valentines: start("valentines"),
      sakura: start("sakura"),
      halloween: start("halloween"),
    },
  };
});

const art: Readonly<Record<string, SeasonalVisuals>> = {
  valentines: {},
  sakura: {},
  halloween: {},
};

/** Ends the import that started at this position. */
async function arrive(position: number) {
  const { id, resolve } = imports[position];
  await act(async () => resolve({ default: () => art[id] }));
}

/** A new app start with these preferences in storage. */
async function startApp(manualEvent?: SeasonalEventId) {
  vi.resetModules();
  const { updateSeasonalPreferences } = await import("..");
  const choose = (next: SeasonalEventId | undefined) =>
    updateSeasonalPreferences(
      next ? { mode: "manual", manualEvent: next } : { mode: "off" },
    );
  choose(manualEvent);
  const { launchLook, useSeasonalLook } = await import("./themeLoader");
  return {
    launchLook,
    choose: (next?: SeasonalEventId) => act(async () => choose(next)),
    /** One surface of the app, or a toast, and the art it drew each time. */
    mount() {
      const drawn: (SeasonalVisuals | undefined)[] = [];
      renderHook(() => drawn.push(useSeasonalLook().visuals));
      return drawn;
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  imports.length = 0;
  reportRendererError.mockClear();
});

it("starts loading with the app and has the art for the first paint", async () => {
  const app = await startApp("valentines");
  expect(imports.map(({ id }) => id)).toEqual(["valentines"]);
  await arrive(0);
  expect(app.mount()[0]).toBe(art.valentines);
});

it("tells the start of the app when the art is there, has failed or is not wanted", async () => {
  const settled = async (look: Promise<unknown>) => {
    let done = false;
    void look.then(() => {
      done = true;
    });
    await act(async () => {});
    return done;
  };
  const { launchLook } = await startApp("valentines");
  expect(await settled(launchLook)).toBe(false);
  await arrive(0);
  expect(await settled(launchLook)).toBe(true);

  const failing = await startApp("sakura");
  await act(async () => imports[1].reject(new Error("No such chunk")));
  expect(await settled(failing.launchLook)).toBe(true);

  const undecorated = await startApp();
  expect(await settled(undecorated.launchLook)).toBe(true);
});

it("draws nothing until the art is there", async () => {
  const app = await startApp("valentines");
  const drawn = app.mount();
  expect(drawn.at(-1)).toBeUndefined();
  await arrive(0);
  expect(drawn.at(-1)).toBe(art.valentines);
});

it("loads nothing while the themes are off", async () => {
  const app = await startApp();
  app.mount();
  expect(imports).toEqual([]);
});

it("loads an occasion once for the app and its toasts and keeps it", async () => {
  const app = await startApp("valentines");
  const shell = app.mount();
  const toast = app.mount();
  await arrive(0);
  expect(toast.at(-1)).toBe(shell.at(-1));

  await app.choose("sakura");
  await arrive(1);
  expect(shell.at(-1)).toBe(art.sakura);
  await app.choose("valentines");
  expect(shell.at(-1)).toBe(art.valentines);
  await app.choose();
  expect(shell.at(-1)).toBeUndefined();
  await app.choose("sakura");
  expect(toast.at(-1)).toBe(art.sakura);
  expect(imports).toHaveLength(2);
});

it("keeps the old art until the new art is there", async () => {
  const app = await startApp("valentines");
  const drawn = app.mount();
  await arrive(0);
  await app.choose("sakura");
  expect(drawn.at(-1)).toBe(art.valentines);
  await arrive(1);
  expect(drawn.at(-1)).toBe(art.sakura);
});

it("shows the last choice, whatever arrives last", async () => {
  const app = await startApp("valentines");
  const drawn = app.mount();
  await app.choose("sakura");
  await app.choose("halloween");
  await arrive(2);
  expect(drawn.at(-1)).toBe(art.halloween);
  await arrive(0);
  await arrive(1);
  expect(drawn.at(-1)).toBe(art.halloween);
  expect(drawn).not.toContain(art.valentines);
  expect(drawn).not.toContain(art.sakura);
});

it("reports a failed import once and goes on without that occasion", async () => {
  const app = await startApp("sakura");
  const drawn = app.mount();
  await arrive(0);
  await app.choose("valentines");
  const error = new Error("No such chunk");
  await act(async () => imports[1].reject(error));
  expect(reportRendererError).toHaveBeenCalledExactlyOnceWith(
    "seasonal_theme_load_failed",
    error,
    { occasion: "valentines" },
  );
  expect(drawn.at(-1)).toBeUndefined();

  await app.choose("sakura");
  expect(drawn.at(-1)).toBe(art.sakura);
  // A second import would bring the art without its stylesheet.
  await app.choose("valentines");
  expect(drawn.at(-1)).toBeUndefined();
  expect(imports).toHaveLength(2);
});
