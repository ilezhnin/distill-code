import type { ComponentType } from "react";
import type { SeasonalStage } from "../calendar";

/*
 * The contract for an occasion's art. themes/themes.test.ts checks it.
 *
 * Files. An occasion is one folder and one lazy chunk, themes/<event-id>/:
 * index.tsx default-exports its SeasonalVisualTheme, theme.css has its styles,
 * atmosphere.tsx the art behind the app and scenes.tsx its rare scenes. scenes.css
 * and loops.css are compiled, scripts/seasonal-scenes/README.md says how. A folder
 * imports from kit/ and shared/, never from another occasion. shared/ has the scenes
 * that both winter occasions play.
 *
 * Names. During a hand-over two occasions are on the page. Every class, keyframe
 * and @property of an occasion starts with its own prefix. SVG ids come from
 * useId(), because one slot can be on the page several times.
 *
 * Motion. Use CSS keyframes. The runtime pauses them while the window is hidden
 * and takes every animation and transition away for reduced motion. What is left
 * without them must be the finished still picture.
 *
 * Fades. The runtime fades art when its component changes, so components are
 * module constants. One that several stages share stays without a fade.
 *
 * Hooks for theme.css. Style your art with them, not the slot: seasonal.css owns
 * its place and size.
 *   --seasonal-intensity              above 0, at most 1, the same as the prop
 *   [data-seasonal-shell="home"]      shell atmosphere, free around Home's column
 *   [data-seasonal-shell="page"]      shell atmosphere under the text of a page
 *   [data-seasonal-shell="chat"]      shell atmosphere, covered by a chat panel
 *   [data-seasonal-chat-atmosphere]   chat atmosphere
 *   [data-seasonal-slot="<slot>"]     ornament
 * The shell's value changes at once. Give a piece for Home only an opacity
 * transition of its own. Below the top bar all shell art fades in over 56 px.
 */

/** Where an ornament goes. Sizes are CSS px, and all beyond them is clipped. */
export type SeasonalSlot =
  /**
   * A rim's box is 9 high and 24 narrower than its panel. The panel's top edge is
   * at y=8: art stands there and also fills the last row. It may rise out of the
   * box to y=-10, which is 18 above the edge. Nothing else is drawn there, and the
   * buttons of the top bar end 6 higher. A toast stands in front of the end of the
   * chat rim, up to y=-1, so its last 390 stay free of trim.
   */
  | "sidebar-rim"
  | "chat-rim"
  /** 17 high, down from the chat panel's top edge. The transcript starts below
   * it. A panel lower than 360 leaves it out. */
  | "chat-hang"
  /** The same box on the composer's top edge. Trim may rise to 25 above it. A panel
   * lower than 360 leaves it out. */
  | "composer"
  /** 9 high, down from the composer's top edge, above its text. */
  | "composer-hang"
  /** The avatar with its corner radius: 36 by 36 beside a message, 160 by 160 in
   * an empty chat, so the art scales. Keep the centre clear. */
  | "avatar"
  /** The whole toast, 356 by about 74, with its border and corner radius. It is
   * behind the text: a tint, a line on the 1 px border. */
  | "toast-card"
  /** 9 high, standing on the toast's top edge. */
  | "toast-rim"
  /** 28 by 28, with 9 of air before the toast's text. */
  | "toast-emblem";

export interface SeasonalArtProps {
  readonly intensity: number;
}

export interface SeasonalAtmosphereProps extends SeasonalArtProps {
  /** "shell" is behind the whole app. "chat" lies under the chat's panel and is as
   * large, in a size container named seasonal-chat. An open chat has both. */
  readonly placement: "shell" | "chat";
}

/** A scene plays above the left end of the composer's top edge, in a box 34 high
 * and 240 to 360 wide. The runtime fades it in over the first 4 % of its time and
 * out from 95 % to 99 %. It never plays with reduced motion. */
export interface SeasonalScene {
  /** Keep it when you redraw a scene. runtime.test.tsx pins the ids. */
  readonly id: string;
  /** 10 000 or more. CSS has it as --seasonal-scene-duration. */
  readonly durationMs: number;
  readonly Art: ComponentType<SeasonalArtProps>;
}

/** Every occasion has an atmosphere for both placements, two scenes or more and
 * an ornament for each slot. Only chat-hang and toast-card may stay empty, and one
 * of the two composer slots. */
export interface SeasonalVisuals {
  readonly Atmosphere?: ComponentType<SeasonalAtmosphereProps>;
  readonly ornaments?: Readonly<
    Partial<Record<SeasonalSlot, ComponentType<SeasonalArtProps>>>
  >;
  readonly scenes?: readonly SeasonalScene[];
}

export type SeasonalVisualTheme = (stage: SeasonalStage) => SeasonalVisuals;
