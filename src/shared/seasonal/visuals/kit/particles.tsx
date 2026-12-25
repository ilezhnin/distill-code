import type { CSSProperties, ReactElement } from "react";
import { keepTime } from "./clock";
import {
  type Cycle,
  layoutField,
  type ParticleField,
  type ParticleLayer,
  type PlacedParticle,
} from "./field";

const seconds = (value: number) => `${value}s`;

/** The custom properties particles.css reads for one of the animations. */
const timing = (name: string, cycle: Cycle | undefined) =>
  cycle && {
    [`--${name}-time`]: seconds(cycle.seconds),
    [`--${name}-delay`]: seconds(cycle.delay),
  };

function Particle({
  layer,
  particle,
}: {
  layer: ParticleLayer;
  particle: PlacedParticle;
}) {
  const sprite = layer.sprites[particle.sprite];
  const faces =
    "front" in sprite
      ? [sprite.front, sprite.back]
      : ["round" in sprite ? sprite.round : sprite];
  return (
    <span
      className="kit-path"
      data-zone={particle.zone}
      data-wide={particle.wide}
      data-tall={particle.tall}
      data-turn={particle.turn && layer.turn?.kind}
      data-glint={particle.glint && ""}
      data-reverse={particle.turn?.reverse ? "" : undefined}
      data-faces={faces.length > 1 ? "" : undefined}
      style={
        {
          "--x": particle.x,
          "--y": particle.y,
          "--vary": particle.vary,
          "--size": `${particle.size}px`,
          "--face": `${particle.face}deg`,
          ...timing("path", particle.path),
          ...timing("turn", particle.turn),
          ...timing("glint", particle.glint),
        } as CSSProperties
      }
    >
      {faces.map((face, side) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: the two sides never move
          key={side}
          className="kit-face"
          style={
            {
              "--opacity": particle.opacity,
              "--rank": particle.rank,
              "--tilt": `${particle.tilt}deg`,
              filter: layer.blur ? `blur(${layer.blur}px)` : undefined,
            } as CSSProperties
          }
        >
          {face}
        </span>
      ))}
    </span>
  );
}

/**
 * Builds a component that draws a fixed field of particles. Call it once at
 * module level: the field is laid out there and the markup never renders again.
 * The component fills its nearest positioned ancestor.
 */
export function createParticles(field: ParticleField): () => ReactElement {
  const groups = layoutField(field);
  const { lean = 0.12, sway = 14, gust = 60, life = 1 } = field;
  let markup: ReactElement | undefined;

  function Particles() {
    markup ??= (
      <span
        aria-hidden="true"
        className="kit-surface kit-particles"
        data-motion={field.motion}
        data-blow={lean < 0 ? "left" : undefined}
        onAnimationStart={keepTime}
        style={
          {
            "--lean": Math.abs(lean),
            "--sway": `${sway}px`,
            "--gust": `${gust}px`,
            "--life": life,
          } as CSSProperties
        }
      >
        {groups.map(({ depth, zone, wide, sway, gust, particles }) => {
          const layer = field[depth];
          return (
            <span
              key={`${depth}/${zone}/${wide}`}
              className="kit-wind"
              data-depth={depth}
              data-zone={zone}
              data-wide={wide}
              style={
                {
                  ...timing("sway", sway),
                  ...timing("gust", gust),
                } as CSSProperties
              }
            >
              {layer &&
                particles.map((particle) => (
                  <Particle
                    key={`${particle.zone}/${particle.x}/${particle.y}`}
                    layer={layer}
                    particle={particle}
                  />
                ))}
            </span>
          );
        })}
      </span>
    );
    return markup;
  }
  Particles.displayName = `Particles(${field.seed})`;
  return Particles;
}

/** A soft-edged round flake: snow, dust, anything out of focus. */
export function SoftDot({ color }: { color: string }) {
  return (
    <span className="kit-dot" style={{ "--color": color } as CSSProperties} />
  );
}

/** A small light with a hot core and a wide halo: embers, stars, fireflies. */
export function GlowDot({ core, halo }: { core: string; halo: string }) {
  return (
    <span
      className="kit-dot kit-dot-glow"
      style={{ "--core": core, "--halo": halo } as CSSProperties}
    />
  );
}
