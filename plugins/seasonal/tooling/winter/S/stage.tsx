import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../authoring/src/shared/seasonal/visuals/seasonal.css";
import type {
  SeasonalScene,
  SeasonalStage,
} from "../../../authoring/src/shared/seasonal/visuals/theme";
import theme from "../../../authoring/src/shared/seasonal/visuals/themes/christmas-and-new-year";

const stages: SeasonalStage[] = [
  "ambient",
  "buildup",
  "celebration",
  "new-year-countdown",
  "new-year",
  "afterglow",
];

export function draw(intensity: number) {
  const cast = new Map<string, SeasonalScene>();
  const order = stages.map((stage) => {
    const scenes = theme(stage).scenes;
    if (!scenes?.length) throw Error(`Missing scenes for ${stage}`);
    for (const scene of scenes) {
      if (cast.has(scene.id) && cast.get(scene.id) !== scene)
        throw Error(`Conflicting scenes for ${scene.id}`);
      cast.set(scene.id, scene);
    }
    return [stage, scenes.map(({ id }) => id)];
  });
  flushSync(() =>
    createRoot(document.body).render(
      [...cast.values()].map(({ id, Art, durationMs }) => (
        <div
          key={id}
          id={id}
          className="seasonal-scene"
          style={
            { "--seasonal-scene-duration": `${durationMs}ms` } as CSSProperties
          }
        >
          <Art intensity={intensity} />
        </div>
      )),
    ),
  );
  for (const a of document.getAnimations()) {
    a.pause();
    a.currentTime = 0;
  }
  return {
    stages: Object.fromEntries(order),
    scenes: [...cast.values()].map(({ id, durationMs }) => ({
      id,
      durationMs,
    })),
  };
}
