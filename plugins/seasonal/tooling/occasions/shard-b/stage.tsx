import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../authoring/src/shared/seasonal/visuals/seasonal.css";
import type { SeasonalSlot } from "../../../authoring/src/shared/seasonal/visuals/theme";
import anniversary from "../../../authoring/src/shared/seasonal/visuals/themes/flock-anniversary";
import lantern from "../../../authoring/src/shared/seasonal/visuals/themes/flock-lantern-festival";
import friday from "../../../authoring/src/shared/seasonal/visuals/themes/friday-the-13th";
import halloween from "../../../authoring/src/shared/seasonal/visuals/themes/halloween";

const themes = {
  "flock-anniversary": anniversary,
  "flock-lantern-festival": lantern,
  "friday-the-13th": friday,
  halloween,
};
type Box = { slot: SeasonalSlot; width: number; height: number; id: string };
export function draw(id: keyof typeof themes, boxes: Box[], intensity: number) {
  const { Atmosphere, ornaments, scenes } = themes[id]("celebration");
  if (!Atmosphere || !ornaments || !scenes) throw Error(id);
  document.body.style.setProperty("--seasonal-intensity", String(intensity));
  const root = createRoot(document.body);
  flushSync(() =>
    root.render(
      <>
        <section id="home" data-seasonal-shell="home">
          <Atmosphere placement="shell" intensity={intensity} />
        </section>
        <section
          className="seasonal-chat-stage"
          id="chat"
          data-seasonal-chat-atmosphere=""
        >
          <Atmosphere placement="chat" intensity={intensity} />
        </section>
        <section id="strip" data-seasonal-shell="chat">
          <Atmosphere placement="shell" intensity={intensity} />
        </section>
        {boxes.map(({ slot, width, height, id }) => {
          const Art = ornaments[slot];
          if (!Art) throw Error(slot);
          return (
            <div
              key={id}
              id={id}
              data-seasonal-slot={slot}
              style={{ position: "relative", width, height }}
            >
              <Art intensity={intensity} />
            </div>
          );
        })}
        {scenes.map(({ Art, id, durationMs }) => (
          <div
            key={id}
            id={id}
            className="seasonal-scene"
            style={
              {
                "--seasonal-scene-duration": `${durationMs}ms`,
              } as CSSProperties
            }
          >
            <Art intensity={intensity} />
          </div>
        ))}
      </>,
    ),
  );
  return {
    slots: Object.keys(ornaments),
    scenes: scenes.map(({ id, durationMs }) => ({ id, durationMs })),
  };
}
