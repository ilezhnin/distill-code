// Valentine's Day: a letter on its way through a quiet street at the blue hour.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { ValentinesStage } from "./atmosphere";
import { scenes } from "./scenes";
import "./theme.css";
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

const visuals: SeasonalVisuals = {
  Atmosphere: ValentinesStage,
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

/** The stage does not change this look. */
const theme: SeasonalVisualTheme = () => visuals;
export default theme;
