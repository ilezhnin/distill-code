/**
 * One full pass of the motion through the flock (startup screen): the time
 * from the lead bird's surge to its next one. A calm, even beat.
 */
export const FLOCK_LOADER_LOOP_MS = 1600;

/**
 * Loop duration for the in-app inline loader (left nav activity, responding
 * pill). Kept separate from the startup loader so the two animations can be
 * tuned independently; a small mark reads better a little quicker.
 */
export const FLOCK_LOADER_INLINE_LOOP_MS = 1400;

// WebView2 samples even stepped CSS animations on every display frame.
// Advance the paused keyframes together without re-rendering their React trees.
const indicators = new Set<HTMLElement | SVGElement>();
const registered = new WeakSet<Element>();
let timer: number | undefined;
let visibility: IntersectionObserver | undefined;

function setVisible(element: HTMLElement | SVGElement, visible: boolean) {
  if (visible) indicators.add(element);
  else indicators.delete(element);
  if (indicators.size === 0) {
    window.clearInterval(timer);
    timer = undefined;
  } else if (timer === undefined) {
    timer = window.setInterval(() => {
      if (document.hidden) return;
      const phase = `-${Math.floor(performance.now())}ms`;
      for (const indicator of indicators) {
        indicator.style.setProperty("--flock-phase", phase);
      }
    }, 200);
  }
}

export function registerWorkingIndicator(
  element: HTMLElement | SVGElement | null,
) {
  if (!element) return;
  if (typeof IntersectionObserver === "undefined") {
    setVisible(element, true);
  } else {
    registered.add(element);
    visibility ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (registered.has(entry.target)) {
          setVisible(
            entry.target as HTMLElement | SVGElement,
            entry.isIntersecting,
          );
        }
      }
    });
    visibility.observe(element);
  }
  return () => {
    registered.delete(element);
    visibility?.unobserve(element);
    setVisible(element, false);
    element.style.removeProperty("--flock-phase");
  };
}
