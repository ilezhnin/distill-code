// Harvest: a huge low moon behind the wheat, and what the year has brought on a rod.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { HarvestStage } from "./atmosphere";
import { scenes } from "./scenes";
import {
  Avatar,
  ChatHang,
  ChatRim,
  Composer,
  SidebarRim,
  ToastCard,
  ToastEmblem,
  ToastRim,
} from "./trims";
import "./theme.css";

const visuals: SeasonalVisuals = {
  Atmosphere: HarvestStage,
  ornaments: {
    "sidebar-rim": SidebarRim,
    "chat-rim": ChatRim,
    "chat-hang": ChatHang,
    composer: Composer,
    avatar: Avatar,
    "toast-card": ToastCard,
    "toast-rim": ToastRim,
    "toast-emblem": ToastEmblem,
  },
  scenes,
};

/** One picture for the whole occasion. */
const theme: SeasonalVisualTheme = () => visuals;
export default theme;
