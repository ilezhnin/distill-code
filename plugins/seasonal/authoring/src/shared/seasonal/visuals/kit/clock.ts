import type { AnimationEvent } from "react";

/** Ways across start at the place of their particle, so they keep a time of their own. */
const FREE: ReadonlySet<string> = new Set([
  "kit-fall",
  "kit-cross",
  "kit-life",
]);
const isTimed = (animation: Animation) => {
  const { animationName = "" } = animation as Partial<CSSAnimation>;
  return animationName.startsWith("kit-") && !FREE.has(animationName);
};
/** Where a loop is in its time. A hidden window holds all loops, so one of them and not
 * the page's own clock knows how far the wind has come. */
const reached = ({ currentTime }: Animation) =>
  currentTime === null ? Number.NEGATIVE_INFINITY : Number(currentTime);

/** The loop that all others follow. */
let clock: Animation | undefined;

/**
 * For `onAnimationStart`: puts a loop that begins now where the others already are. So
 * there is one wind, a fire that is drawn twice burns once, and all loops end on the
 * same beats (`BEAT` in field.ts). It runs once for each loop, while the art still
 * fades in. Loops that began together are in time already, and it changes none of them.
 */
export function keepTime({ target, animationName }: AnimationEvent) {
  const own = (target as Element)
    .getAnimations()
    .find(
      (animation) =>
        (animation as Partial<CSSAnimation>).animationName === animationName &&
        isTimed(animation),
    );
  if (!own) return;
  // What has left the page has no time any more. The oldest loop takes its place.
  if (!clock || clock.currentTime === null)
    clock = document
      .getAnimations()
      .filter(isTimed)
      .reduce(
        (one, other) => (reached(other) > reached(one) ? other : one),
        own,
      );
  if (own === clock) return;
  // A start time sets a loop going, so what a hidden window holds only gets its place.
  if (own.playState !== "running" || clock.startTime === null)
    own.currentTime = clock.currentTime;
  else if (own.startTime !== clock.startTime) own.startTime = clock.startTime;
}
