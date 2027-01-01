// Reads what a WAV file says about itself and refuses one that cannot serve as
// a reference recording: 16-bit PCM only, long and loud enough to hold speech.
// It also turns a recording into what the sound player takes.

import { isGainDb, LibraryError } from "./state.mjs";

/** Provisional: no engine that clones a voice has been chosen yet. */
const SAMPLE_RATE = { min: 16_000, max: 48_000 };
const DURATION_MS = { min: 1_000, max: 30_000 };
/** About -40 dBFS. A recording whose loudest sample is below has no speech. */
const MIN_PEAK = 328;

const PCM = 1;
const EXTENSIBLE = 0xfffe;
/** The rest of the sub-format of an extensible header, after its number. */
const SUBFORMAT = Buffer.from("000000001000800000aa00389b71", "hex");

function check(valid, reason) {
  if (!valid) throw new LibraryError("invalid_audio", reason);
}

function readChunks(bytes) {
  check(
    Buffer.isBuffer(bytes) &&
      bytes.length >= 12 &&
      bytes.toString("latin1", 0, 4) === "RIFF" &&
      bytes.toString("latin1", 8, 12) === "WAVE",
    "it is not a WAV file",
  );
  const chunks = new Map();
  let at = 12;
  while (at + 8 <= bytes.length) {
    const name = bytes.toString("latin1", at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    check(at + 8 + size <= bytes.length, "it is cut off");
    check(!chunks.has(name) || name === "LIST", "it has a part twice");
    chunks.set(name, bytes.subarray(at + 8, at + 8 + size));
    at += 8 + size + (size % 2);
  }
  return chunks;
}

function readFormat(fmt) {
  check(fmt?.length >= 16, "its format is missing");
  let format = fmt.readUInt16LE(0);
  if (format === EXTENSIBLE && fmt.length >= 40) {
    check(fmt.subarray(26, 40).equals(SUBFORMAT), "it is not plain PCM");
    format = fmt.readUInt16LE(24);
  }
  check(format === PCM, "it is not plain PCM");
  const channels = fmt.readUInt16LE(2);
  const sampleRate = fmt.readUInt32LE(4);
  const bitsPerSample = fmt.readUInt16LE(14);
  check(bitsPerSample === 16, "it does not have 16 bits per sample");
  check(channels === 1 || channels === 2, "it is neither mono nor stereo");
  check(
    sampleRate >= SAMPLE_RATE.min && sampleRate <= SAMPLE_RATE.max,
    `its sample rate is not between ${SAMPLE_RATE.min} and ${SAMPLE_RATE.max} Hz`,
  );
  check(
    fmt.readUInt16LE(12) === channels * 2 &&
      fmt.readUInt32LE(8) === sampleRate * channels * 2,
    "its format contradicts itself",
  );
  return { sampleRate, channels, bitsPerSample };
}

function readSound(bytes) {
  const chunks = readChunks(bytes);
  const format = readFormat(chunks.get("fmt "));
  const data = chunks.get("data");
  const frame = format.channels * 2;
  check(data?.length > 0 && data.length % frame === 0, "its sound is damaged");
  const frames = data.length / frame;
  const durationMs = Math.round((frames / format.sampleRate) * 1000);
  return { format, data, frames, durationMs };
}

/**
 * @param {Buffer} bytes A whole WAV file.
 * @returns {{ sampleRate: number, channels: number, bitsPerSample: number, durationMs: number }}
 */
export function describeWav(bytes) {
  const { format, data, frames, durationMs } = readSound(bytes);
  check(
    frames * 1000 >= DURATION_MS.min * format.sampleRate &&
      frames * 1000 <= DURATION_MS.max * format.sampleRate,
    `it is not between ${DURATION_MS.min / 1000} and ${DURATION_MS.max / 1000} seconds long`,
  );
  let peak = 0;
  for (let at = 0; at < data.length; at += 2) {
    peak = Math.max(peak, Math.abs(data.readInt16LE(at)));
  }
  check(peak >= MIN_PEAK, "it is silent");
  return { ...format, durationMs };
}

/**
 * What the sound player takes to let the operator hear a recording: 16-bit mono
 * PCM, with the loudness it is spoken with. What gets too loud is clipped.
 *
 * @param {Buffer} bytes A whole WAV file.
 * @returns {{ pcm: Buffer, sampleRate: number, durationMs: number }}
 */
export function decodeWavForPreview(bytes, gainDb = 0) {
  const { format, data, frames, durationMs } = readSound(bytes);
  if (!isGainDb(gainDb)) throw new LibraryError("invalid_gain");
  const { channels, sampleRate } = format;
  const gain = 10 ** (gainDb / 20) / channels;
  const pcm = Buffer.alloc(frames * 2);
  for (let at = 0; at < pcm.length; at += 2) {
    let sum = data.readInt16LE(at * channels);
    if (channels === 2) sum += data.readInt16LE(at * 2 + 2);
    const level = Math.round(sum * gain);
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, level)), at);
  }
  return { pcm, sampleRate, durationMs };
}
