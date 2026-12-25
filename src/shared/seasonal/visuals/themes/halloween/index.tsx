// Halloween: light from the ground. A carved pumpkin keeps watch in its corner.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { HalloweenStage } from "./atmosphere";
import { blinkingEyes, pumpkinVigil } from "./scenes";
import {
  Avatar,
  ChatHang,
  ChatRim,
  Composer,
  ComposerHang,
  SidebarRim,
  ToastCard,
  ToastEmblem,
  ToastRim,
} from "./trims";
import "./theme.css";

/** One night a year, so every stage has the whole picture. */
const visuals: SeasonalVisuals = {
  Atmosphere: HalloweenStage,
  ornaments: {
    "sidebar-rim": SidebarRim,
    "chat-rim": ChatRim,
    "chat-hang": ChatHang,
    composer: Composer,
    "composer-hang": ComposerHang,
    avatar: Avatar,
    "toast-card": ToastCard,
    "toast-rim": ToastRim,
    "toast-emblem": ToastEmblem,
  },
  scenes: [blinkingEyes, pumpkinVigil],
};

const theme: SeasonalVisualTheme = () => visuals;
export default theme;
