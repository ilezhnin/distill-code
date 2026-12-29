// The black cat of the big picture as a paper puppet, for both scenes. It is drawn
// looking to the right, one unit is 1 px.
import { Sheet } from "../../kit";
import { Cut, Part, type PartProps } from "../../kit/puppet/puppet";

/** A part of a scene: `friday-<scene>-<name>`. */
const partOf =
  (scene: string) =>
  ({ className, children }: PartProps) => (
    <Part className={`friday-${scene}-${className}`}>{children}</Part>
  );

const SKULL =
  "M-7.5 5C-10-.2-9.6-5-6.4-7.6C-4-9.6.6-9.8 3.4-8.8C5.6-8.2 6.8-7.4 7.4-6.6C8.6-5 9-3.2 9.6-1.8C10.8-1 12 .1 12 1.4C12 3.2 10.6 4.7 8.6 5.3C5.4 7.6-3.6 9.2-7.5 5Z";
const EAR_NEAR =
  "M-3.6 2.4L-3.4-7.4C0-5.6 2.8-2.8 4.2.8C2.4 3.2-1.2 3.8-3.6 2.4Z";
const EAR_FAR =
  "M-2.4 1.6L-1.2-6.2C1.2-4 2.6-1.4 2.8 1.6C1.2 2.8-1.2 2.8-2.4 1.6Z";
const EYE = "M2.4-1.2C3.4-4 6.6-4.5 8.4-2.5C7.4.4 4.1 1 2.4-1.2Z";
const PUPIL = "M5.4-3.9C6.4-2.9 6.4-1 5.5-.2C4.7-1.2 4.6-2.9 5.4-3.9Z";

const FACE =
  "M-7.4 1.6C-7.8-3.6-5-6.8 0-6.8S7.8-3.6 7.4 1.6C7 5.4 3.4 7.4 0 7.4S-7 5.4-7.4 1.6Z";
const EAR_LEFT =
  "M-2.4 2.6L-2.4-5C.2-3.6 2.4-1.4 3.2 1.2C1.6 3-.8 3.6-2.4 2.6Z";
const EAR_RIGHT =
  "M2.4 2.6L2.4-5C-.2-3.6-2.4-1.4-3.2 1.2C-1.6 3 .8 3.6 2.4 2.6Z";
const EYES =
  "M-5.6-.8C-4.7-3.2-1.9-3.2-1-.3C-2.1 1.7-4.6 1.4-5.6-.8ZM1-.3C1.9-3.2 4.7-3.2 5.6-.8C4.6 1.4 2.1 1.7 1-.3Z";
const PUPILS =
  "M-3.4-2.4C-2.6-1.6-2.6 0-3.4.8C-4.2 0-4.2-1.6-3.4-2.4ZM3.4-2.4C4.2-1.6 4.2 0 3.4.8C2.6 0 2.6-1.6 3.4-2.4Z";
const NOSE = "M-1.1 2.2H1.1L0 3.5Z";

/** Px of the puppet for one unit of the head, which is drawn as large as in the
 * picture. */
const HEAD = 0.47;
const FRONT = 0.66;

/** Its head with two cards, one from the side and one that looks at the reader. */
export function CatHead({
  scene,
  name = "",
}: {
  scene: string;
  name?: string;
}) {
  const Piece = partOf(name ? `${scene}-${name}` : scene);
  return (
    <>
      <Piece className="side">
        <Piece className="ear-far">
          <Cut unit={HEAD}>
            <Sheet tone="cat-far" d={EAR_FAR} />
          </Cut>
        </Piece>
        <Cut unit={HEAD}>
          <Sheet tone="cat" d={SKULL} />
        </Cut>
        <Piece className="ear-near">
          <Cut unit={HEAD}>
            <Sheet tone="cat" d={EAR_NEAR} />
          </Cut>
        </Piece>
        <Piece className="eye">
          <Cut unit={HEAD}>
            <g transform="translate(-5.4 2)">
              <Sheet tone="eye" edge={0} d={EYE} />
              <Sheet tone="pupil" edge={0} d={PUPIL} />
            </g>
          </Cut>
        </Piece>
      </Piece>
      <Piece className="front">
        <Piece className="ear-left">
          <Cut unit={FRONT}>
            <Sheet tone="cat" d={EAR_LEFT} />
          </Cut>
        </Piece>
        <Piece className="ear-right">
          <Cut unit={FRONT}>
            <Sheet tone="cat" d={EAR_RIGHT} />
          </Cut>
        </Piece>
        <Cut unit={FRONT}>
          <Sheet tone="cat" d={FACE} />
          <Sheet tone="cat-ear" edge={0} d={NOSE} />
        </Cut>
        <Piece className="eyes">
          <Cut unit={FRONT}>
            <Sheet tone="eye" edge={0} d={EYES} />
            <Sheet tone="pupil" edge={0} d={PUPILS} />
          </Cut>
        </Piece>
      </Piece>
    </>
  );
}

const THIGH =
  "M-3.2-2.8C-1.6-4.6 2.4-4 3-1.4C3.4 1.2 1.9 3.4 1.15 5.5H-1.15C-1.2 3.3-4.2.6-3.2-2.8Z";
const UPPER =
  "M-1.9-2.4C-.6-3.2 1.5-3 1.9-1.2C2.1 1 1.3 3.4 1.05 5.5H-1.05C-1 3.3-2.2.6-1.9-2.4Z";
const SHIN =
  "M-1.05-.7C-.4-1.3.8-1.2 1.05-.5L.85 3.5C1.9 3.6 2.7 4.2 2.7 5.4H-.95C-1.1 3.6-1.35 1.2-1.05-.7Z";
const BODY =
  "M-10.4-2.2C-9.2-4.6-5.8-4.8-2.2-4C1-3.4 3.4-4.2 5.6-6C7.4-7.6 10.4-7.8 11.4-5.6C12.2-3.6 11.8-1 10.6 1C9.2 3.4 7 4 4.6 3.6C1.6 3 -.6 2 -3 2.4C-5.2 2.8-6.8 4.2-9 3.6C-11.4 2.8-11.4-.2-10.4-2.2Z";
/** Three pieces of a tail that points to the left. */
const TAIL = [
  "M1.2-1.7C-1.6-2-4.4-1.8-6.6-1.5C-7.6-.8-7.6.8-6.6 1.5C-4.4 1.8-1.4 2 1 1.7C1.9.8 1.9-.8 1.2-1.7Z",
  "M.8-1.5C-1.6-1.6-4-1.5-6-1.3C-7-.7-7 .7-6 1.3C-4 1.5-1.6 1.6.8 1.5C1.6.7 1.6-.7.8-1.5Z",
  "M.7-1.3C-1.6-1.4-3.6-1.3-5.2-1.1C-6.6-.6-6.6.6-5.2 1.1C-3.6 1.3-1.6 1.4.7 1.3C1.4.6 1.4-.6.7-1.3Z",
] as const;

/** The whole cat, for a scene in which it walks. */
export function WalkingCat({ scene }: { scene: string }) {
  const Piece = partOf(scene);
  const leg = (name: string, hind: boolean, far: boolean) => (
    <Piece className={name}>
      <Piece className={`${name}-shin`}>
        <Cut>
          <Sheet tone={far ? "cat-far" : "cat-leg"} edge={0.3} d={SHIN} />
        </Cut>
      </Piece>
      <Cut>
        <Sheet
          tone={far ? "cat-far" : "cat-leg"}
          edge={0}
          d={hind ? THIGH : UPPER}
        />
      </Cut>
    </Piece>
  );
  return (
    <Piece className="cat">
      {leg("hind-far", true, true)}
      {leg("fore-far", false, true)}
      <Piece className="tail">
        <Cut>
          <Sheet tone="cat-leg" edge={0.2} d={TAIL[0]} />
        </Cut>
        <Piece className="tail-mid">
          <Cut>
            <Sheet tone="cat-leg" edge={0.2} d={TAIL[1]} />
          </Cut>
          <Piece className="tail-tip">
            <Cut>
              <Sheet tone="cat-leg" edge={0.2} d={TAIL[2]} />
            </Cut>
          </Piece>
        </Piece>
      </Piece>
      <Cut>
        <Sheet tone="cat" d={BODY} />
      </Cut>
      {leg("hind-near", true, false)}
      {leg("fore-near", false, false)}
      <Piece className="head">
        <CatHead scene={scene} />
      </Piece>
    </Piece>
  );
}
