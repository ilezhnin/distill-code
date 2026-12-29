// The first of April: everything is almost right, and tape and struts say that
// somebody meant it.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { AprilStage } from "./atmosphere";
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
  Atmosphere: AprilStage,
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

/** A single day looks the same in every stage. */
const theme: SeasonalVisualTheme = () => visuals;
export default theme;
