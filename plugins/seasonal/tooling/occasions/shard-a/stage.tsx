import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../authoring/src/shared/seasonal/visuals/seasonal.css";
import type { SeasonalSlot } from "../../../authoring/src/shared/seasonal/visuals/theme";
import april from "../../../authoring/src/shared/seasonal/visuals/themes/april-fools";
import cosmos from "../../../authoring/src/shared/seasonal/visuals/themes/cosmonautics-day";
import earth from "../../../authoring/src/shared/seasonal/visuals/themes/earth-day";
import easter from "../../../authoring/src/shared/seasonal/visuals/themes/easter";

const themes = {
  "april-fools": april,
  "cosmonautics-day": cosmos,
  "earth-day": earth,
  easter,
};
interface Box {
  id: string;
  slot: SeasonalSlot;
  width: number;
  height: number;
  panel?: number;
}
export function draw(
  id: keyof typeof themes,
  mode: "scenes" | "art" | "combined",
  boxes: Box[],
) {
  const { Atmosphere, ornaments, scenes } = themes[id]("celebration");
  if (!Atmosphere || !ornaments || !scenes) throw Error("Incomplete source");
  const Composer = ornaments.composer;
  if (!Composer) throw Error("Missing composer");
  // Mount each reference separately so every SVG paint server has its own id.
  const samples = [
    [748, 0.24, 1209],
    [560, 0.52, 604],
    [322, 0.72, 366],
    [240, 0.9, 284],
    [748, 0.52, 1210],
    [360, 0.52, 0],
  ];
  flushSync(() =>
    createRoot(document.body).render(
      mode !== "art" ? (
        scenes.flatMap(({ id: scene, Art, durationMs }) =>
          (mode === "combined"
            ? samples.map((_, i) => `${scene}-${i}`)
            : [scene]
          ).map((id) => (
            <div key={id} data-reference={mode === "combined" || undefined}>
              {mode === "combined" && (
                <div id={`${id}-trim`} className="seasonal-surface-art">
                  <Composer intensity={1} />
                </div>
              )}
              <div
                id={id}
                className="seasonal-scene"
                style={
                  {
                    "--seasonal-scene-duration": `${durationMs}ms`,
                  } as CSSProperties
                }
              >
                <Art intensity={1} />
              </div>
            </div>
          )),
        )
      ) : (
        <>
          <section id="home" data-seasonal-shell="home">
            <Atmosphere placement="shell" intensity={1} />
          </section>
          <section id="chat" data-seasonal-chat-atmosphere="">
            <Atmosphere placement="chat" intensity={1} />
          </section>
          <section id="strip" data-seasonal-shell="chat">
            <Atmosphere placement="shell" intensity={1} />
          </section>
          {boxes.map(({ slot, id, width, height, panel }) => {
            const Art = ornaments[slot];
            if (!Art) throw Error(slot);
            return (
              <div
                key={id}
                style={{
                  width: panel ?? width,
                  container: "seasonal-chat / inline-size",
                }}
              >
                <div
                  id={id}
                  data-seasonal-slot={slot}
                  style={{ position: "relative", width, height }}
                >
                  <Art intensity={1} />
                </div>
              </div>
            );
          })}
        </>
      ),
    ),
  );
  for (const a of document.getAnimations()) {
    a.pause();
    a.currentTime = 0;
  }
  return {
    samples,
    slots: Object.keys(ornaments),
    scenes: scenes.map(({ id, durationMs }) => ({ id, durationMs })),
  };
}
