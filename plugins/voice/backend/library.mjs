// The only door from the backend to the speaker library, which exists since
// dataSchema 2. A package of schema 1 is built without this file. Like in
// speech.mjs the builder rewrites the paths.

export { migrate1to2 } from "../migrations/migrate-1-to-2.mjs";
export {
  decodeWavForPreview,
  LibraryError,
  SpeakerLibrary,
} from "../src/library/library.mjs";
export { GAIN_DB, isGainDb } from "../src/library/state.mjs";
