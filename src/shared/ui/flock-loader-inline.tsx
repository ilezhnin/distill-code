/**
 * In-app variant of the Flock loader used for session activity (left nav,
 * responding pill). Same flock mark as the startup loader, without the
 * fly-in and with a separate loop duration for small repeated placements.
 */
import {
  FLOCK_LOADER_INLINE_LOOP_MS,
  registerWorkingIndicator,
} from "@/shared/ui/flock-loader-timing";
import {
  FlockLoaderMark,
  type FlockLoaderMarkProps,
} from "@/shared/ui/flock-loader";

export type FlockLoaderInlineProps = FlockLoaderMarkProps;

function FlockLoaderInline({
  durationMs = FLOCK_LOADER_INLINE_LOOP_MS,
  size = 70,
  ...props
}: FlockLoaderInlineProps) {
  return (
    <FlockLoaderMark
      {...props}
      ref={
        props.ref ??
        (props.animated === false ? undefined : registerWorkingIndicator)
      }
      data-stepped={props.ref == null ? "true" : undefined}
      data-slot="flock-loader-inline"
      durationMs={durationMs}
      size={size}
    />
  );
}

export { FlockLoaderInline };
