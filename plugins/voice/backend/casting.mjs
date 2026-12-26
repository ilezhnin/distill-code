// The only door from the backend to who speaks with which recording: the
// commands of the speaker library and the choice of a clip for an emotion. A
// package gets it when it offers those commands and neither cloned voices of
// 0.2.0 nor dictation, which bring the same through expressive.mjs. Like in
// speech.mjs the builder rewrites the path.

export { NEUTRAL, resolveClip } from "../src/emotion/emotion.mjs";
export {
  checkSpeakers,
  LIBRARY_COMMANDS,
  resolveSpeech,
  speakerFor,
} from "./commands.mjs";
