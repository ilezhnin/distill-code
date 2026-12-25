// Sparks that get out under the lid of the pumpkin.
import type { CSSProperties } from "react";
import { GlowDot, Pivot } from "../../kit";

interface Ember {
  /** Where it leaves the lid, and how far the air carries it, in px. */
  readonly x: number;
  readonly drift: number;
  readonly rise: number;
  readonly size: number;
  /** One way up. */
  readonly seconds: number;
  /** Share of its way at time zero, and for good where nothing may move. */
  readonly at: number;
}

const embers: readonly Ember[] = [
  { x: -30, drift: -34, rise: 176, size: 13, seconds: 15, at: 0.42 },
  { x: -12, drift: 18, rise: 214, size: 8, seconds: 19, at: 0.7 },
  { x: 6, drift: -16, rise: 150, size: 16, seconds: 13, at: 0.16 },
  { x: 22, drift: 30, rise: 196, size: 10, seconds: 17, at: 0.88 },
  { x: -22, drift: 8, rise: 236, size: 7, seconds: 23, at: 0.55 },
  { x: 34, drift: -8, rise: 128, size: 11, seconds: 14, at: 0.3 },
  { x: -2, drift: -44, rise: 190, size: 9, seconds: 21, at: 0.05 },
];

/** How often a spark goes up in one loop of `halloween-ember`. */
const RISES = 5;

export const Embers = ({ x, y }: { x: number; y: number }) => (
  <Pivot x={x} y={y}>
    {embers.map((ember) => (
      <span
        key={ember.x}
        className="halloween-ember"
        style={
          {
            "--halloween-from": `${ember.x}px`,
            "--halloween-drift": `${ember.drift}px`,
            "--halloween-rise": `${-ember.rise}px`,
            "--halloween-rest": ember.at,
            width: ember.size,
            height: ember.size,
            animationDuration: `${RISES * ember.seconds}s`,
            animationDelay: `${-ember.at * ember.seconds}s`,
          } as CSSProperties
        }
      >
        <GlowDot
          core="var(--halloween-spark)"
          halo="var(--halloween-spark-halo)"
        />
      </span>
    ))}
  </Pivot>
);
