import { cn } from "@/shared/lib/cn";
import {
  itemToneClass,
  monogram,
  type PluginSidebarItem,
} from "../lib/sidebarViewItems";

const SIZES = {
  xs: "size-5 text-[10px]",
  sm: "size-8 text-xs",
  lg: "size-14 text-lg",
} as const;

/** The round mark of an item: its letters on its own colour. */
export function PluginSidebarItemMark({
  item,
  size = "sm",
  className,
}: {
  item: Pick<PluginSidebarItem, "id" | "name">;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-slot="plugin-sidebar-item-mark"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-medium",
        SIZES[size],
        itemToneClass(item.id),
        className,
      )}
    >
      {monogram(item.name)}
    </span>
  );
}
