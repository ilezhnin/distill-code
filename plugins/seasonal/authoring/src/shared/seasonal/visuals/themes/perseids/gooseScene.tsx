// The goose of stars: what a meteor leaves behind when it bursts. The score is
// scripts/seasonal-scenes/scores/perseids/goose.mjs.
import { Cast, disc, Sheet, star } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { Halo, Spark, Streak } from "./sparks";
import { ComposerWing } from "./trims";

const Goose = ({ className, children }: PartProps) => (
  <Part className={`perseids-goose-${className}`}>{children}</Part>
);

const prick = (x: number, y: number, r: number) => {
  const { lit, shade } = star({ x, y, r, points: 4, inner: 0.3 });
  return lit + shade;
};

const names = [
  "tail",
  "heart",
  "breast",
  "head",
  "beak",
  "wrist",
  "tip",
  "near",
  "far",
];
/** The hairlines between the stars of the standing goose, from between its feet. */
const WIRE =
  "M-11.6-13.6L.6-11.2L6.2-12.8L10.5-22.8L17.5-22M.6-11.2L1.2-21L-4-26.2M.4-.8L.6-11.2L3.6-.8";

const OPEN = {
  plumes:
    "M4.6 1C5-4.4 1.4-10.4-6.6-14.2L-6.2-11.8L-9-11.8L-7.9-9.4L-10.4-8.8L-8.7-6.7L-10.5-5.4L-8.3-3.9L-9.2-1.9L-6.2 1Z",
  covert:
    "M4.6 1C5-3.4 2.4-7.6-2.2-10.4C-3-8.4-3.6-7.6-4.8-6.6C-4.6-5-5-3.6-6-2.4C-5.4-1.2-5.6 0-6.2 1Z",
};
const OpenWing = ({ far }: { far?: boolean }) => (
  <Cut>
    <Sheet tone={far ? "bird-far" : "bird-plume"} d={OPEN.plumes} />
    <Sheet tone={far ? "bird-plume" : "bird"} edge={0} d={OPEN.covert} />
    {!far && (
      <Sheet
        tone="star"
        edge={0}
        d={
          prick(-0.8, -6.8, 1.7) + prick(-5.4, -12, 1.5) + disc(1.6, -3.4, 0.45)
        }
      />
    )}
  </Cut>
);

const Leg = ({ name, far }: { name: string; far?: boolean }) => (
  <Goose className={name}>
    <Goose className={`${name}-shin`}>
      <Cut>
        <Sheet
          tone={far ? "foot-far" : "beak"}
          edge={0}
          d="M-.7-.6C-.3-1.1.5-1.1.8-.6L.75 3.4L3.6 4.9C2.2 5.5-.6 5.5-1.7 5L-.7 3.4Z"
        />
      </Cut>
    </Goose>
    <Cut>
      <Sheet
        tone={far ? "bird-far" : "bird-low"}
        edge={0}
        d="M-2.6-2.4C-.8-3.8 1.8-3.6 2.8-1.6C3 1 1.4 3 .9 4.8H-.9C-1.2 3-3.2.8-2.6-2.4Z"
      />
    </Cut>
  </Goose>
);

const BODY = {
  back: "M-12.4-3.6C-8.6-3.2-4.8-5.8 .6-5.6C5.6-5.4 9.2-3.4 9.2-.2C5 1.6-4 1.4-12.4-3.6Z",
  belly:
    "M9.2-.2C9.2 3 5.4 4.8 .6 4.7C-5 4.6-9.4 1.4-12.4-3.6C-4 1.4 5 1.6 9.2-.2Z",
};

export const GooseScene = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="perseids-paper" front={ComposerWing} intensity={intensity}>
    <Goose className="burst">
      <Cut>
        <Halo r={15} strength={0.9} hue="spark" />
      </Cut>
    </Goose>
    <Goose className="meteor">
      <Streak length={52} half={1} />
    </Goose>
    <Goose className="goose">
      <Goose className="body">
        <Goose className="wing-far">
          <OpenWing far />
        </Goose>
        <Leg name="leg-far" far />
        <Goose className="tail">
          <Cut>
            <Sheet
              tone="bird-plume"
              d="M2-1.8C-.6-2.6-3-3-6-4.4L-5.2-2.4L-6.8-1.4L-4.6-.4L-4.8 1L1.8 1.8Z"
            />
          </Cut>
        </Goose>
        <Goose className="neck">
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="bird"
                d="M-3.8 2.2C-3-1.6-.2-3.6.7-7.2L1.2-9.4L5-8.6C5.2-5 4 -2 3.2 1C2 3.2-2 4-3.8 2.2Z"
              />
            </Cast>
          </Cut>
          <Goose className="head">
            <Goose className="side">
              <Cut>
                <Sheet
                  tone="beak"
                  edge={0}
                  d="M3.6-3.2C5.6-2.9 7.6-1.8 8.8-.7C7.2.2 5.2.6 3.4.7Z"
                />
                <Sheet
                  tone="bird"
                  d="M-2.4 1.6C-3.6-2 -1.6-4.7 1-4.7C3.6-4.7 4.9-3 4.6-1.2C4.3.6 2.6 2.2 1.4 2.4C0 2.6-1.8 2.6-2.4 1.6Z"
                />
              </Cut>
              <Goose className="eye">
                <Cut>
                  <circle className="perseids-eye" r="0.95" />
                </Cut>
              </Goose>
            </Goose>
            <Goose className="front">
              <Cut>
                <Sheet
                  tone="bird"
                  d="M-4 -1C-4-3.6-2.2-5-.0-5S4-3.6 4-1C4 1.4 2.4 2.8 0 2.8S-4 1.4-4-1Z"
                />
                <Sheet
                  tone="beak"
                  edge={0}
                  d="M-1.9-1.2C-1-2 1-2 1.9-1.2C1.8.6 .8 1.9 0 1.9S-1.8.6-1.9-1.2Z"
                />
              </Cut>
              <Goose className="eyes">
                <Cut>
                  <circle className="perseids-eye" cx="-2.3" r="0.95" />
                  <circle className="perseids-eye" cx="2.3" r="0.95" />
                </Cut>
              </Goose>
            </Goose>
          </Goose>
        </Goose>
        <Leg name="leg-near" />
        <Cut>
          <Cast step={1}>
            <Sheet tone="bird" d={BODY.back} />
            <Sheet tone="bird-low" edge={0} d={BODY.belly} />
          </Cast>
          <Sheet
            tone="star"
            edge={0}
            d={prick(6, 0.6, 1.5) + disc(-9.6, -2.4, 0.5)}
          />
        </Cut>
        <Goose className="wing">
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="bird"
                d="M1.6 1.4C1.4-1.4-1.6-2.8-5.4-2.4C-9-2.2-12-1.4-15-1.2L-12.6.2L-13.4 1L-10.6 1.8L-10.8 2.8C-6 4.4-.6 4.6 1.6 1.4Z"
              />
              <Sheet
                tone="bird-plume"
                edge={0}
                d="M-3.6 3.6C-3-.4-7.6-1.6-15-1.2L-12.6.2L-13.4 1L-10.6 1.8L-10.8 2.8C-8.6 3.4-6 3.8-3.6 3.6Z"
              />
            </Cast>
            <Sheet tone="star" edge={0} d={prick(-2, 0.8, 2.1)} />
          </Cut>
        </Goose>
        <Goose className="wing-near">
          <OpenWing />
        </Goose>
      </Goose>
    </Goose>
    <Goose className="wire">
      <Cut>
        <path className="perseids-line perseids-wire" d={WIRE} />
      </Cut>
    </Goose>
    {names.map((name) => (
      <Goose key={name} className={`spark-${name}`}>
        <Spark />
      </Goose>
    ))}
    {["a", "b", "c"].map((name) => (
      <Goose key={name} className={`dust-${name}`}>
        <Spark />
      </Goose>
    ))}
    <Goose className="star">
      <Spark />
    </Goose>
  </Ledge>
);
