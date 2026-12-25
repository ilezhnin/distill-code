// The only door from the backend to what Voice 0.2.0 added: voices cloned from
// the speaker library, and dictation. An older package is built without this
// file and all that it leads to. Like in speech.mjs the builder rewrites the
// paths.

export { CaptureError, Dictation } from "../src/capture/capture.mjs";
export { NEUTRAL, resolveClip } from "../src/emotion/emotion.mjs";
export { LIBRARY_COMMANDS, resolveSpeech, speakerFor } from "./commands.mjs";
export { SpeechInput } from "./stt-adapter.mjs";
export { CloneEngine } from "./tts-clone-adapter.mjs";
