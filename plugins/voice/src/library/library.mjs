// The speakers of Voice: for each one reference recordings with the exact text
// that is said in them, and the personas that speak with this voice.
//
//   <dataDir>/state.json                    everything but the sound
//   <dataDir>/library/clips/<sha256>.wav    one recording, never changed
//
// A clip is known by the SHA-256 of its file. The same recording is taken only
// once, so it cannot stand for two emotions or two speakers, and purging a clip
// always removes its sound.

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { EMOTIONS } from "../emotion/emotion.mjs";
import {
  checkState,
  emptyState,
  isGainDb,
  isName,
  isPersonaId,
  isTranscript,
  LibraryError,
  onDisk,
  readStateFile,
  replaceFile,
  writeState,
} from "./state.mjs";
import { decodeWavForPreview, describeWav } from "./wav.mjs";

export { decodeWavForPreview, LibraryError };

/**
 * @typedef {object} Clip
 * @property {string} sha256 Of the file. It is the id of the clip.
 * @property {string} emotion One of `EMOTIONS`.
 * @property {string} transcript Exactly as it was given.
 * @property {number} bytes The size of the file.
 * @property {number} sampleRate
 * @property {number} channels
 * @property {number} bitsPerSample
 * @property {number} durationMs
 * @property {number} [gainDb] From -12 to 12. Only a clip that was given one
 *   has it.
 *
 * @typedef {object} Speaker
 * @property {string} id
 * @property {string} name
 * @property {readonly Clip[]} clips Oldest first.
 */

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function check(valid, code) {
  if (!valid) throw new LibraryError(code);
}

export class SpeakerLibrary {
  #dataDir;
  #state;

  /**
   * Reads the state. A folder without one is a new library, and nothing is
   * written before the first change.
   */
  static open(dataDir) {
    const library = new SpeakerLibrary();
    library.#dataDir = dataDir;
    const state = readStateFile(dataDir);
    library.#state = checkState(state === undefined ? emptyState() : state);
    return library;
  }

  /** The settings that schema 1 kept. The app's own settings come first. */
  get settings() {
    return structuredClone(this.#state.settings);
  }

  /** @returns {Speaker[]} */
  get speakers() {
    return structuredClone(this.#state.speakers);
  }

  /** @returns {Record<string, string>} The id of the speaker by persona. */
  get bindings() {
    return structuredClone(this.#state.speakerBindings);
  }

  /** The speaker that a persona is bound to, or null. */
  speakerOf(persona) {
    const { speakerBindings, speakers } = this.#state;
    if (!Object.hasOwn(speakerBindings, persona)) return null;
    const id = speakerBindings[persona];
    return structuredClone(speakers.find((speaker) => speaker.id === id));
  }

  /** @returns {string} The id of the new speaker. */
  addSpeaker(name) {
    check(isName(name), "invalid_speaker");
    const speaker = { id: randomUUID(), name, clips: [] };
    this.#save({ speakers: [...this.#state.speakers, speaker] });
    return speaker.id;
  }

  renameSpeaker(speakerId, name) {
    const speaker = this.#speaker(speakerId);
    check(isName(name), "invalid_speaker");
    this.#saveSpeaker(speaker, { name });
  }

  /**
   * Removes a speaker for good, with every recording and every binding to it.
   * The sounds go first and the state is saved once: when it fails half way the
   * speaker is still listed, and deleting it again finishes the work.
   */
  deleteSpeaker(speakerId, onPurge) {
    const speaker = this.#speaker(speakerId);
    onPurge?.();
    for (const { sha256: digest } of speaker.clips) {
      onDisk(() => rmSync(this.#pathOf(digest), { force: true }));
    }
    const { speakers, speakerBindings } = this.#state;
    this.#save({
      speakers: speakers.filter((entry) => entry !== speaker),
      speakerBindings: Object.fromEntries(
        Object.entries(speakerBindings).filter(([, id]) => id !== speakerId),
      ),
    });
  }

  /** Lets a persona speak with this voice, instead of any other so far. */
  bind(persona, speakerId) {
    check(isPersonaId(persona), "invalid_persona");
    this.#speaker(speakerId);
    this.#saveBindings((bindings) => bindings.set(persona, speakerId));
  }

  unbind(persona) {
    this.#saveBindings((bindings) => bindings.delete(persona));
  }

  /**
   * @param {string} speakerId
   * @param {{ emotion: string, transcript: string, wav: Buffer, gainDb?: number }} recording
   * @returns {Clip}
   */
  addClip(speakerId, { emotion, transcript, wav, gainDb }) {
    const speaker = this.#speaker(speakerId);
    check(EMOTIONS.includes(emotion), "invalid_emotion");
    check(isTranscript(transcript), "invalid_transcript");
    check(gainDb === undefined || isGainDb(gainDb), "invalid_gain");
    const format = describeWav(wav);
    const digest = sha256(wav);
    const clip = {
      sha256: digest,
      emotion,
      transcript,
      bytes: wav.length,
      ...format,
      ...(gainDb === undefined ? {} : { gainDb }),
    };
    check(!this.#ownerOf(digest), "duplicate_clip");
    // The sound comes first: a clip without it would be damage.
    onDisk(() => mkdirSync(this.#clips, { recursive: true }));
    replaceFile(this.#pathOf(digest), wav);
    try {
      this.#saveSpeaker(speaker, { clips: [...speaker.clips, clip] });
    } catch (error) {
      onDisk(() => rmSync(this.#pathOf(digest), { force: true }));
      throw error;
    }
    return { ...clip };
  }

  /**
   * Removes a clip for good: its sound, its transcript and all that is known
   * about it. When it fails half way the clip is still listed, and purging it
   * again finishes the work.
   */
  purgeClip(digest, onPurge) {
    const speaker = this.#ownerOf(digest);
    check(speaker, "unknown_clip");
    onPurge?.();
    onDisk(() => rmSync(this.#pathOf(digest), { force: true }));
    this.#saveSpeaker(speaker, {
      clips: speaker.clips.filter((clip) => clip.sha256 !== digest),
    });
  }

  /** The file of a clip, for an engine that takes a path. */
  pathOf(digest) {
    check(this.#ownerOf(digest), "unknown_clip");
    return this.#pathOf(digest);
  }

  /** Whether the sound of a clip is there and is what was imported. */
  isIntact({ sha256: digest, bytes: size }) {
    let bytes;
    try {
      bytes = readFileSync(this.#pathOf(digest));
    } catch {
      return false;
    }
    return bytes.length === size && sha256(bytes) === digest;
  }

  get #clips() {
    return join(this.#dataDir, "library", "clips");
  }

  #pathOf(digest) {
    return join(this.#clips, `${digest}.wav`);
  }

  #speaker(id) {
    const speaker = this.#state.speakers.find((entry) => entry.id === id);
    check(speaker, "unknown_speaker");
    return speaker;
  }

  #ownerOf(digest) {
    return this.#state.speakers.find(({ clips }) =>
      clips.some((clip) => clip.sha256 === digest),
    );
  }

  #saveSpeaker(speaker, changes) {
    const speakers = this.#state.speakers.map((entry) =>
      entry === speaker ? { ...speaker, ...changes } : entry,
    );
    this.#save({ speakers });
  }

  #saveBindings(change) {
    const bindings = new Map(Object.entries(this.#state.speakerBindings));
    change(bindings);
    this.#save({ speakerBindings: Object.fromEntries(bindings) });
  }

  /** What is in memory changes only after the file has. */
  #save(changes) {
    const state = { ...this.#state, ...changes };
    writeState(this.#dataDir, state);
    this.#state = state;
  }
}
