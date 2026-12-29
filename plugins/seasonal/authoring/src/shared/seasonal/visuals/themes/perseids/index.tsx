// The Perseids: the goose among the stars, and an observatory that is still awake.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { NightSky } from "./atmosphere";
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
  Atmosphere: NightSky,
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

/** A single night: every stage has the same picture. */
const theme: SeasonalVisualTheme = () => visuals;
export default theme;
