import type { ReactNode } from "react";
import { Cast, Sheet } from "../../kit";
import { Cut, Ledge, Part, type PartProps } from "../../kit/puppet/puppet";
import type { SceneArtProps } from "./scene";

const Bird = ({ className, children }: PartProps) => (
  <Part className={`winter-bullfinch-${className}`}>{children}</Part>
);
const Card = ({ children }: { children: ReactNode }) => (
  <Cut unit={0.82}>{children}</Cut>
);

const clump =
  "M-5.6 1.8C-6.4-.6-4.6-2.2-2.9-2.1-1.8-4.2 1.9-4.6 3.3-2.5 5.2-2.9 6.8-1 5.9 1.4 3.4 2.8 1.4 1.8 0 2.4-1.6 3-3.8 2.8-5.6 1.8Z";
const crumbs = ["a", "b", "c", "d", "e", "f"];

/** The head in profile. Both heads are pinned at the neck. */
function Side() {
  return (
    <Bird className="side">
      <Card>
        <Sheet
          tone="beak"
          d="M5.8-6.6C8.4-6.4 10.4-5 10.9-3.2 9-2.4 7.2-2 5.6-1.8Z"
        />
        <Sheet
          tone="breast"
          d="M-4-4C-4-7.6-1.2-9.6 1.6-9.6 4.8-9.6 7.2-7.4 7.2-4.4 7.2-.8 4.8 2.2 1.4 2.2-1.8 2.2-4-.4-4-4Z"
        />
        <Sheet
          tone="soot"
          d="M-4.3-3.6C-4.9-7.8-1.8-10.4 1.8-10.4 5.6-10.4 7.9-7.8 7.8-4.4 7.7-2.6 7-1.4 6-.8 4.6-1.6 4-3 3.7-4.6 1.2-5.8-2-5.6-4.3-3.6Z"
        />
      </Card>
      <Bird className="eye">
        <Card>
          <circle className="winter-glint" r="1.1" />
        </Card>
      </Bird>
    </Bird>
  );
}

/** The head that looks at the reader. */
function Front() {
  return (
    <Bird className="front">
      <Card>
        <Sheet
          tone="breast"
          d="M-5.2-4C-5.2-7.6-2-9.6 1.2-9.6 4.6-9.6 7.6-7.6 7.6-4 7.6-.2 4.8 2.2 1.2 2.2-2.4 2.2-5.2-.2-5.2-4Z"
        />
        <Sheet
          tone="soot"
          d="M-5.4-4.4C-5.4-8.2-2.4-10.6 1.2-10.6 4.8-10.6 7.8-8.2 7.8-4.4 5.8-5 4.2-4 3.2-1.6 2.6-.4 1.8 0 1.2 0 .6 0-.2-.4-.8-1.6-1.8-4-3.4-5-5.4-4.4Z"
        />
        <Sheet tone="beak" d="M-1.2-4.2C.2-5 2.2-5 3.6-4.2L1.2-.6Z" />
      </Card>
      <Bird className="eyes">
        <Card>
          <circle className="winter-glint" cx="-3.1" r="1.1" />
          <circle className="winter-glint" cx="3.1" r="1.1" />
        </Card>
      </Bird>
    </Bird>
  );
}

const OpenWing = ({ tone }: { tone: string }) => (
  <Card>
    <Sheet
      tone={tone}
      d="M3.8-1.2C5.6 3.6 2.4 10.8-9.4 15.6-9.6 14.2-10 13.2-10.6 12.2-11.8 11.6-12.6 10.6-13 9.4-11 6-8.2 1.4-4.6-1.8-2-3.2 1.8-3.2 3.8-1.2Z"
    />
    <Sheet
      tone="snow"
      edge={0}
      d="M-9.2 5C-5.6 3.8-.6 3.8 4.2 5.2L3.2 7.6C-1 6.4-6 6.4-11 7.6Z"
    />
  </Card>
);

export function Bullfinch({ front, intensity }: SceneArtProps) {
  return (
    <Ledge className="winter-puppets" front={front} intensity={intensity}>
      <Bird className="bank">
        <Cut>
          <Sheet
            tone="drift"
            d="M-4 40V32C20 30.6 44 32 66 30.8 84 29.8 94 28.4 112 28.4 130 28.4 142 29.8 160 30.8 184 32 206 31.2 238 33.6V40Z"
          />
        </Cut>
      </Bird>
      <Bird className="hollow">
        <Cut>
          <Sheet tone="hollow" edge={0} d="M-9 8V-2.6C-5-3.4 5-3.4 9-2.6V8Z" />
        </Cut>
      </Bird>
      <Bird className="bird">
        <Bird className="legs">
          <Card>
            <Sheet
              tone="twig"
              edge={0}
              d="M-2.5 0H-1.2L-.8 3.6 1.5 4V5H-2.7V4L-1.9 3.6ZM2 0H3.3L3.7 3.6 6 4V5H1.8V4L2.6 3.6Z"
            />
          </Card>
        </Bird>
        <Bird className="body">
          <Bird className="far-wing">
            <OpenWing tone="mantle" />
          </Bird>
          <Bird className="tail">
            <Card>
              <Sheet tone="soot" d="M1.4-2.2L-9.6.2-8 1.9-9.4 4 1 2.4Z" />
              <Sheet tone="snow" d="M1.6-2.6L-2.6-1.6-3 1.8 1.4 2.4Z" />
            </Card>
          </Bird>
          <Card>
            <Sheet
              tone="breast"
              d="M-9.4 1.6C-9.4-5-4.6-8.6.8-8.6 6.4-8.6 9.6-4.6 9.6.4 9.6 5.4 5.6 8.6.2 8.6-5.4 8.6-9.4 6.4-9.4 1.6Z"
            />
            <Sheet
              tone="mantle"
              d="M3.4-8.2C-3-10-9.4-6-10.2 1.2-10.4 3.2-9.8 4.8-8.8 6-5.6 4.8-2.6 2-1-1.4.6-4.6 2-6.8 3.4-8.2Z"
            />
          </Card>
          <Bird className="head">
            <Side />
            <Front />
            <Bird className="cap">
              <Card>
                <Cast step={1}>
                  <Sheet tone="snow" d={clump} />
                </Cast>
              </Card>
            </Bird>
          </Bird>
          <Bird className="wing">
            <Bird className="wing-shut">
              <Card>
                <Sheet
                  tone="soot"
                  d="M-1.6-2.2C1.4-3.4 4.4-1.4 4 1.8 3 6-3.4 8.8-10.6 9-8.2 6.4-6.8-.2-1.6-2.2Z"
                />
                <Sheet
                  tone="snow"
                  edge={0}
                  d="M-5.4 1.6C-3-.2 0 .2 1.8 1.2L1 3.1C-1 2.2-3.8 2-6.4 4Z"
                />
              </Card>
            </Bird>
            <Bird className="wing-open">
              <OpenWing tone="soot" />
            </Bird>
          </Bird>
        </Bird>
      </Bird>
      <Bird className="crust">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snow"
              d="M62 40V37C82 35 95 27 112.4 27 129 27 143 35 162 37V40Z"
            />
          </Cast>
        </Cut>
      </Bird>
      <Bird className="crust-left">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snow"
              d="M-18 8V3.6C2 1.6 15-6.4 32.4-6.4L30.4-3.8 33.2-1.4 31.4 1.4 32.6 8Z"
            />
          </Cast>
        </Cut>
      </Bird>
      <Bird className="crust-right">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snow"
              d="M17 8V3.6C-2 1.6-16-6.4-32.6-6.4L-34.6-3.8-31.8-1.4-33.6 1.4-32.4 8Z"
            />
          </Cast>
        </Cut>
      </Bird>
      <Bird className="chunk-a">
        <Cut>
          <Cast step={1}>
            <Sheet
              tone="snow"
              d="M-2.8.6-1.4-1.7 1.3-1.9 2.9.3 1.2 1.8-1.5 1.7Z"
            />
          </Cast>
        </Cut>
      </Bird>
      <Bird className="chunk-b">
        <Cut>
          <Cast step={1}>
            <Sheet tone="snow" d="M-2.3-.7.2-1.8 2.4-.8 1.9 1.3-.9 1.6Z" />
          </Cast>
        </Cut>
      </Bird>
      {crumbs.map((crumb) => (
        <Bird key={crumb} className={`crumb-${crumb}`}>
          <Cut>
            <Cast step={1}>
              <Sheet
                tone="snow"
                d="M-1.5.2C-1.6-1-.6-1.6.3-1.4 1.4-1.3 1.8-.3 1.4.7.9 1.6-1.1 1.5-1.5.2Z"
              />
            </Cast>
          </Cut>
        </Bird>
      ))}
    </Ledge>
  );
}
