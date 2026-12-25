// Decides which recording of a speaker a segment is spoken with, before any
// sound is made. The first rule that applies decides:
//
//   1. an intact clip of the requested emotion
//   2. an intact neutral clip of the same speaker
//   3. silence, with an error code
//
// A clip of another emotion or of another speaker is never used instead.

export const NEUTRAL = "neutral";
/** The emotions a clip can have. */
export const EMOTIONS = Object.freeze([
  NEUTRAL,
  "warm",
  "excited",
  "serious",
  "sad",
  "playful",
]);

/**
 * @template {{ emotion: string }} Clip
 * @typedef {object} Resolution
 * @property {string} requested What was asked for, also when it is unknown.
 * @property {string | null} used The emotion of `clip`. Null means silence.
 * @property {Clip | null} clip
 * @property {null | "absent-neutral" | "corrupt-neutral"} error Why nothing
 *   may be spoken.
 * @property {null | "absent-emotion" | "corrupt-emotion"} cause Why it is not
 *   the requested emotion. It is there beside an `error` too.
 * @property {boolean} unknownLabel The label is none of `EMOTIONS` and counts
 *   as neutral.
 * @property {number} corruptSkipped Damaged clips that were passed over.
 */

/**
 * @template {{ emotion: string }} Clip
 * @param {object} options
 * @param {{ clips: readonly Clip[] }} options.speaker Its clips, oldest first.
 *   The oldest intact one is used.
 * @param {string} options.emotion
 * @param {(clip: Clip) => boolean} options.isIntact
 * @returns {Readonly<Resolution<Clip>>}
 */
export function resolveClip({ speaker, emotion: requested, isIntact }) {
  const unknownLabel = !EMOTIONS.includes(requested);
  const wanted = unknownLabel ? NEUTRAL : requested;
  let corruptSkipped = 0;

  /** The clip for an emotion, or in `state` why there is none. */
  function look(emotion) {
    let state = "absent";
    for (const clip of speaker.clips) {
      if (clip.emotion !== emotion) continue;
      if (isIntact(clip)) return { clip, state: "valid" };
      state = "corrupt";
      corruptSkipped += 1;
    }
    return { clip: null, state };
  }

  const own = look(wanted);
  const isSubstitute = !own.clip && wanted !== NEUTRAL;
  const found = isSubstitute ? look(NEUTRAL) : own;
  return Object.freeze({
    requested,
    used: found.clip?.emotion ?? null,
    clip: found.clip,
    error: found.clip ? null : `${found.state}-neutral`,
    cause: isSubstitute ? `${own.state}-emotion` : null,
    unknownLabel,
    corruptSkipped,
  });
}
