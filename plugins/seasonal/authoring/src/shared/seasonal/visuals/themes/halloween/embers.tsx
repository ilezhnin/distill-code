// Sparks that get out under the lid of the pumpkin.
import type { CSSProperties } from "react";
import { GlowDot, Pivot } from "../../kit";

interface Ember {
  /** Where it leaves the lid, and how far the air carries it, in px. */
  readonly x: number;
  readonly drift: number;
  readonly rise: number;
  readonly size: number;
  /** One loop of five ways up, and how long ago it began, in beats of 8 s. */
  readonly loop: number;
  readonly late: number;
  /** Share of its way where nothing may move. */
  readonly at: number;
}

const embers: readonly Ember[] = [
  { x: -30, drift: -34, rise: 176, size: 13, loop: 10, late: 1, at: 0.42 },
  { x: -12, drift: 18, rise: 214, size: 8, loop: 12, late: 2, at: 0.7 },
  { x: 6, drift: -16, rise: 150, size: 16, loop: 8, late: 3, at: 0.6 },
  { x: 22, drift: 30, rise: 196, size: 10, loop: 11, late: 4, at: 0.88 },
  { x: -22, drift: 8, rise: 236, size: 7, loop: 14, late: 5, at: 0.55 },
  { x: 34, drift: -8, rise: 128, size: 11, loop: 9, late: 6, at: 0.3 },
  { x: -2, drift: -44, rise: 190, size: 9, loop: 13, late: 0, at: 0.05 },
];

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
            animationDuration: `${8 * ember.loop}s`,
            animationDelay: `${-8 * ember.late}s`,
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
