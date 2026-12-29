// One of the flock as a paper puppet: a body with a head and a wing on pins, and the
// dart it folds itself into to fly.
import type { ReactNode } from "react";
import { Cast, Fold, Sheet } from "../../kit";
import { Cut, Part } from "../../kit/puppet/puppet";
import { BEAK, dart, LEGS, placed, WING } from "./birds";

/** Px for one unit of the drawing in birds.tsx. */
const SIZE = 0.95;
/** The pins, in px from between the feet. The scores have them too. */
const NECK = { x: -3 / SIZE, y: 9 / SIZE };
const SHOULDER = { x: -2.6 / SIZE, y: 8 / SIZE };

const TORSO =
  "M7.7 -7.6C7.7 -10.4 5 -12.6 2 -12C-0.4 -11.6 -1.4 -10.8 -2.4 -9.6C-4.4 -7.8 -7.4 -6.8 -13.2 -5.4L-11.6 -2.7C-8.4 -3.1 -6.6 -3 -5.2 -2.5C-3.1 -1.3 -0.6 -0.9 1.6 -1C5.4 -1.2 7.7 -4 7.7 -7.6Z";
const HEAD =
  "M8.2 -10.6C8.3 -13.4 6.2 -15.2 3.7 -15.2C1.1 -15.2 -0.7 -13.4 -0.8 -10.9C-0.9 -8.4 1 -6.4 3.5 -6.4C6.2 -6.4 8.1 -8 8.2 -10.6Z";

const [torso, legs] = [TORSO, LEGS];
const [head, beak] = [HEAD, BEAK].map((d) => placed(d, NECK));
const wing = placed(WING, SHOULDER);
const flying = dart({ x: 0, y: 0, unit: 1, turn: 0 });

export interface FlyerProps {
  /** The class of its root. The parts add their names. */
  readonly className: string;
  /** The coral one. */
  readonly lead?: boolean;
  /** It never folds itself up. */
  readonly onFoot?: boolean;
  /** What it holds in its beak. */
  readonly children?: ReactNode;
}

export function Flyer({ className, lead, onFoot, children }: FlyerProps) {
  const tone = lead ? "lead" : "bird";
  return (
    <Part className={className}>
      <Part className={`${className}-sit`}>
        <Cut unit={SIZE}>
          <Sheet tone="twig" edge={0} d={legs} />
          <Cast step={1}>
            <Sheet tone={tone} d={torso} />
          </Cast>
        </Cut>
        <Part className={`${className}-head`}>
          {children}
          <Cut unit={SIZE}>
            <Cast step={1}>
              <Sheet tone="gold" edge={0} d={beak} />
              <Sheet tone={tone} d={head} />
            </Cast>
            <circle
              className="anniversary-eye"
              cx={5 + NECK.x}
              cy={-12 + NECK.y}
              r={0.95}
            />
          </Cut>
        </Part>
        <Part className={`${className}-wing`}>
          <Cut unit={SIZE}>
            <Cast step={1}>
              <Sheet tone={`${tone}-wing`} d={wing} />
            </Cast>
          </Cut>
        </Part>
      </Part>
      {!onFoot && (
        <Part className={`${className}-dart`}>
          <Cut>
            <Cast step={1}>
              <Fold tone={tone} {...flying} />
            </Cast>
          </Cut>
        </Part>
      )}
    </Part>
  );
}
