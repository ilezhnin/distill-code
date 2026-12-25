import { Cast, Sheet } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SceneArtProps } from "./scene";

const Fox = ({ className, children }: PartProps) => (
  <Part className={`winter-fox-${className}`}>{children}</Part>
);

const crumbs = ["a", "b", "c", "d", "e", "f"];

/** A leg hangs from its hip. The shin has the black stocking and the paw. */
function Leg({
  name,
  far = false,
  hind = false,
}: {
  name: string;
  far?: boolean;
  hind?: boolean;
}) {
  return (
    <Fox className={name}>
      <Fox className={`${name}-shin`}>
        <Cut>
          <Sheet
            tone={far ? "far" : "sock"}
            edge={0}
            d="M-1.2-.9C-.4-1.5.9-1.4 1.3-.6L1 2.9C1.9 3.1 2.8 3.7 2.9 5H-1C-1.3 3.2-1.5 1-1.2-.9Z"
          />
        </Cut>
      </Fox>
      <Cut>
        <Sheet
          tone={far ? "far" : "fox"}
          edge={0}
          d={
            hind
              ? "M-3.2-2.6C-1.4-4.4 2.4-4 3.4-1.4 3.8 1 2.2 3 1.3 5H-1.3C-1.4 3-4.2.4-3.2-2.6Z"
              : "M-2.2-2.4C-.8-3.4 1.6-3.2 2.4-1.4 2.6.8 1.6 3 1.2 5H-1.2C-1.2 3-2.6.4-2.2-2.4Z"
          }
        />
      </Cut>
    </Fox>
  );
}

const ear = "M-2.1.9C-1.9-1.6-1.2-3.9-.2-5.6 1.4-4 2.4-1.8 2.6.6Z";

function Side() {
  return (
    <Fox className="side">
      <Fox className="ear-far">
        <Cut>
          <Sheet tone="far" d={ear} />
        </Cut>
      </Fox>
      <Cut>
        <Sheet
          tone="fox"
          d="M-3 .6C-3.4-3.8-.2-6.8 3.6-6.6 6.2-6.4 7.4-4.6 8.8-3.2L12.9-1.4C13.1-.4 12.6.2 11.8.5L6.4 2.8C3.2 4-2.2 4.2-3 .6Z"
        />
        <Sheet
          tone="cream"
          edge={0}
          d="M12.9-1C9.8-1.2 7.6-1 6 .4 4.4 1.8 2.4 2.2.2 1.4 1.4 4.2 4.6 3.8 6.6 2.8L11.8.6Z"
        />
        <Sheet
          tone="soot"
          edge={0}
          d="M11.6-1.9C12.8-2.2 13.9-1.4 13.6-.5 13.2.2 12.2 0 11.8-.6Z"
        />
      </Cut>
      <Fox className="eye">
        <Cut>
          <circle className="winter-pupil" r="0.95" />
        </Cut>
      </Fox>
      <Fox className="ear-near">
        <Cut>
          <Sheet tone="fox" d={ear} />
          <Sheet
            tone="sock"
            edge={0}
            d="M-1.3-2.8-.2-5.6C.7-4.7 1.4-3.6 1.8-2.4.8-2-.4-2.1-1.3-2.8Z"
          />
        </Cut>
      </Fox>
    </Fox>
  );
}

function Front() {
  return (
    <Fox className="front">
      <Fox className="ear-left">
        <Cut>
          <Sheet
            tone="fox"
            d="M-2.6 1.8C-3-1.4-2.9-4-2.2-6.4.2-5.2 2.2-2.8 3 .4Z"
          />
          <Sheet
            tone="soot"
            edge={0}
            d="M-1.3.4C-1.6-1.4-1.5-2.9-1.2-4.2 0-3.2.9-1.8 1.3-.2Z"
          />
        </Cut>
      </Fox>
      <Fox className="ear-right">
        <Cut>
          <Sheet
            tone="fox"
            d="M2.6 1.8C3-1.4 2.9-4 2.2-6.4-.2-5.2-2.2-2.8-3 .4Z"
          />
          <Sheet
            tone="soot"
            edge={0}
            d="M1.3.4C1.6-1.4 1.5-2.9 1.2-4.2 0-3.2-.9-1.8-1.3-.2Z"
          />
        </Cut>
      </Fox>
      <Cut>
        <Sheet
          tone="fox"
          d="M-7.6-3.4C-6-7.2 6-7.2 7.6-3.4 8.4-.6 5 2.8 1.8 5.6 .8 6.4-.8 6.4-1.8 5.6-5 2.8-8.4-.6-7.6-3.4Z"
        />
        <Sheet
          tone="cream"
          edge={0}
          d="M-7.7-1.8C-4.6-2.4-1.8-.8 0 2.6 1.8-.8 4.6-2.4 7.7-1.8 7.2 1 4.4 3.4 1.8 5.6.8 6.4-.8 6.4-1.8 5.6-4.4 3.4-7.2 1-7.7-1.8Z"
        />
        <Sheet
          tone="soot"
          edge={0}
          d="M-1.5 4C-1 3.2 1 3.2 1.5 4 1.5 5.2.6 5.9 0 5.9-.6 5.9-1.5 5.2-1.5 4Z"
        />
      </Cut>
      <Fox className="eyes">
        <Cut>
          <circle className="winter-pupil" cx="-3.1" r="1" />
          <circle className="winter-pupil" cx="3.1" r="1" />
        </Cut>
      </Fox>
      <Fox className="nose-snow">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snow"
              d="M-3.7 1.5C-4.1-.1-3-1-2-.8-2-2.7-1.1-4 .2-3.9 1.5-3.8 2.1-2.7 2-1 3.2-1.1 4.1 0 3.7 1.4 2 2.4-2.1 2.6-3.7 1.5Z"
            />
          </Cast>
        </Cut>
      </Fox>
    </Fox>
  );
}

function Mouse() {
  return (
    <Fox className="mouse">
      <Fox className="mouse-side">
        <Cut>
          <Sheet
            tone="mouse"
            d="M-5.6 8C-6.4 2.4-4-1.4-.4-1.8 2.6-2 5 .2 7.4 3 6.6 4.8 4.6 5 3.4 8Z"
          />
          <Sheet
            tone="mouse"
            d="M-4.6-1.8C-4.6-3.8-3.2-5-1.6-5 0-5 1.2-3.8 1.2-2.2 1.2-.4 0 .8-1.6.8-3.4.8-4.6-.2-4.6-1.8Z"
          />
          <circle className="winter-pupil" cx="3" cy="1.2" r="0.85" />
          <circle className="winter-rose" cx="7.2" cy="3" r="0.9" />
        </Cut>
      </Fox>
      <Fox className="mouse-front">
        <Cut>
          <Sheet
            tone="mouse"
            d="M-7-2.6C-7-4.6-5.6-5.8-4-5.8-2.4-5.8-1.2-4.6-1.2-2.8-1.2-1-2.4.2-4 .2-5.8.2-7-1-7-2.6Z"
          />
          <Sheet
            tone="mouse"
            d="M1.2-2.6C1.2-4.6 2.6-5.8 4.2-5.8 5.8-5.8 7-4.6 7-2.8 7-1 5.8.2 4.2.2 2.4.2 1.2-1 1.2-2.6Z"
          />
          <Sheet
            tone="mouse"
            d="M-5 8C-5.6 2-3.4-1.8 0-1.8 3.4-1.8 5.6 2 5 8Z"
          />
          <circle className="winter-pupil" cx="-2" cy="1.6" r="0.85" />
          <circle className="winter-pupil" cx="2" cy="1.6" r="0.85" />
          <circle className="winter-rose" cy="3.4" r="0.95" />
        </Cut>
      </Fox>
    </Fox>
  );
}

export function FoxPounce({ front, intensity }: SceneArtProps) {
  return (
    <Ledge className="winter-puppets" front={front} intensity={intensity}>
      <Fox className="bank">
        <Cut>
          <Sheet
            tone="drift"
            d="M-4 40V31.6C18 29.8 40 29.4 66 29.6 92 29.8 104 30.4 122 29.6 138 28.8 146 27 160 27 176 27 184 29.4 200 30 214 30.6 226 31.6 238 33.6V40Z"
          />
        </Cut>
      </Fox>
      <Fox className="fox">
        <Leg name="hind-far" far hind />
        <Leg name="fore-far" far />
        <Fox className="tail">
          <Cut>
            <Sheet
              tone="fox"
              d="M1.4-1.6C-1.4-2.4-5-3.4-8.6-3.2-9.6-1.2-9.6 1.6-8.6 3.2-5 3.2-1.6 2.6 1 1.4Z"
            />
          </Cut>
          <Fox className="brush">
            <Cut>
              <Sheet
                tone="fox"
                d="M1.6-3.1C-1.6-3.8-5-3.2-7-1.4L-6.4 2.4C-4 3.8-1 3.9 1.6 3.1 2.6 1.2 2.6-1.2 1.6-3.1Z"
              />
              <Sheet
                tone="cream"
                edge={0}
                d="M-4.8-2.8C-7.4-2.4-9.8-.8-11.4 1.2-9 2.6-6.6 3.2-4.4 3.2-5.2 2-4-.2-5.4-1Z"
              />
            </Cut>
          </Fox>
        </Fox>
        <Cut>
          <Sheet
            tone="fox"
            d="M-9.8-2.8C-6.4-5-1-4.6 3-4.8 7-5 10.2-3.6 10.6-.8 10.8 2 9 4.8 6.2 5 3.2 5 1 3.2-1.6 3.2-4 3.2-5.6 4.8-8.2 4.4-10.8 3.8-11.8-1.2-9.8-2.8Z"
          />
          <Sheet
            tone="cream"
            edge={0}
            d="M10.7-.6C10.8 2 9 4.8 6.2 5 5.4 5 4.6 4.8 3.8 4.4 6.6 3.8 7.6 1.4 8.8-1Z"
          />
        </Cut>
        <Leg name="hind-near" hind />
        <Leg name="fore-near" />
        <Fox className="head">
          <Side />
          <Front />
        </Fox>
      </Fox>
      <Mouse />
      <Fox className="bump">
        <Cut>
          <Sheet tone="snow" d="M-9 5C-6 3.6-4.4-.2 0-.2 4.4-.2 6 3.6 9 5Z" />
        </Cut>
      </Fox>
      {crumbs.map((crumb) => (
        <Fox key={crumb} className={`crumb-${crumb}`}>
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="snow"
                d="M-1.5.2C-1.6-1-.6-1.6.3-1.4 1.4-1.3 1.8-.3 1.4.7.9 1.6-1.1 1.5-1.5.2Z"
              />
            </Cast>
          </Cut>
        </Fox>
      ))}
      <Fox className="heap">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snow"
              d="M88 40C96 33.4 112 31.6 126 31.2 140 30.8 148 27.8 160 27.8 172 27.8 180 31.4 192 32.6 200 33.4 208 35 212 40Z"
            />
          </Cast>
        </Cut>
      </Fox>
    </Ledge>
  );
}
