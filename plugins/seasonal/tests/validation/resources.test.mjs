import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { checkSlug } from "../../backend/catalog.mjs";
import { validate } from "../../tooling/validate.mjs";
import { audioFixture, neutral, wav } from "./neutral.mjs";

function namedImage(id) {
  const { pack, images } = neutral();
  const named = JSON.parse(
    JSON.stringify(pack).replaceAll('"tiles"', JSON.stringify(id)),
  );
  return validate(named, new Map([[id, images.get("tiles")]]));
}

test("audit_seasonal_8_regression", () => {
  for (const id of [
    "com0",
    "com1",
    "com9",
    "lpt0",
    "lpt1",
    "lpt9",
    "con",
    "prn",
    "aux",
    "nul",
    "a.b",
    "a".repeat(33),
  ]) {
    assert.throws(() => checkSlug(id), /Invalid resource name/);
    assert.throws(() => namedImage(id), id);
  }
});

test("audit_seasonal_8_control", () => {
  for (const id of ["com10", "lpt-light", "sakura", "a".repeat(32)]) {
    checkSlug(id);
    assert.equal(namedImage(id).nodes, 7);
  }
});

test("pair fixture changes only completion, defaults to sound off and preserves cue order", () => {
  const { pack, resources, context } = audioFixture();
  const visual = neutral();
  assert.deepEqual({ ...pack, completion: null }, visual.pack);
  assert.deepEqual(resources.images, visual.images);
  assert.notDeepEqual(
    resources.cues.get("first"),
    resources.cues.get("second"),
  );
  assert.equal(context.controls.soundEnabled, false);
  assert.throws(() => validate(pack, resources.images), /visual pack only/);
  assert.throws(() => validate(pack, resources));
  assert.equal(validate(pack, resources, context).nodes, 7);
  context.controls.soundEnabled = true;
  context.controls.volume = 0;
  validate(pack, resources, context);
  assert.deepEqual(pack.completion, { id: "pair", cues: ["first", "second"] });
});

test("four distinct cue ids including same basename as image, one frame through 5 s", () => {
  const { pack, resources, context } = audioFixture();
  pack.completion.cues.push("tiles", "fourth");
  resources.cues.set("tiles", wav(1, 330));
  resources.cues.set("fourth", wav(240000, 440));
  validate(pack, resources, context);
  pack.completion.cues.push("fifth");
  resources.cues.set("fifth", wav(1, 330));
  assert.throws(() => validate(pack, resources, context));
});

const invalid = {
  "pack mismatch": ({ context: c }) => (c.packId = "red"),
  "no render approval": ({ context: c }) => c.permissions.shift(),
  "no completion approval": ({ context: c }) => c.permissions.pop(),
  "controls embedded in pack": ({ pack, context }) =>
    (pack.controls = context.controls),
  "missing volume": ({ context: c }) => delete c.controls.volume,
  "extra control": ({ context: c }) => (c.controls.gain = 1),
  "fractional minutes": ({ context: c }) => (c.controls.minMinutes = 5.5),
  "reset to inverted pair": ({ context: c }) => (c.controls.minMinutes = 15),
  "zero minutes": ({ context: c }) => (c.controls.minMinutes = 0),
  "excess minutes": ({ context: c }) => (c.controls.maxMinutes = 121),
  "boolean coercion": ({ context: c }) => (c.controls.soundEnabled = "true"),
  "intensity excess": ({ context: c }) => (c.controls.intensity = 1.1),
  "negative volume": ({ context: c }) => (c.controls.volume = -1),
  "nonfinite volume": ({ context: c }) => (c.controls.volume = Infinity),
  "empty set": ({ pack, resources }) => {
    pack.completion.cues = [];
    resources.cues.clear();
  },
  "duplicate cue": ({ pack }) => (pack.completion.cues[1] = "first"),
  "invalid set id": ({ pack }) => (pack.completion.id = "Pair"),
  "cue path": ({ pack }) => (pack.completion.cues[0] = "../first"),
  "cue device": ({ pack }) => (pack.completion.cues[0] = "lpt9"),
  "extra completion field": ({ pack }) => (pack.completion.volume = 1),
  "extra resource namespace": ({ resources: r }) => (r.fonts = new Map()),
  "untyped bytes": ({ resources: r }) => (r.cues = {}),
  "orphan cue": ({ resources: r }) => r.cues.set("third", r.cues.get("first")),
  "missing cue": ({ resources: r }) => r.cues.delete("first"),
  "wrong cue id at equal count": ({ resources: r }) => {
    r.cues.set("third", r.cues.get("first"));
    r.cues.delete("first");
  },
  "cue as image": ({ resources: r }) =>
    r.images.set("tiles", r.cues.get("first")),
  "image as cue": ({ resources: r }) =>
    r.cues.set("first", r.images.get("tiles")),
  "cue reference in picture": ({ pack }) =>
    (pack.scenes[0].layers[0].root.image = "first"),
  "missing image at equal count": ({ resources: r }) => {
    r.images.set("other", r.images.get("tiles"));
    r.images.delete("tiles");
  },
};
for (const [name, mutate] of Object.entries(invalid)) {
  test(`reject ${name}`, () => {
    const fixture = audioFixture();
    mutate(fixture);
    assert.throws(() =>
      validate(fixture.pack, fixture.resources, fixture.context),
    );
  });
}

test("reject every changed WAV header byte, truncated or trailing data, empty, partial, long and oversized PCM", () => {
  const { pack, resources, context } = audioFixture();
  const bytes = resources.cues.get("first");
  const reject = (data) => {
    resources.cues.set("first", data);
    assert.throws(() => validate(pack, resources, context), /WAV/);
  };
  for (let i = 0; i < 44; i++) {
    const corrupt = Buffer.from(bytes);
    corrupt[i] ^= 0x80;
    reject(corrupt);
  }
  const partial = bytes.subarray(0, 47);
  partial.writeUInt32LE(39, 4);
  partial.writeUInt32LE(3, 40);
  reject(partial);
  const valid = resources.cues.get("second");
  for (const data of [
    valid.subarray(0, -4),
    Buffer.concat([valid, Buffer.alloc(4)]),
    wav(0, 440),
    wav(240001, 440),
    Buffer.alloc(1048577),
    new Uint8Array(valid),
  ])
    reject(data);
});

function chunk(type, bytes = Buffer.alloc(0)) {
  const result = Buffer.alloc(12 + bytes.length);
  result.writeUInt32BE(bytes.length);
  result.write(type, 4);
  bytes.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}
const signature = Buffer.from("89504e470d0a1a0a", "hex");
function header(w, h, color = 2) {
  const bytes = Buffer.alloc(13);
  bytes.writeUInt32BE(w);
  bytes.writeUInt32BE(h, 4);
  bytes[8] = 8;
  bytes[9] = color;
  return bytes;
}
function png(ihdr, ...chunks) {
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    ...chunks,
    chunk("IEND"),
  ]);
}

test("PNG RGB8 split IDAT and strict chunk, scanline and zlib checks with correct CRCs", () => {
  const { pack, images } = neutral();
  const h = header(96, 48);
  const raw = Buffer.alloc(48 * (1 + 96 * 3));
  const data = deflateSync(raw);
  const idat = chunk("IDAT", data);
  const check = (bytes) => {
    images.set("tiles", bytes);
    validate(pack, images);
  };
  check(
    png(h, chunk("IDAT", data.subarray(0, 3)), chunk("IDAT", data.subarray(3))),
  );
  const badAdler = Buffer.from(data);
  badAdler[badAdler.length - 1] ^= 1;
  const invalidFilter = Buffer.from(raw);
  invalidFilter[0] = 5;
  for (const bytes of [
    png(h),
    png(h, chunk("IDAT")),
    png(h, chunk("IHDR", h), idat),
    png(h, chunk("acTL"), idat),
    png(h, idat, chunk("tEXt"), idat),
    png(h, idat, idat),
    png(h, idat).subarray(0, -2),
    png(h, chunk("IDAT", badAdler)),
    png(h, chunk("IDAT", data.subarray(0, -1))),
    ...[
      invalidFilter,
      raw.subarray(0, -1),
      Buffer.concat([raw, Buffer.alloc(1)]),
    ].map((b) => png(h, chunk("IDAT", deflateSync(b)))),
    ...[8, 9, 10, 11, 12].map((i) => {
      const copy = Buffer.from(h);
      copy[i] = 1;
      return png(copy, idat);
    }),
  ])
    assert.throws(() => check(bytes));
});

test("image byte and pixel budgets accumulate across different ids even for shared buffers", () => {
  const { pack, images } = neutral();
  const original = pack.slots[0].layers[0];
  pack.slots = pack.slots.slice(0, 1);
  pack.scenes = [];
  function check(width, height, count, level) {
    const raw = Buffer.alloc(height * (1 + 3 * width));
    const data = png(
      header(width, height),
      chunk("IDAT", deflateSync(raw, { level })),
    );
    pack.images = [];
    pack.slots[0].layers = [];
    images.clear();
    for (let i = 0; i < count; i++) {
      const id = `tile-${i}`;
      images.set(id, data);
      pack.images.push({ id, width, height });
      pack.slots[0].layers.push({
        ...original,
        root: { ...original.root, image: id },
      });
    }
    return validate(pack, images);
  }
  assert.equal(check(4096, 2048, 3, 1).pixels, 25165824);
  assert.throws(() => check(4096, 2048, 4, 1), /Image budget/);
  assert.throws(() => check(4096, 2049, 1, 1), /oversized image/);
  assert.throws(() => check(2048, 1400, 1, 0), /Invalid PNG/);
  assert.throws(() => check(2048, 1100, 5, 0), /Image budget/);
});
