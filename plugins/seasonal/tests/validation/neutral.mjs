import { readFileSync } from "node:fs";

const root = new URL(
  "../pack-format/neutral/decorations/paper/",
  import.meta.url,
);

// Two short, distinguishable test tones in the contract's canonical PCM format.
export function wav(frames, hz) {
  const bytes = Buffer.alloc(44 + frames * 4);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(48000, 24);
  bytes.writeUInt32LE(192000, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    const fade = Math.min(1, i / 240, (frames - 1 - i) / 240);
    const sample = Math.round(
      4096 * fade * Math.sin((2 * Math.PI * hz * i) / 48000),
    );
    bytes.writeInt16LE(sample, 44 + i * 4);
    bytes.writeInt16LE(sample, 46 + i * 4);
  }
  return bytes;
}

export function neutral() {
  const pack = JSON.parse(readFileSync(new URL("packs/blue.json", root)));
  const images = new Map([
    ["tiles", readFileSync(new URL("images/tiles.png", root))],
  ]);
  return { pack, images };
}

export function audioFixture() {
  const { pack, images } = neutral();
  pack.completion = { id: "pair", cues: ["first", "second"] };
  const cues = new Map([
    ["first", wav(4800, 440)],
    ["second", wav(4800, 660)],
  ]);
  const context = {
    packId: "blue",
    permissions: ["decoration.render", "decoration.completion"],
    controls: {
      atmosphere: true,
      surfaceDecoration: true,
      avatarDecoration: true,
      rareScenes: true,
      intensity: 0.5,
      soundEnabled: false,
      volume: 0.5,
      minMinutes: 5,
      maxMinutes: 10,
    },
  };
  return { pack, resources: { images, cues }, context };
}
