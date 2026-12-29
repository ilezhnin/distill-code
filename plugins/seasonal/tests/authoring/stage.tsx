import type { CSSProperties } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../authoring/src/shared/seasonal/visuals/seasonal.css";
import type {
  SeasonalSlot,
  SeasonalStage,
} from "../../authoring/src/shared/seasonal/visuals/theme";
import theme from "../../authoring/src/shared/seasonal/visuals/themes/christmas-and-new-year";

const slots = [
  ["sidebar-rim", 430, 9],
  ["chat-rim", 1050, 9],
  ["chat-hang", 1050, 17],
  ["composer", 550, 9],
  ["avatar", 36, 36],
  ["toast-card", 356, 74],
  ["toast-rim", 128, 9],
  ["toast-emblem", 28, 28],
] as const satisfies readonly [SeasonalSlot, number, number][];

const root = createRoot(document.body);

export function draw(stage: SeasonalStage, palette: string) {
  document.documentElement.dataset.theme = palette;
  const { Atmosphere, ornaments, scenes } = theme(stage);
  if (!Atmosphere || !ornaments || !scenes) throw Error("Incomplete stage");
  flushSync(() =>
    root.render(
      <main key={stage}>
        <section data-seasonal-shell="chat" style={{ width: 430, height: 170 }}>
          <Atmosphere placement="shell" intensity={1} />
        </section>
        <section
          data-seasonal-chat-atmosphere=""
          style={{ width: 1660, height: 460 }}
        >
          <Atmosphere placement="chat" intensity={1} />
        </section>
        {slots.map(([slot, width, height]) => {
          const Art = ornaments[slot];
          if (!Art) throw Error(`Missing ${slot}`);
          return (
            <section
              key={slot}
              data-seasonal-slot={slot}
              style={{ width, height }}
            >
              <Art intensity={1} />
            </section>
          );
        })}
        {scenes.map(({ id, durationMs, Art }) => (
          <section
            key={id}
            id={id}
            className="seasonal-scene"
            style={
              {
                width: 360,
                height: 34,
                "--seasonal-scene-duration": `${durationMs}ms`,
              } as CSSProperties
            }
          >
            <Art intensity={1} />
          </section>
        ))}
      </main>,
    ),
  );
  for (const animation of document.getAnimations()) {
    animation.pause();
    animation.currentTime = 6200;
  }
}
