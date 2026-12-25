// Tanabata: wishes and a paper lantern in the bamboo, beside the river of stars.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { TanabataNight } from "./atmosphere";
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
  Atmosphere: TanabataNight,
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
