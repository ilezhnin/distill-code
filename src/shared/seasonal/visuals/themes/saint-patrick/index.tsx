// Saint Patrick: sun and rain at the same time over a wet green field.
import type { SeasonalVisuals, SeasonalVisualTheme } from "../../theme";
import { WetField } from "./atmosphere";
import { EmptyShoes } from "./emptyShoes";
import { FourthLeaf } from "./fourthLeaf";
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
  Atmosphere: WetField,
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
  scenes: [
    {
      id: "saint-patrick-fourth-leaf",
      durationMs: 14_000,
      Art: FourthLeaf,
    },
    {
      id: "saint-patrick-empty-shoes",
      durationMs: 14_000,
      Art: EmptyShoes,
    },
  ],
};

/** The same picture through the whole of March and on the day itself. */
const theme: SeasonalVisualTheme = () => visuals;
export default theme;
