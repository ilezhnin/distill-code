// Talk Like a Pirate Day: below a swinging lantern, after the storm.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { Deck } from "./atmosphere";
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
  Atmosphere: Deck,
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
