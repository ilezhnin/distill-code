import { useEffect, useState } from "react";
import { Toaster as Sonner, type ToasterProps, useSonner } from "sonner";
import { useTheme } from "@/shared/theme/ThemeProvider";
import { cn } from "@/shared/lib/cn";
import { Button, type ButtonProps, buttonVariants } from "@/shared/ui/button";

const toastActionButtonLayoutClassName = "ml-auto shrink-0";

const toastActionButtonClassName = buttonVariants({
  size: "xxs",
  className: cn(
    toastActionButtonLayoutClassName,
    "relative select-none cursor-pointer",
    "!bg-primary !text-primary-foreground hover:!bg-primary/90 focus-visible:!ring-2 focus-visible:!ring-ring",
  ),
});

type ToastActionButtonProps = Omit<ButtonProps, "size" | "variant"> & {
  emphasis?: "primary" | "secondary";
};

const MAX_VISIBLE_TOASTS = 3;
const TOAST_GAP = 12;
/** Keeps the last chat line above a composer readable. */
const COMPOSER_CLEARANCE = 56;

/** The number of newest toasts that fit above every composer, at least one. */
function useVisibleToasts() {
  const [visibleToasts, setVisibleToasts] = useState(MAX_VISIBLE_TOASTS);
  const hasToasts = useSonner().toasts.length > 0;

  useEffect(() => {
    if (!hasToasts) return;

    const findToasts = () =>
      document.querySelectorAll<HTMLElement>("[data-sonner-toast]");
    // The parent also holds the composer's ledge and message queue.
    const findComposers = () =>
      [...document.querySelectorAll(".chat-composer-shell")].flatMap(
        (shell) => shell.parentElement ?? [],
      );

    const measure = () => {
      const [newest, ...older] = findToasts();
      const stack = newest?.parentElement;
      if (!stack) return;
      const composerTops = findComposers()
        .map((composer) => composer.getBoundingClientRect())
        .filter(({ height }) => height > 0)
        .map(({ top }) => top);
      const limit =
        Math.min(window.innerHeight, ...composerTops) - COMPOSER_CLEARANCE;
      let bottom = stack.getBoundingClientRect().top + newest.offsetHeight;
      let count = 1;
      for (const toast of older) {
        bottom += TOAST_GAP + toast.offsetHeight;
        if (bottom > limit) break;
        count += 1;
      }
      setVisibleToasts(
        count > older.length
          ? MAX_VISIBLE_TOASTS
          : Math.min(count, MAX_VISIBLE_TOASTS),
      );
    };

    // Each observed element reports once at the start, so a changed page is
    // also measured again.
    const sizes = new ResizeObserver(measure);
    const observe = () => {
      sizes.disconnect();
      for (const element of [
        document.documentElement,
        ...findToasts(),
        ...findComposers(),
      ]) {
        sizes.observe(element);
      }
    };
    const page = new MutationObserver(observe);
    page.observe(document.body, { childList: true, subtree: true });
    observe();
    return () => {
      page.disconnect();
      sizes.disconnect();
    };
  }, [hasToasts]);

  return visibleToasts;
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { isDark } = useTheme();
  const visibleToasts = useVisibleToasts();

  return (
    <Sonner
      theme={isDark ? "dark" : "light"}
      className="toaster group"
      position="top-right"
      expand
      visibleToasts={visibleToasts}
      gap={TOAST_GAP}
      swipeDirections={["right", "top"]}
      offset={{ top: "var(--toast-top-offset)", right: 12 }}
      mobileOffset={{ top: "var(--toast-top-offset)", left: 16, right: 16 }}
      style={
        {
          // White glass leaves dark text unreadable over ink user bubbles.
          "--normal-bg": isDark
            ? "var(--surface-composer-glass)"
            : "color-mix(in srgb, var(--popover) 96%, transparent)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius-md)",
        } as React.CSSProperties
      }
      toastOptions={{
        style: {
          backdropFilter: "var(--backdrop-composer-glass)",
          boxShadow: "var(--shadow-popover)",
          WebkitBackdropFilter: "var(--backdrop-composer-glass)",
        },
        classNames: {
          // Bound the backdrop under a card in both schemes. The ordinary
          // dark glass alone can expose a white surface under light text.
          toast: cn(
            "select-none cursor-pointer",
            "has-[[data-decoration-slot=toast-card]]:[--normal-bg:color-mix(in_srgb,var(--popover)_96%,transparent)]",
            "has-[[data-decoration-slot=toast-card]]:[--ring:var(--popover-foreground)]",
            "has-[[data-decoration-slot=toast-card]]:[--muted-foreground:color-mix(in_srgb,var(--popover-foreground)_75%,var(--popover))]",
          ),
          content: "select-none cursor-pointer",
          title: "select-none cursor-pointer",
          description: "select-none cursor-pointer",
          actionButton: toastActionButtonClassName,
        },
      }}
      {...props}
    />
  );
};

function ToastActionButton({
  className,
  emphasis = "primary",
  type = "button",
  ...props
}: ToastActionButtonProps) {
  // Toast chrome recipes, kept local to the toast surface:
  // - primary: composer-action-style fill (subtle base, composer tokens)
  // - secondary: the old "quiet-inverse" recipe (transparent, foreground
  //   text, dims to muted on hover)
  const primaryEmphasisClassName =
    "bg-surface-composer-action text-foreground shadow-none hover:bg-surface-composer-action-hover hover:text-foreground active:bg-surface-composer-action-active active:text-foreground";
  const secondaryEmphasisClassName =
    "bg-transparent font-normal text-foreground shadow-none hover:bg-transparent hover:text-muted-foreground active:bg-transparent active:text-muted-foreground";

  return (
    <Button
      {...props}
      type={type}
      variant={emphasis === "secondary" ? "ghost" : "subtle"}
      size="xxs"
      className={cn(
        toastActionButtonLayoutClassName,
        "relative select-none cursor-pointer",
        emphasis === "secondary"
          ? secondaryEmphasisClassName
          : primaryEmphasisClassName,
        className,
      )}
    >
      <span aria-hidden="true" className="invisible select-none">
        {props.children}
      </span>
      <span className="absolute inset-0 flex select-none cursor-pointer items-center justify-center">
        {props.children}
      </span>
    </Button>
  );
}

function ToastActionGroup({ children }: { children: React.ReactNode }) {
  return (
    <div className="ml-auto flex shrink-0 items-center gap-1.5">{children}</div>
  );
}

export { Toaster, ToastActionButton, ToastActionGroup };
