// Friday the 13th: superstition minds its own business under a street lamp in the fog.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { FridayStage } from "./atmosphere";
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
import "./loops.css";

const visuals: SeasonalVisuals = {
  Atmosphere: FridayStage,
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

/** One picture for the whole day. */
const theme: SeasonalVisualTheme = () => visuals;
export default theme;
