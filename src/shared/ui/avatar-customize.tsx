import type { ReactNode } from "react";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";

export const AVATAR_CUSTOMIZE_SURFACE_CLASS =
  "group/avatar-customize relative aspect-square w-full";

export const AVATAR_CUSTOMIZE_TRIGGER_CLASS =
  "absolute inset-0 z-10 !h-full !w-full cursor-pointer rounded-md bg-transparent p-0 text-transparent outline-none hover:bg-transparent focus-visible:bg-transparent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

export const AVATAR_CUSTOMIZE_LABEL_CLASS =
  "pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 opacity-0 transition-opacity group-hover/avatar-customize:opacity-100 group-focus-within/avatar-customize:opacity-100";

export function AvatarCustomize({
  children,
  label,
  ariaLabel = label,
  disabled,
  onChoose,
}: {
  children: ReactNode;
  label: string;
  ariaLabel?: string;
  disabled?: boolean;
  onChoose?: () => void;
}) {
  return (
    <div className={AVATAR_CUSTOMIZE_SURFACE_CLASS}>
      {children}
      {onChoose ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={ariaLabel}
            className={AVATAR_CUSTOMIZE_TRIGGER_CLASS}
            disabled={disabled}
            onClick={onChoose}
          />
          <Badge
            variant="secondary"
            className={AVATAR_CUSTOMIZE_LABEL_CLASS}
            aria-hidden="true"
          >
            {label}
          </Badge>
        </>
      ) : null}
    </div>
  );
}
