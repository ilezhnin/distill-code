// The small lights that both scenes are played with, each around its pin.
import { useId } from "react";
import { Fold, star } from "../../kit";
import { Cut } from "../../kit/puppet/puppet";

/** Light that is brightest in 0 0 and has no rim. */
export function Halo({
  r,
  strength = 1,
  hue = "halo",
}: {
  r: number;
  strength?: number;
  hue?: string;
}) {
  const id = useId();
  const colour = `var(--perseids-${hue})`;
  return (
    <>
      <radialGradient id={id}>
        <stop offset="0" stopColor={colour} stopOpacity={0.8 * strength} />
        <stop offset="0.3" stopColor={colour} stopOpacity={0.36 * strength} />
        <stop offset="0.6" stopColor={colour} stopOpacity={0.1 * strength} />
        <stop offset="1" stopColor={colour} stopOpacity="0" />
      </radialGradient>
      <circle r={r} fill={`url(#${id})`} />
    </>
  );
}

const spark = star({ r: 3.1, points: 4, inner: 0.3 });
export const Spark = () => (
  <Cut>
    <Halo r={6} strength={0.7} hue="spark" />
    <Fold tone="radiant" edge={0} {...spark} />
  </Cut>
);
/** A meteor with its head in 0 0, drawn as it flies to the right. */
export function Streak({ length, half }: { length: number; half: number }) {
  const id = useId();
  return (
    <Cut>
      <linearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={-length}
        y1="0"
        x2="0"
        y2="0"
      >
        <stop offset="0" stopColor="var(--perseids-trail)" stopOpacity="0" />
        <stop
          offset="0.35"
          stopColor="var(--perseids-trail)"
          stopOpacity="0.4"
        />
        <stop
          offset="0.75"
          stopColor="var(--perseids-trail-hot)"
          stopOpacity="0.9"
        />
        <stop offset="1" stopColor="var(--perseids-head)" />
      </linearGradient>
      <path
        fill={`url(#${id})`}
        d={`M${-length} 0L-1-${half}Q${half} 0-1 ${half}Z`}
      />
    </Cut>
  );
}
