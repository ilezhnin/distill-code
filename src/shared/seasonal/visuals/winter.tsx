import type { CSSProperties } from "react";
import type { SeasonalStage } from "../calendar";
import type { SeasonalVisualTheme, SeasonalVisuals } from "./theme";
import "./winter.css";

function Snowfall() {
  return (
    <span className="winter-art">
      <span className="winter-flakes winter-flakes-far" />
      <span className="winter-flakes winter-flakes-near" />
      <span className="winter-flakes winter-flakes-crystal" />
    </span>
  );
}

function SnowCap() {
  return (
    <svg
      className="winter-art winter-cap"
      viewBox="0 0 200 7"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M0 6.2Q9 5.8 16 4.4T35 4.9Q43 5.8 55 4T82 4.5Q98 6.4 111 4.7T136 4.2Q149 5.7 160 3.8T181 4L200 6.2Z" />
      <path
        className="winter-cap-glint"
        d="M15 4.6Q23 3.5 32 4.6M103 5.1Q115 4 122 3.8M157 4.2Q166 2.8 175 3.6"
      />
      <path
        className="winter-cap-spark"
        d="M38 1v3m-1.5-1.5h3M146 1v3m-1.5-1.5h3"
      />
    </svg>
  );
}

function IceLedge() {
  return (
    <span className="winter-art winter-ledge">
      <SnowCap />
      <svg viewBox="0 0 46 7" aria-hidden="true" focusable="false">
        <path d="M1 2h44M6 2l1 4 2-4m5 0 1 3 1-3m8 0 1 4.5 2-4.5m6 0 1 3 1-3" />
      </svg>
    </span>
  );
}

function FrostFrame() {
  return (
    <span className="winter-art winter-frame">
      <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        <path d="M6 1v10M1.7 3.5l8.6 5M1.7 8.5l8.6-5M4.5 2.5 6 4l1.5-1.5M4.5 9.5 6 8l1.5 1.5" />
      </svg>
      <svg viewBox="0 0 12 12" aria-hidden="true" focusable="false">
        <path d="M6 1v10M2 3.5l8 5M2 8.5l8-5" />
      </svg>
    </span>
  );
}

function WinterToast() {
  return (
    <span className="winter-art winter-toast">
      <SnowCap />
      <svg viewBox="0 0 10 7" aria-hidden="true" focusable="false">
        <path d="M2 5.3c1.6-1 .2-3.6 2.5-4.1h1C7.8 1.7 6.4 4.3 8 5.3Zm2.4 1h1.2" />
      </svg>
    </span>
  );
}

const landings = [0.84, 1.85, 2.38];

function Bullfinch() {
  return (
    <span className="winter-art winter-scene">
      <svg
        className="winter-bullfinch"
        viewBox="0 0 34 24"
        aria-hidden="true"
        focusable="false"
      >
        <path className="winter-bullfinch-feet" d="m16 17-1 4h3m3-4-1 4h3" />
        <path
          className="winter-bullfinch-body"
          d="M12 13 3 10l3 6 8 1M28 7l5 2-5 2"
        />
        <path
          className="winter-bullfinch-body"
          d="M8 13c0-4 5-7 10-6 1-3 4-5 8-4 4 1 5 5 3 8-1 2-2 5-5 7-4 3-16 1-16-5Z"
        />
        <path
          className="winter-bullfinch-breast"
          d="M28 11c-3 0-6 1-9 4l-2 3c5 2 10-1 11-7Z"
        />
        <path
          className="winter-bullfinch-wing"
          d="M11 13c1-3 5-4 10-3-2 4-6 6-10 5m4-1 3-2"
        />
        <circle className="winter-bullfinch-eye" cx="26" cy="7" r="0.8" />
      </svg>
      {landings.map((landing, index) => (
        <svg
          key={landing}
          className="winter-landing"
          style={
            {
              left: 30 + index * 23,
              "--winter-delay": `${landing}s`,
            } as CSSProperties
          }
          viewBox="0 0 28 12"
          aria-hidden="true"
          focusable="false"
        >
          <path className="winter-tracks" d="M12 10l2 1m3-1 2 1" />
          <path
            className="winter-powder"
            d="m6 8 1-1m3 3 1-1m6-4 1-1m3 5 1-1m3-2 1-1"
          />
        </svg>
      ))}
    </span>
  );
}

const fireworks = [
  { edge: "right", offset: 33, delay: 2950, color: "gold" },
  { edge: "left", offset: 2, delay: 3350, color: "ice" },
  { edge: "right", offset: 1, delay: 3720, color: "ember" },
  { edge: "left", offset: 27, delay: 4120, color: "gold" },
  { edge: "right", offset: 44, delay: 4480, color: "ice" },
] as const;

function MidnightClock() {
  return (
    <span className="winter-art winter-scene">
      <svg
        className="winter-clock"
        viewBox="0 0 40 34"
        aria-hidden="true"
        focusable="false"
      >
        <g className="winter-clock-drop">
          <path className="winter-clock-thread" d="M20-23V9" />
          <circle className="winter-clock-ring" cx="20" cy="19" r="10" />
          <circle
            className="winter-clock-ring winter-clock-echo"
            cx="20"
            cy="19"
            r="10"
          />
          <path
            className="winter-clock-bow"
            d="M20 10C10 4 14 14 20 10 30 4 26 14 20 10Z"
          />
          <circle className="winter-clock-face" cx="20" cy="19" r="8.5" />
          <circle className="winter-clock-inset" cx="20" cy="19" r="6.8" />
          <path
            className="winter-clock-marks"
            d="M20 12.8v1.2m0 10v1.2m-6.2-6.2H15m10 0h1.2m-9.8-3.6.3.3m6.6 6.6.3.3m0-7.2-.3.3m-6.6 6.6-.3.3"
          />
          <path className="winter-clock-hour" d="M20 19v-3.2" />
          <path className="winter-clock-minute" d="M20 19v-5.5" />
          <circle className="winter-clock-pin" cx="20" cy="19" r=".8" />
          {[3, 2, 1].map((digit) => (
            <g
              key={digit}
              className="winter-clock-beat"
              style={
                {
                  "--winter-delay": `${800 + (3 - digit) * 700}ms`,
                } as CSSProperties
              }
            >
              <circle cx="20" cy="19" r="10" />
              <text x="5" y="22">
                {digit}
              </text>
            </g>
          ))}
        </g>
      </svg>
      {fireworks.map(({ edge, offset, delay, color }) => (
        <svg
          key={delay}
          className="winter-firework"
          data-winter-color={color}
          style={
            { [edge]: offset, "--winter-delay": `${delay}ms` } as CSSProperties
          }
          viewBox="0 0 30 34"
          aria-hidden="true"
          focusable="false"
        >
          <path
            className="winter-firework-rays"
            d="M15 1v7m0 4v1m0 4v1m0 4v7M1 15h7m4 0h1m4 0h1m4 0h7M5 5l5 5m10 10 5 5M5 25l5-5m10-10 5-5"
          />
          <g className="winter-confetti">
            <path d="m2 17 2-1 1 1-2 1Zm8-3 1-2 1 1-1 2Zm10 2 2-1 1 1-2 1Zm5-5 1-1 1 2-1 1Z" />
            <path d="m5 13 1-1 1 1-1 1Zm8 8 2-1 1 1-2 1Zm7-13 1-1 1 1-1 1Zm6 14 2-1 1 1-2 1Z" />
          </g>
        </svg>
      ))}
    </span>
  );
}

const bullfinch = { id: "bullfinch", durationMs: 4400, Art: Bullfinch };
const midnight = { id: "midnight-clock", durationMs: 6800, Art: MidnightClock };

const winter: SeasonalVisuals = {
  Atmosphere: Snowfall,
  ornaments: {
    composer: SnowCap,
    ledge: IceLedge,
    avatar: FrostFrame,
    toast: WinterToast,
  },
  scenes: [bullfinch],
};

export const winterWonderland: SeasonalVisualTheme = () => winter;

function festiveWinter(
  stage: SeasonalStage,
  scenes = winter.scenes,
): SeasonalVisuals {
  function trim(Art: typeof SnowCap) {
    return function FestiveTrim() {
      return (
        <span className="winter-trim" data-winter-stage={stage}>
          <Art />
        </span>
      );
    };
  }

  return {
    Atmosphere: Snowfall,
    ornaments: {
      composer: trim(SnowCap),
      ledge: trim(IceLedge),
      avatar: trim(FrostFrame),
      toast: trim(WinterToast),
    },
    scenes,
  };
}

const christmasStages = {
  ambient: winter,
  buildup: festiveWinter("buildup"),
  celebration: festiveWinter("celebration"),
  "new-year-countdown": festiveWinter("new-year-countdown", [
    midnight,
    bullfinch,
  ]),
  "new-year": festiveWinter("new-year", [midnight, bullfinch]),
  afterglow: festiveWinter("afterglow"),
} satisfies Record<SeasonalStage, SeasonalVisuals>;

export const christmasAndNewYear: SeasonalVisualTheme = (stage) =>
  christmasStages[stage];
