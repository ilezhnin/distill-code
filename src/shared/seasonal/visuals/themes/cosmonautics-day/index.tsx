// Cosmonautics Day: the sun rises over the edge of the Earth, seen from orbit.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { FirstSunrise } from "./atmosphere";
import { capsuleReturns } from "./capsule";
import { liftoff } from "./liftoff";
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
  Atmosphere: FirstSunrise,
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
  scenes: [liftoff, capsuleReturns],
};

const theme: SeasonalVisualTheme = () => visuals;
export default theme;
