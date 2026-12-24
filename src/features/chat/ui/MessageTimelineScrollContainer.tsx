import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { cn } from "@/shared/lib/cn";

// The transcript scrolls only down. Rows outside the viewport stay mounted, so
// one too wide would otherwise bring up a sideways scrollbar with nothing wide
// in sight. Hiding the overflow removes the bar; clipping the content also
// keeps a search hit or a focus from pushing the chat sideways.
const MESSAGE_TIMELINE_SCROLL_CONTAINER_CLASS =
  "scrollbar-visible relative z-0 min-h-0 flex-1 overflow-x-hidden overflow-y-scroll overscroll-contain [scrollbar-gutter:stable] *:overflow-x-clip";

interface MessageTimelineScrollContainerProps
  extends ComponentPropsWithoutRef<"div"> {
  hasFooter: boolean;
}

export const MessageTimelineScrollContainer = forwardRef<
  HTMLDivElement,
  MessageTimelineScrollContainerProps
>(({ children, className, hasFooter, ...props }, forwardedRef) => {
  return (
    <div
      {...props}
      ref={forwardedRef}
      data-testid="message-timeline-scroll"
      className={cn(
        MESSAGE_TIMELINE_SCROLL_CONTAINER_CLASS,
        !hasFooter && "rounded-md bg-card",
        className,
      )}
    >
      {children}
    </div>
  );
});

MessageTimelineScrollContainer.displayName = "MessageTimelineScrollContainer";
