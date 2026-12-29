import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../authoring/src/shared/seasonal/visuals/seasonal.css";
import patrick from "../../../authoring/src/shared/seasonal/visuals/themes/saint-patrick";
import sakura from "../../../authoring/src/shared/seasonal/visuals/themes/sakura";
import spring from "../../../authoring/src/shared/seasonal/visuals/themes/spring-festival";
import summer from "../../../authoring/src/shared/seasonal/visuals/themes/summer-solstice";

const themes = {
  "saint-patrick": patrick,
  sakura,
  "spring-festival": spring,
  "summer-solstice": summer,
};
type Box = { id: string; slot: string; width: number; height: number };
export function render(
  id: keyof typeof themes,
  boxes: Box[] | null,
  combined = false,
) {
  const { Atmosphere, ornaments, scenes } = themes[id]("celebration");
  if (!Atmosphere || !ornaments || !scenes) throw Error(id);
  const Composer = ornaments.composer;
  if (!Composer) throw Error("Missing composer");
  const root = createRoot(document.body);
  flushSync(() =>
    root.render(
      boxes ? (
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
          {boxes.map(({ id, slot, width, height }) => {
            const Art = ornaments[slot as keyof typeof ornaments];
            if (!Art) throw Error(slot);
            return (
              <div
                key={id}
                style={{
                  width: width + 24,
                  containerName: "seasonal-chat",
                  containerType: "inline-size",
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
      ) : (
        scenes.map(({ id, Art, durationMs }) => {
          const scene = (
            <div
              id={id}
              key={id}
              className="seasonal-scene"
              style={
                {
                  "--seasonal-scene-duration": `${durationMs}ms`,
                } as CSSProperties
              }
            >
              <Art intensity={1} />
            </div>
          );
          if (!combined) return scene;
          return (
            <div
              key={id}
              data-seasonal-slot="composer"
              style={{ position: "relative", height: 34 }}
            >
              <span
                className="seasonal-surface-art"
                style={{ position: "absolute", inset: "auto 0 0", height: 9 }}
              >
                <Composer intensity={1} />
              </span>
              {scene}
            </div>
          );
        })
      ),
    ),
  );
  return {
    slots: Object.keys(ornaments),
    scenes: scenes.map(({ id, durationMs }) => ({ id, durationMs })),
  };
}
