// The fox at the telescope that misses the finest meteor of the night. The score is
// scripts/seasonal-scenes/scores/perseids/fox.mjs.
import { Cast, Fold, Sheet, star } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SeasonalArtProps } from "../../theme";
import { Halo, Spark, Streak } from "./sparks";
import { ComposerWing } from "./trims";

const Fox = ({ className, children }: PartProps) => (
  <Part className={`perseids-fox-${className}`}>{children}</Part>
);

/** A leg hangs from its hip. The shin has the dark stocking and the paw. */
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
            tone={far ? "fox-far" : "sock"}
            edge={0}
            d="M-1.2-.9C-.4-1.5.9-1.4 1.3-.6L1 2.9C1.9 3.1 2.8 3.7 2.9 5H-1C-1.3 3.2-1.5 1-1.2-.9Z"
          />
        </Cut>
      </Fox>
      <Cut>
        <Sheet
          tone={far ? "fox-far" : "fox"}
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

const EAR = "M-2.1.9C-1.9-1.6-1.2-3.9-.2-5.6 1.4-4 2.4-1.8 2.6.6Z";
const Side = () => (
  <Fox className="side">
    <Fox className="ear-far">
      <Cut>
        <Sheet tone="fox-far" d={EAR} />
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
        tone="sock"
        edge={0}
        d="M11.6-1.9C12.8-2.2 13.9-1.4 13.6-.5 13.2.2 12.2 0 11.8-.6Z"
      />
    </Cut>
    <Fox className="eye">
      <Cut>
        <circle className="perseids-eye" r="0.95" />
      </Cut>
    </Fox>
    <Fox className="ear-near">
      <Cut>
        <Sheet tone="fox" d={EAR} />
        <Sheet
          tone="sock"
          edge={0}
          d="M-1.3-2.8-.2-5.6C.7-4.7 1.4-3.6 1.8-2.4.8-2-.4-2.1-1.3-2.8Z"
        />
      </Cut>
    </Fox>
  </Fox>
);

const Front = () => (
  <Fox className="front">
    <Fox className="ear-left">
      <Cut>
        <Sheet
          tone="fox"
          d="M-2.6 1.8C-3-1.4-2.9-4-2.2-6.4.2-5.2 2.2-2.8 3 .4Z"
        />
        <Sheet
          tone="sock"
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
          tone="sock"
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
    </Cut>
    <Fox className="eye-left">
      <Cut>
        <circle className="perseids-eye" r="1.05" />
      </Cut>
    </Fox>
    <Fox className="eye-right">
      <Cut>
        <circle className="perseids-eye" r="1.05" />
      </Cut>
    </Fox>
  </Fox>
);

const small = star({ r: 3.4 });
/** The star that comes down is a warm one: nobody can overlook it. */
const Small = () => (
  <Cut>
    <Halo r={9} strength={0.8} hue="shine" />
    <Cast step={1}>
      <Fold tone="moon" {...small} />
    </Cast>
  </Cut>
);

export const FoxScene = ({ intensity }: SeasonalArtProps) => (
  <Ledge className="perseids-paper" front={ComposerWing} intensity={intensity}>
    <Fox className="meteor">
      <Streak length={92} half={0.95} />
    </Fox>
    {["a", "b", "c"].map((name) => (
      <Fox key={name} className={`glint-${name}`}>
        <Spark />
      </Fox>
    ))}
    <Fox className="fox">
      <Fox className="body">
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
          <Fox className="nose-star">
            <Small />
          </Fox>
        </Fox>
      </Fox>
    </Fox>
    <Fox className="star">
      <Small />
    </Fox>
  </Ledge>
);
