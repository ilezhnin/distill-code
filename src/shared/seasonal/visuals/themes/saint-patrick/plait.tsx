// Strips of paper that are woven through each other.
import { useId } from "react";
import { type Point, Sheet } from "../../kit";
import { type plait, strip } from "./cuts";

export interface WeaveProps {
  readonly plait: ReturnType<typeof plait>;
  /** One tone for each strand. */
  readonly tones: readonly string[];
  /** The place on the paper of a lane, so many stages along the plait. */
  readonly place: (along: number, lane: number) => Point;
  readonly width: (along: number) => number;
  /** Where the light on all strips comes from. One light keeps their pieces without a seam. */
  readonly lamp: readonly [x: number, y: number, reach: number];
  /** How far the shadow of a strip reaches over the one below it, in px. */
  readonly shadow?: number;
}

/** The crossings of a plait. Its strands lie below, each as one long strip. */
export function Weave({
  plait: { lane, crossings },
  tones,
  place,
  width,
  lamp,
  shadow = 2,
}: WeaveProps) {
  const id = useId();
  const piece = (strand: number, from: number, to: number, more = 0) =>
    strip(
      (along) => place(along, lane(strand, along)),
      from,
      to,
      (along) => width(along) + more,
    );
  return crossings.map(({ stage, over, under }) => {
    const key = `${id}${stage}-${over}`;
    return (
      <g key={key}>
        <clipPath id={key}>
          <path d={piece(under, stage, stage + 1)} />
        </clipPath>
        <g clipPath={`url(#${key})`} fill="var(--ink)">
          <path
            opacity="var(--patrick-dip)"
            d={piece(over, stage, stage + 1, shadow * 2)}
          />
          <path
            opacity="var(--patrick-dip)"
            d={piece(over, stage, stage + 1, shadow)}
          />
        </g>
        <Sheet
          tone={tones[over]}
          lamp={lamp}
          d={piece(over, stage + 0.16, stage + 0.84)}
        />
        <Sheet
          tone={tones[over]}
          lamp={lamp}
          edge={0}
          d={piece(over, stage + 0.01, stage + 0.99)}
        />
      </g>
    );
  });
}
