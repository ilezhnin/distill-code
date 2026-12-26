import { useState, type ReactNode } from "react";
import { IconDots, IconPlus } from "@tabler/icons-react";
import { motion, useReducedMotion } from "motion/react";
import { cn } from "@/shared/lib/cn";
import { AgentTileButton } from "@/shared/ui/agent-tile-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";

// The negative margin offsets tile padding to put portraits on the page gutters.
export const GALLERY_GRID_CLASS = cn(
  "-mx-2 grid gap-x-8 gap-y-10",
  "grid-cols-2 sm:grid-cols-3",
  "xl:grid-cols-[repeat(4,minmax(0,16rem))] xl:justify-between",
);

export const ADD_TILE_CLASS =
  "agents-gallery-card-enter flex min-h-40 w-full items-center justify-center p-4";

export function GalleryAddButton({
  label,
  onClick,
  disabled,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  const shouldReduceMotion = useReducedMotion();
  return (
    <motion.button
      disabled={disabled}
      type="button"
      initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.82 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={shouldReduceMotion ? undefined : { opacity: 0, scale: 0.82 }}
      transition={{
        duration: shouldReduceMotion ? 0 : 0.2,
        ease: [0.22, 1, 0.36, 1],
      }}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "group flex size-full min-h-32 items-center justify-center rounded-md bg-card/70 p-4 dark:bg-background/25",
        "text-muted-foreground transition-colors duration-200",
        "hover:bg-card hover:text-foreground dark:hover:bg-background/45",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
      )}
    >
      <IconPlus className="size-8 stroke-[1.25]" aria-hidden="true" />
    </motion.button>
  );
}

export function PortraitTileMenu({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger asChild>
        <AgentTileButton
          type="button"
          size="icon-xs"
          aria-label={label}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          className={cn(
            "relative z-10 size-7 shrink-0 opacity-0 pointer-events-none",
            "transition-[opacity,background-color,color,backdrop-filter] duration-200",
            "group-hover:pointer-events-auto group-hover:opacity-100",
            "focus-visible:pointer-events-auto focus-visible:opacity-100",
            "data-[state=open]:pointer-events-auto data-[state=open]:opacity-100",
          )}
        >
          <IconDots className="size-3.5" />
        </AgentTileButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        variant="raised"
        align="end"
        alignOffset={-2}
        sideOffset={4}
        className="shadow-mini"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const PORTRAIT_IMAGE_CLASS =
  "pointer-events-none absolute inset-0 size-full object-contain transition-transform duration-300 group-hover:scale-[1.02]";

export function PortraitTile({
  title,
  description,
  portrait,
  actions,
  menu,
  badges,
  isActive,
  avatarTransitionName,
  onOpen,
}: {
  title: string;
  description?: ReactNode;
  portrait: ReactNode;
  actions?: ReactNode;
  menu?: ReactNode;
  badges?: ReactNode;
  isActive?: boolean;
  avatarTransitionName?: string;
  onOpen?: () => void;
}) {
  return (
    <div
      className={cn(
        "group relative flex w-full flex-col gap-4",
        "rounded-md bg-transparent p-2",
        "transition-colors duration-200",
        isActive && "bg-card ring-1 ring-border",
      )}
    >
      <div className="relative">
        <div
          className="relative aspect-square w-full overflow-hidden rounded-sm"
          style={{ viewTransitionName: avatarTransitionName }}
        >
          {portrait}
        </div>
        {actions ? (
          <div
            className={cn(
              "pointer-events-none absolute inset-x-0 bottom-6 z-10 flex items-center justify-center gap-2 opacity-0",
              "transition-opacity duration-200",
              "group-hover:opacity-100 focus-within:opacity-100",
            )}
          >
            {actions}
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="min-w-0 truncate text-base font-normal leading-5 text-foreground">
            {onOpen ? (
              <button
                type="button"
                onClick={onOpen}
                className="block max-w-full truncate text-left cursor-pointer outline-none after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {title}
              </button>
            ) : (
              title
            )}
          </span>
          {menu}
        </div>

        {badges}
        {description ? (
          <p className="line-clamp-3 max-w-[28ch] text-xs font-normal leading-4 text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
    </div>
  );
}
