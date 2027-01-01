// The library in a temporary folder. The recordings are made here: a tone.
//
// Run: node --test library.test.mjs

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { resolveClip } from "../emotion/emotion.mjs";
import { decodeWavForPreview, LibraryError, SpeakerLibrary } from "./library.mjs";
import { GAIN_DB, isGainDb } from "./state.mjs";
import { describeWav } from "./wav.mjs";

const temp = mkdtempSync(join(tmpdir(), "voice-library-"));
after(() => rmSync(temp, { recursive: true }));
const folder = () => mkdtempSync(join(temp, "data-"));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const refused = (code) => (error) => {
  assert.ok(error instanceof LibraryError, String(error));
  assert.equal(error.code, code);
  assert.ok(!error.message.includes(temp), "a path is told");
  return true;
};

/** A WAV file with a tone. `parts` spoils it. */
function wav({
  seconds = 1.5,
  rate = 24_000,
  channels = 1,
  bits = 16,
  format = 1,
  peak = 8000,
  tone = 200,
} = {}) {
  const frames = Math.round(seconds * rate);
  const data = Buffer.alloc(frames * channels * 2);
  for (let at = 0; at < frames * channels; at += 1) {
    const frame = Math.floor(at / channels);
    const level = Math.sin((2 * Math.PI * tone * frame) / rate);
    data.writeInt16LE(Math.round(peak * level), at * 2);
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(format, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE((rate * channels * bits) / 8, 28);
  head.writeUInt16LE((channels * bits) / 8, 32);
  head.writeUInt16LE(bits, 34);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

const recording = (emotion, tone, transcript = "Привет.") => ({
  emotion,
  transcript,
  wav: wav({ tone }),
});

describe("a WAV file", () => {
  it("is described by its format and length", () => {
    assert.deepEqual(describeWav(wav()), {
      sampleRate: 24_000,
      channels: 1,
      bitsPerSample: 16,
      durationMs: 1500,
    });
    const stereo = describeWav(wav({ channels: 2, rate: 44_100, seconds: 2 }));
    assert.equal(stereo.channels, 2);
    assert.equal(stereo.durationMs, 2000);
  });

  it("may have other parts and an odd length of them", () => {
    const plain = wav();
    const note = Buffer.from("LIST\x03\0\0\0abc\0", "latin1");
    const bytes = Buffer.concat([
      plain.subarray(0, 36),
      note,
      plain.subarray(36),
    ]);
    assert.equal(describeWav(bytes).durationMs, 1500);
  });

  for (const [name, bytes, reason] of [
    ["no bytes", Buffer.alloc(0), /not a WAV/],
    ["no buffer", "RIFF", /not a WAV/],
    ["another format", Buffer.from(`ID3${"x".repeat(100)}`), /not a WAV/],
    ["a missing end", wav().subarray(0, 5000), /cut off/],
    ["no sound part", wav().subarray(0, 36), /damaged/],
    ["floating point samples", wav({ format: 3 }), /not plain PCM/],
    ["8 bits", wav({ bits: 8 }), /16 bits/],
    ["a telephone's sample rate", wav({ rate: 8000 }), /sample rate/],
    ["six channels", wav({ channels: 6 }), /mono nor stereo/],
    ["half a second", wav({ seconds: 0.5 }), /seconds long/],
    ["31 seconds", wav({ seconds: 31, rate: 16_000 }), /seconds long/],
    ["silence", wav({ peak: 100 }), /silent/],
  ])
    it(`is refused with ${name}`, () => {
      assert.throws(() => describeWav(bytes), refused("invalid_audio"));
      assert.throws(() => describeWav(bytes), reason);
    });
});

describe("the library", () => {
  it("is empty in a new folder and writes nothing there", () => {
    const dataDir = folder();
    assert.deepEqual(SpeakerLibrary.open(dataDir).speakers, []);
    assert.deepEqual(readdirSync(dataDir), []);
  });

  it("keeps a clip, its hash and its exact transcript", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const id = library.addSpeaker("Мира");
    const transcript = "  Ёлка — «да»,\r\n e\u0301 \u{1F431}  ";
    const { wav: bytes } = recording("warm", 210);
    const clip = library.addClip(id, {
      emotion: "warm",
      transcript,
      wav: bytes,
    });
    assert.deepEqual(clip, {
      sha256: digest(bytes),
      emotion: "warm",
      transcript,
      bytes: bytes.length,
      sampleRate: 24_000,
      channels: 1,
      bitsPerSample: 16,
      durationMs: 1500,
    });
    const again = SpeakerLibrary.open(dataDir);
    assert.deepEqual(again.speakers, [{ id, name: "Мира", clips: [clip] }]);
    assert.ok(readFileSync(again.pathOf(clip.sha256)).equals(bytes));
    assert.ok(again.isIntact(clip));
  });

  it("keeps the loudness a clip was given, and gives none to a clip without", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const id = library.addSpeaker("Мира");
    assert.deepEqual(GAIN_DB, { min: -12, max: 12 });
    const given = [-12, -4.5, 0, 12];
    const clips = given.map((gainDb, index) =>
      library.addClip(id, { ...recording("neutral", 400 + index), gainDb }),
    );
    assert.deepEqual(
      clips.map(({ gainDb }) => gainDb),
      given,
    );
    // Without one a clip is the clip of an older version, to the letter.
    const plain = library.addClip(id, recording("sad", 410));
    assert.ok(!Object.hasOwn(plain, "gainDb"));
    const none = library.addClip(id, {
      ...recording("warm", 411),
      gainDb: undefined,
    });
    assert.ok(!Object.hasOwn(none, "gainDb"));
    const again = SpeakerLibrary.open(dataDir);
    assert.deepEqual(again.speakers[0].clips, [...clips, plain, none]);
    const stored = JSON.parse(
      readFileSync(join(dataDir, "state.json"), "utf8"),
    );
    assert.deepEqual(
      stored.speakers[0].clips.map((clip) => clip.gainDb),
      [...given, undefined, undefined],
    );
    // The choice of a recording hands it on as it is.
    const { clip } = resolveClip({
      speaker: again.speakers[0],
      emotion: "neutral",
      isIntact: (found) => again.isIntact(found),
    });
    assert.equal(clip.gainDb, -12);
  });

  it("refuses a loudness that is no number from -12 to 12, and saves nothing", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const id = library.addSpeaker("Мира");
    const before = readFileSync(join(dataDir, "state.json"), "utf8");
    for (const gainDb of [
      12.01,
      -12.01,
      100,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      "3",
      "",
      null,
      true,
      [3],
      {},
    ]) {
      assert.ok(!isGainDb(gainDb), String(gainDb));
      assert.throws(
        () => library.addClip(id, { ...recording("neutral", 420), gainDb }),
        refused("invalid_gain"),
        String(gainDb),
      );
    }
    assert.equal(readFileSync(join(dataDir, "state.json"), "utf8"), before);
    assert.ok(!existsSync(join(dataDir, "library")));
    for (const gainDb of [-12, -0, 0, 0.1, 12]) assert.ok(isGainDb(gainDb));
  });

  it("binds a persona to one speaker at a time", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const [first, second] = ["A", "B"].map((name) => library.addSpeaker(name));
    assert.equal(library.speakerOf("p1"), null);
    library.bind("p1", first);
    library.bind("__proto__", first);
    library.bind("p1", second);
    const again = SpeakerLibrary.open(dataDir);
    assert.equal(again.speakerOf("p1").id, second);
    assert.equal(again.speakerOf("__proto__").id, first);
    assert.equal(again.speakerOf("toString"), null);
    again.unbind("p1");
    assert.equal(SpeakerLibrary.open(dataDir).speakerOf("p1"), null);
    assert.throws(() => again.bind("p1", "nobody"), refused("unknown_speaker"));
    for (const id of ["", " ", "a\nb", 7, undefined, "x".repeat(201)])
      assert.throws(() => again.bind(id, first), refused("invalid_persona"));
  });

  it("refuses what is no clip and stays as it was", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const [id, other] = ["A", "B"].map((name) => library.addSpeaker(name));
    const good = recording("sad", 220);
    library.addClip(id, good);
    const before = readFileSync(join(dataDir, "state.json"), "utf8");
    const add = (change, speaker = id) =>
      library.addClip(speaker, { ...recording("sad", 230), ...change });
    assert.throws(() => add({}, "nobody"), refused("unknown_speaker"));
    assert.throws(() => add({ emotion: "angry" }), refused("invalid_emotion"));
    for (const transcript of ["", " \n", undefined, "\ud800", "x".repeat(2001)])
      assert.throws(() => add({ transcript }), refused("invalid_transcript"));
    assert.throws(
      () => add({ wav: Buffer.from("x") }),
      refused("invalid_audio"),
    );
    // The same recording cannot stand for another emotion or speaker.
    const { wav: same } = good;
    assert.throws(
      () => add({ wav: same, emotion: "warm" }),
      refused("duplicate_clip"),
    );
    assert.throws(() => add({ wav: same }, other), refused("duplicate_clip"));
    for (const name of ["", undefined, "x".repeat(101)])
      assert.throws(() => library.addSpeaker(name), refused("invalid_speaker"));
    assert.equal(readFileSync(join(dataDir, "state.json"), "utf8"), before);
    assert.equal(readdirSync(join(dataDir, "library", "clips")).length, 1);
  });

  it("purges a clip with its sound and its transcript", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const id = library.addSpeaker("A");
    const kept = library.addClip(id, recording("neutral", 240, "Остаётся."));
    const gone = library.addClip(id, recording("sad", 250, "Уходит."));
    const path = library.pathOf(gone.sha256);
    library.purgeClip(gone.sha256);
    assert.ok(!existsSync(path));
    const files = readdirSync(dataDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
    assert.deepEqual(files.sort(), [`${kept.sha256}.wav`, "state.json"].sort());
    const state = readFileSync(join(dataDir, "state.json"), "utf8");
    assert.ok(!state.includes("Уходит") && !state.includes(gone.sha256));
    assert.deepEqual(SpeakerLibrary.open(dataDir).speakers[0].clips, [kept]);
    for (const other of [gone.sha256, "../state", undefined]) {
      assert.throws(() => library.purgeClip(other), refused("unknown_clip"));
      assert.throws(() => library.pathOf(other), refused("unknown_clip"));
    }
  });

  it("finishes a purge that failed half way", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const clip = library.addClip(
      library.addSpeaker("A"),
      recording("sad", 260),
    );
    // Nothing can be written beside the state while a folder has that name.
    mkdirSync(join(dataDir, "state.json.tmp"));
    assert.throws(
      () => library.purgeClip(clip.sha256),
      refused("storage_failed"),
    );
    assert.equal(library.speakers[0].clips.length, 1);
    assert.ok(!library.isIntact(clip));
    rmSync(join(dataDir, "state.json.tmp"), { recursive: true });
    library.purgeClip(clip.sha256);
    assert.deepEqual(SpeakerLibrary.open(dataDir).speakers[0].clips, []);
  });

  it("leaves no sound behind when a clip cannot be saved", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const id = library.addSpeaker("A");
    mkdirSync(join(dataDir, "state.json.tmp"));
    assert.throws(
      () => library.addClip(id, recording("sad", 270)),
      refused("storage_failed"),
    );
    assert.deepEqual(library.speakers[0].clips, []);
    assert.deepEqual(readdirSync(join(dataDir, "library", "clips")), []);
  });

  it("lets a damaged or missing sound pass for no other", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const id = library.addSpeaker("A");
    const other = library.addSpeaker("B");
    library.addClip(other, recording("sad", 300));
    library.addClip(other, recording("neutral", 310));
    const neutral = library.addClip(id, recording("neutral", 280));
    const sad = library.addClip(id, recording("sad", 290));
    library.addClip(id, recording("warm", 320));
    const resolve = () =>
      resolveClip({
        speaker: library.speakers.find((speaker) => speaker.id === id),
        emotion: "sad",
        isIntact: (clip) => library.isIntact(clip),
      });
    assert.equal(resolve().clip.sha256, sad.sha256);

    const damaged = readFileSync(library.pathOf(sad.sha256));
    damaged[damaged.length - 1] ^= 1;
    writeFileSync(library.pathOf(sad.sha256), damaged);
    assert.equal(resolve().clip.sha256, neutral.sha256);
    assert.equal(resolve().cause, "corrupt-emotion");

    rmSync(library.pathOf(neutral.sha256));
    assert.equal(resolve().clip, null);
    assert.equal(resolve().error, "corrupt-neutral");
    library.purgeClip(neutral.sha256);
    assert.equal(resolve().error, "absent-neutral");
  });

  it("refuses a state it cannot trust and leaves it", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const id = library.addSpeaker("A");
    library.addClip(id, recording("sad", 330));
    library.bind("p1", id);
    const path = join(dataDir, "state.json");
    const good = readFileSync(path, "utf8");
    const spoil = (change) => {
      const state = JSON.parse(good);
      change(state);
      return JSON.stringify(state);
    };
    for (const [text, code] of [
      ["", "state_damaged"],
      ["[]", "state_damaged"],
      [spoil((state) => delete state.settings), "state_damaged"],
      [spoil((state) => { state.settings.engine = null; }), "state_damaged"],
      [spoil((state) => delete state.speakers), "state_damaged"],
      [
        spoil((state) => state.speakers.push(state.speakers[0])),
        "state_damaged",
      ],
      [
        spoil((state) => {
          state.speakerBindings.p2 = "nobody";
        }),
        "state_damaged",
      ],
      [
        spoil((state) => {
          state.speakers[0].clips[0].sha256 = "../x";
        }),
        "state_damaged",
      ],
      [
        spoil((state) => {
          state.speakers[0].clips[0].emotion = "angry";
        }),
        "state_damaged",
      ],
      ...[13, -12.5, "3", null, false].map((gainDb) => [
        spoil((state) => {
          state.speakers[0].clips[0].gainDb = gainDb;
        }),
        "state_damaged",
      ]),
      [
        spoil((state) => {
          state.schemaVersion = 3;
        }),
        "state_version",
      ],
      [
        spoil((state) => {
          state.schemaVersion = 1;
        }),
        "state_version",
      ],
      [
        spoil((state) => {
          state.librarySchemaVersion = 2;
        }),
        "state_version",
      ],
    ]) {
      writeFileSync(path, text);
      assert.throws(() => SpeakerLibrary.open(dataDir), refused(code), text);
      assert.equal(readFileSync(path, "utf8"), text);
    }
  });

  it("reads a state whose clips have a loudness, and one whose clips have none", () => {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const id = library.addSpeaker("A");
    const clip = library.addClip(id, recording("sad", 340));
    const path = join(dataDir, "state.json");
    const state = JSON.parse(readFileSync(path, "utf8"));
    assert.deepEqual(SpeakerLibrary.open(dataDir).speakers[0].clips, [clip]);
    state.speakers[0].clips[0].gainDb = 6;
    writeFileSync(path, JSON.stringify(state));
    const louder = SpeakerLibrary.open(dataDir);
    assert.deepEqual(louder.speakers[0].clips, [{ ...clip, gainDb: 6 }]);
    // What it changes next keeps the loudness.
    louder.bind("p1", id);
    assert.equal(SpeakerLibrary.open(dataDir).speakers[0].clips[0].gainDb, 6);
  });

  it("keeps the settings and what it does not know", () => {
    const dataDir = folder();
    const state = {
      schemaVersion: 2,
      settings: { voice: "olga" },
      librarySchemaVersion: 1,
      speakers: [],
      speakerBindings: {},
      later: [1],
    };
    const path = join(dataDir, "state.json");
    writeFileSync(path, JSON.stringify(state));
    const library = SpeakerLibrary.open(dataDir);
    assert.deepEqual(library.settings, { voice: "olga" });
    library.addSpeaker("A");
    const { speakers, ...rest } = JSON.parse(readFileSync(path, "utf8"));
    assert.deepEqual({ ...rest, speakers: [] }, state);
    assert.equal(speakers.length, 1);
  });
});

it("audit_v20_regression: rejects one frame outside the limits before rounding duration", () => {
  for (const [rate, channels] of [[16000, 1], [44100, 2]]) {
    const sound = (frames) => wav({ rate, channels, seconds: frames / rate });
    for (const frames of [rate - 1, 30 * rate + 1])
      assert.throws(() => describeWav(sound(frames)), refused("invalid_audio"));
  }
});

it("audit_v20_control: accepts exact and adjacent in-range frame counts in mono and stereo", () => {
  for (const [rate, channels] of [[16000, 1], [44100, 2]]) {
    const sound = (frames) => wav({ rate, channels, seconds: frames / rate });
    for (const frames of [rate, rate + 1, 30 * rate - 1, 30 * rate])
      assert.equal(describeWav(sound(frames)).channels, channels);
  }
});

it("never initializes over literal null", () => {
  const dir = folder();
  writeFileSync(join(dir, "state.json"), "null");
  assert.throws(() => SpeakerLibrary.open(dir), refused("state_damaged"));
  assert.equal(readFileSync(join(dir, "state.json"), "utf8"), "null");
});

describe("the speaker that is renamed or deleted", () => {
  const stateOf = (dataDir) => JSON.parse(readFileSync(join(dataDir, "state.json"), "utf8"));
  /** Two speakers with recordings, each bound somewhere. */
  function filled() {
    const dataDir = folder();
    const library = SpeakerLibrary.open(dataDir);
    const [gone, kept] = ["Уходит", "Остаётся"].map((name) => library.addSpeaker(name));
    const clips = [["neutral", 410], ["sad", 420]].map(([emotion, tone]) =>
      library.addClip(gone, recording(emotion, tone)));
    const other = library.addClip(kept, recording("neutral", 430));
    for (const key of ["default", "chat:c1", "persona:p1"]) library.bind(key, gone);
    library.bind("chat:c2", kept);
    return { dataDir, library, gone, kept, clips, other };
  }

  it("has another name after a restart, and all else as it was", () => {
    const { dataDir, library, gone } = filled();
    const before = stateOf(dataDir);
    library.renameSpeaker(gone, "Новое имя");
    before.speakers[0].name = "Новое имя";
    assert.deepEqual(stateOf(dataDir), before);
    assert.equal(SpeakerLibrary.open(dataDir).speakerOf("default").name, "Новое имя");
  });

  it("keeps its name when the new one is none", () => {
    const { dataDir, library, gone } = filled();
    const before = stateOf(dataDir);
    for (const name of ["", "  ", undefined, 7, "x".repeat(101), "\ud800"])
      assert.throws(() => library.renameSpeaker(gone, name), refused("invalid_speaker"));
    assert.throws(() => library.renameSpeaker("nobody", "A"), refused("unknown_speaker"));
    assert.deepEqual(stateOf(dataDir), before);
  });

  it("leaves with its recordings and every binding, and nobody else does", () => {
    const { dataDir, library, gone, kept, clips, other } = filled();
    const told = [];
    library.deleteSpeaker(gone, () => {
      // Whoever plays or holds a recording lets go of it while it is there.
      told.push(clips.every(({ sha256 }) => existsSync(library.pathOf(sha256))));
    });
    assert.deepEqual(told, [true]);
    const { speakers, speakerBindings } = stateOf(dataDir);
    assert.deepEqual(speakers.map(({ id }) => id), [kept]);
    assert.deepEqual(speakerBindings, { "chat:c2": kept });
    assert.deepEqual(readdirSync(join(dataDir, "library", "clips")), [`${other.sha256}.wav`]);
    const again = SpeakerLibrary.open(dataDir);
    assert.equal(again.speakerOf("default"), null);
    assert.ok(again.isIntact(other));
    assert.throws(() => again.deleteSpeaker(gone), refused("unknown_speaker"));
  });

  it("asks for no silence and changes nothing when there is no such speaker", () => {
    const { dataDir, library } = filled();
    const before = stateOf(dataDir);
    assert.throws(() => library.deleteSpeaker("nobody", assert.fail), refused("unknown_speaker"));
    assert.deepEqual(stateOf(dataDir), before);
  });

  it("is there with every binding when its deletion is refused before it begins", () => {
    const { dataDir, library, gone, clips } = filled();
    const before = stateOf(dataDir);
    const busy = new Error("busy");
    assert.throws(() => library.deleteSpeaker(gone, () => { throw busy; }), busy);
    assert.deepEqual(stateOf(dataDir), before);
    for (const clip of clips) assert.ok(library.isIntact(clip));
  });

  it("is deleted by another try after one that failed half way", () => {
    const { dataDir, library, gone, kept, clips } = filled();
    const before = stateOf(dataDir);
    mkdirSync(join(dataDir, "state.json.tmp"));
    assert.throws(() => library.deleteSpeaker(gone), refused("storage_failed"));
    // The sounds are gone, and the state is the whole one from before.
    assert.deepEqual(stateOf(dataDir), before);
    assert.ok(clips.every((clip) => !library.isIntact(clip)));
    rmSync(join(dataDir, "state.json.tmp"), { recursive: true });
    // Also after a crash: the next start reads that state and finishes the work.
    const again = SpeakerLibrary.open(dataDir);
    assert.equal(again.speakerOf("chat:c1").id, gone);
    again.deleteSpeaker(gone);
    assert.deepEqual(stateOf(dataDir).speakers.map(({ id }) => id), [kept]);
    assert.deepEqual(stateOf(dataDir).speakerBindings, { "chat:c2": kept });
  });
});

describe("a recording that is listened to", () => {
  /** A WAV file with exactly these samples. */
  function exact(samples, channels = 1, rate = 24_000) {
    const bytes = wav({ channels, rate, seconds: samples.length / channels / rate });
    for (const [at, sample] of samples.entries()) bytes.writeInt16LE(sample, 44 + at * 2);
    return bytes;
  }
  const heard = (bytes, gainDb) => {
    const { pcm } = decodeWavForPreview(bytes, gainDb);
    return Array.from({ length: pcm.length / 2 }, (_, at) => pcm.readInt16LE(at * 2));
  };

  it("is what the file holds when it is mono and as loud as it was", () => {
    const bytes = wav({ seconds: 1.5 });
    const { pcm, sampleRate, durationMs } = decodeWavForPreview(bytes);
    assert.deepEqual([sampleRate, durationMs], [24_000, 1500]);
    assert.ok(pcm.equals(bytes.subarray(44)));
  });

  it("is the middle of both sides when it is stereo", () => {
    assert.deepEqual(heard(exact([1000, 3000, -500, -1500, 32767, 32767], 2)), [2000, -1000, 32767]);
    const { pcm, durationMs } = decodeWavForPreview(wav({ channels: 2, rate: 48_000, seconds: 2 }));
    assert.deepEqual([pcm.length, durationMs], [2 * 48_000 * 2, 2000]);
  });

  it("has the loudness it is spoken with, and is clipped and never wrapped", () => {
    const samples = [1000, -1000, 30000, -30000, 32767, -32768];
    assert.deepEqual(heard(exact(samples), 6), [1995, -1995, 32767, -32768, 32767, -32768]);
    assert.deepEqual(heard(exact(samples), -6), [501, -501, 15036, -15036, 16422, -16423]);
    assert.deepEqual(heard(exact(samples), 0), samples);
    for (const gainDb of [13, -12.5, Number.NaN, "3", null])
      assert.throws(() => decodeWavForPreview(exact(samples), gainDb), refused("invalid_gain"));
  });

  it("is no sound when the file is damaged or of another kind", () => {
    const good = wav();
    for (const bytes of [
      Buffer.from("x"),
      good.subarray(0, good.length - 1),
      good.subarray(0, 40),
      wav({ bits: 8 }),
      wav({ format: 3 }),
      wav({ channels: 3 }),
      exact([]),
    ])
      assert.throws(() => decodeWavForPreview(bytes), refused("invalid_audio"));
  });
});
