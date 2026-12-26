import { useState } from "react";
import { useAvatarMedia } from "@/shared/hooks/useAvatarSrc";
import { cn } from "@/shared/lib/cn";
import { AvatarMedia } from "@/shared/ui/avatar-media";
import { PORTRAIT_IMAGE_CLASS } from "@/shared/ui/portrait-tile";
import {
  isSidebarAvatar,
  itemToneClass,
  monogram,
  type PluginSidebarItem,
} from "../lib/sidebarViewItems";

export function PluginSidebarItemMark({
  item,
  size = "card",
  className,
}: {
  item: Pick<PluginSidebarItem, "id" | "name" | "avatar">;
  size?: "xs" | "card" | "profile";
  className?: string;
}) {
  const avatar = isSidebarAvatar(item.avatar) ? item.avatar : undefined;
  const media = useAvatarMedia(avatar);
  const [broken, setBroken] = useState<string>();
  const source = JSON.stringify([avatar, media?.src]);
  const preview = size === "xs";
  const image = media?.mediaType === "image" && source !== broken;
  return (
    <span
      aria-hidden={preview || !image ? true : undefined}
      data-slot="plugin-sidebar-item-mark"
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden font-medium",
        preview
          ? "size-5 rounded-full text-[10px]"
          : "aspect-square w-full rounded-sm text-5xl",
        !image && itemToneClass(item.id),
        className,
      )}
    >
      {image ? (
        <AvatarMedia
          key={source}
          media={media}
          lazy={size !== "profile"}
          alt={preview ? "" : item.name}
          className={
            size === "card"
              ? PORTRAIT_IMAGE_CLASS
              : preview
                ? undefined
                : "object-contain drop-shadow-[var(--shadow-agent-profile-avatar)]"
          }
          onError={() => setBroken(source)}
        />
      ) : (
        monogram(item.name)
      )}
    </span>
  );
}
