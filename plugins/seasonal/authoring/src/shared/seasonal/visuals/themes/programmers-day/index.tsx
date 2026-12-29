// Programmers' Day: a desk at eleven in the evening. The shade of its lamp is a
// punched card, the duck on the monitor listens, and the tapes hang to dry.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { MachineRoom } from "./atmosphere";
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
  Atmosphere: MachineRoom,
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
