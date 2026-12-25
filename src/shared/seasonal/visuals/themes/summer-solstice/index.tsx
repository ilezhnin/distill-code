// Summer solstice: the night that does not get dark. The midnight sun stands low between
// two stones, and its light falls through straight slits in the sheet.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { SolsticeStage } from "./atmosphere";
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
  Atmosphere: SolsticeStage,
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

const theme: SeasonalVisualTheme = () => visuals;
export default theme;
