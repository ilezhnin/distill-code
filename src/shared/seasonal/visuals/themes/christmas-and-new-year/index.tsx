// Christmas and New Year: a folded paper star lights a stage of nested arches.
import type { SeasonalStage } from "../../../calendar";
import type {
  SeasonalScene,
  SeasonalVisuals,
  SeasonalVisualTheme,
} from "../../theme";
import { atmospheres } from "./atmosphere";
import { toastPins } from "./pins";
import { midnight, sleigh, winter } from "./scenes";
import {
  Avatar,
  Composer,
  chatHangs,
  chatRims,
  SidebarRim,
  ToastCard,
  ToastRim,
} from "./trims";
import "./theme.css";

const [snowman, bullfinch, fox] = winter;

const visuals = (
  stage: SeasonalStage,
  ...scenes: readonly SeasonalScene[]
): SeasonalVisuals => ({
  Atmosphere: atmospheres[stage],
  ornaments: {
    "sidebar-rim": SidebarRim,
    "chat-rim": chatRims[stage],
    "chat-hang": chatHangs[stage],
    composer: Composer,
    avatar: Avatar,
    "toast-card": ToastCard,
    "toast-rim": ToastRim,
    "toast-emblem": toastPins[stage],
  },
  scenes,
});

const stages: Record<SeasonalStage, SeasonalVisuals> = {
  ambient: visuals("ambient", snowman, sleigh, fox),
  buildup: visuals("buildup", snowman, sleigh, bullfinch),
  celebration: visuals("celebration", bullfinch, sleigh, snowman),
  "new-year-countdown": visuals(
    "new-year-countdown",
    snowman,
    midnight,
    sleigh,
  ),
  "new-year": visuals("new-year", bullfinch, midnight, sleigh),
  afterglow: visuals("afterglow", fox, sleigh, bullfinch),
};

const theme: SeasonalVisualTheme = (stage) => stages[stage];
export default theme;
