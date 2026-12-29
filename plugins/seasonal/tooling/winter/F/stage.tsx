import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../authoring/src/shared/seasonal/visuals/seasonal.css";
import type { SeasonalStage } from "../../../authoring/src/shared/seasonal/visuals/theme";
import { atmospheres } from "../../../authoring/src/shared/seasonal/visuals/themes/christmas-and-new-year/atmosphere";
import "../../../authoring/src/shared/seasonal/visuals/themes/christmas-and-new-year/theme.css";

const root = createRoot(document.body);

// Size the source independently of the browser viewport and of the atlas.
export function resize({
  view,
  width,
  height,
  sidebarWidth,
  sidebarHeight = 0,
  queue = false,
}: {
  view: "home" | "chat" | "strip";
  width: number;
  height: number;
  sidebarWidth: number;
  sidebarHeight?: number;
  queue?: boolean;
}) {
  const surface = document.getElementById(view);
  if (!surface) throw Error("Missing winter surface");
  for (const el of document.querySelectorAll("main > section")) {
    el.toggleAttribute("hidden", el !== surface);
  }
  surface.style.width = `${width}px`;
  surface.style.height = `${height}px`;
  surface.style.setProperty("--app-sidebar-outer-width", `${sidebarWidth}px`);
  surface.style.setProperty("--app-sidebar-outer-height", `${sidebarHeight}px`);
  surface.toggleAttribute("data-seasonal-queue", queue);
}

export function draw(stage: SeasonalStage, palette: string, intensity: number) {
  const Art = atmospheres[stage];
  if (!Art) throw Error("Unknown winter atmosphere");
  document.documentElement.dataset.theme = palette;
  document.body.style.setProperty("--seasonal-intensity", String(intensity));
  flushSync(() =>
    root.render(
      <main key={stage}>
        <section id="home" data-seasonal-shell="home">
          <Art placement="shell" intensity={intensity} />
        </section>
        <section id="chat" data-seasonal-chat-atmosphere="">
          <Art placement="chat" intensity={intensity} />
        </section>
        <section id="strip" data-seasonal-shell="chat">
          <Art placement="shell" intensity={intensity} />
        </section>
      </main>,
    ),
  );
}
