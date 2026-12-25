import { Cast, Sheet } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SceneArtProps } from "./scene";

const Man = ({ className, children }: PartProps) => (
  <Part className={`winter-snowman-${className}`}>{children}</Part>
);

const crumbs = ["a", "b", "c", "d", "e", "f"];
const flakes = ["a", "b", "c", "d"];

/** A ball that lies on its pin. */
const ball = (radius: number) =>
  `M${-radius} ${-radius}A${radius} ${radius} 0 0 1 ${radius} ${-radius} ${radius} ${radius} 0 0 1 ${-radius} ${-radius}Z`;

/** A twig that sticks in the snow. Two joints, so it can greet. */
function Arm({ side }: { side: "left" | "right" }) {
  return (
    <Man className={side}>
      <Man className={`${side}-arm`}>
        <Cut>
          <Sheet tone="twig" edge={0} d="M-.8-2.4H.8L.65 5.6H-.65Z" />
        </Cut>
        <Man className={`${side}-arm-shin`}>
          <Twig />
        </Man>
      </Man>
    </Man>
  );
}

const Twig = () => (
  <Cut>
    <Sheet
      tone="twig"
      edge={0}
      d="M-.65-.4H.65L.6 2.6 2.7 4.7 1.9 5.5.4 4.2.5 6.8H-.6L-.5 4.4-2 5.7-2.7 4.9-.6 2.8Z"
    />
  </Cut>
);

const Hat = () => (
  <Cut>
    <Sheet tone="soot" d="M-4-1.2-4.5-5.1C-2.6-5.7 2.6-5.7 4.5-5.1L4-1.2Z" />
    <Sheet
      tone="berry"
      edge={0}
      d="M-4.15-3.2C-2-2.6 2-2.6 4.15-3.2L3.9-.8H-3.9Z"
    />
    <Sheet
      tone="soot"
      d="M-6.9-1.2C-4-.6 4-.6 6.9-1.2 7.4 0 6.4.6 5 .7 2 1.1-2 1.1-5 .7-6.4.6-7.4 0-6.9-1.2Z"
    />
  </Cut>
);

export function SnowmanBuild({ front, intensity }: SceneArtProps) {
  return (
    <Ledge className="winter-puppets" front={front} intensity={intensity}>
      <Man className="bank">
        <Cut>
          <Sheet
            tone="drift"
            d="M-4 40V31.4C18 30 44 29.8 70 29.8 100 29.8 126 30.4 139 29.8 144 29.4 145.6 25.8 149 25.4 154 25.2 162 29.2 176 29.8 200 30.4 224 31.2 238 33.6V40Z"
          />
        </Cut>
      </Man>
      <Man className="lost-hat">
        <Hat />
      </Man>
      <Man className="hand">
        <Twig />
      </Man>
      <Man className="man">
        <Man className="base">
          <Cut>
            <Cast step={1}>
              <Sheet tone="snow" d={ball(7.4)} />
            </Cast>
            <Sheet
              tone="dent"
              edge={0}
              d="M5.67-12.16A7.4 7.4 0 0 1-4.76-1.73 9.8 9.8 0 0 0 5.67-12.16Z"
            />
          </Cut>
          {/* The light stays where it is, and what sticks to the ball goes round. */}
          <Man className="base-marks">
            <Cut>
              <Sheet
                tone="dent"
                edge={0}
                d="M-5.6-1.2C-5-3.6-3.4-5-1.4-5.6-2.8-4.4-3.8-3.2-4.4-1.2-4.8-.2-5.8-.2-5.6-1.2Z"
              />
              <Sheet
                tone="dent"
                edge={0}
                d="M-3.6 3C-2.8 2.4-1.6 2.8-1.2 3.8-2 4.6-3.4 4.2-3.6 3Z"
              />
              <circle className="winter-pupil" cx="0.6" cy="-2" r="0.95" />
              <circle className="winter-pupil" cx="0.8" cy="1.8" r="0.95" />
            </Cut>
          </Man>
        </Man>
        <Man className="rider">
          <Arm side="left" />
          <Arm side="right" />
          <Man className="head">
            <Cut>
              <Cast step={1}>
                <Sheet tone="snow" d={ball(5.3)} />
              </Cast>
              <Sheet
                tone="dent"
                edge={0}
                d="M4.06-8.71A5.3 5.3 0 0 1-3.41-1.24 7.1 7.1 0 0 0 4.06-8.71Z"
              />
            </Cut>
            <Man className="head-marks">
              <Man className="eyes">
                <Cut>
                  <circle className="winter-pupil" cx="-2.1" r="1" />
                  <circle className="winter-pupil" cx="2.1" r="1" />
                </Cut>
              </Man>
            </Man>
            <Man className="carrot">
              <Cut>
                <Sheet
                  tone="carrot"
                  d="M-.6-1.5C.6-1.7 4.4-.6 7.4.6 4.4 1.2.8 1.7-.6 1.4-1.4.6-1.4-.8-.6-1.5Z"
                />
              </Cut>
            </Man>
            <Man className="hat">
              <Hat />
            </Man>
          </Man>
          <Man className="scarf">
            <Man className="scarf-tail">
              <Cut>
                <Sheet
                  tone="berry"
                  d="M-1.7-.8H1.6L2.2 6.6 1.2 6 .3 7-.6 6.2-1.5 7.2Z"
                />
              </Cut>
            </Man>
            <Cut>
              <Sheet
                tone="berry"
                d="M-5-1.6C-2.4-.2 2.6-.2 5.2-1.6 5.9-.4 5.9.8 5.4 1.7 2.4 3-2.2 3-5.2 1.7-5.7.8-5.7-.4-5-1.6Z"
              />
            </Cut>
          </Man>
        </Man>
      </Man>
      <Man className="drift">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snow"
              d="M70 42C84 33.4 95 30.3 108 29.9 122 29.6 132 32.4 146 33 160 33.6 170 35 180 42Z"
            />
          </Cast>
        </Cut>
      </Man>
      {/* The wind that brings everything. */}
      {flakes.map((flake) => (
        <Man key={flake} className={`flake-${flake}`}>
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="snow"
                edge={0}
                d="M-3.2.3C-2-.5.4-.9 1.4-.5 2-.2 1.8.4 1.1.6-.2.9-2 .9-3.2.3Z"
              />
            </Cast>
          </Cut>
        </Man>
      ))}
      {crumbs.map((crumb) => (
        <Man key={crumb} className={`crumb-${crumb}`}>
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="snow"
                d="M-1.5.2C-1.6-1-.6-1.6.3-1.4 1.4-1.3 1.8-.3 1.4.7.9 1.6-1.1 1.5-1.5.2Z"
              />
            </Cast>
          </Cut>
        </Man>
      ))}
    </Ledge>
  );
}
