// Winter Wonderland: the moon in its haze under a slow northern light, and a street
// lantern among the spruces that answers it.
import { winterScenes } from "../../shared/winterScenes";
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { WonderlandStage } from "./atmosphere";
import {
  Avatar,
  ChatHang,
  ChatRim,
  Composer,
  ComposerWing,
  SidebarRim,
  ToastCard,
  ToastEmblem,
  ToastRim,
} from "./trims";
import "./theme.css";

const visuals: SeasonalVisuals = {
  Atmosphere: WonderlandStage,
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
  scenes: winterScenes(ComposerWing),
};

/** The stage does not change this look. */
const theme: SeasonalVisualTheme = () => visuals;
export default theme;
