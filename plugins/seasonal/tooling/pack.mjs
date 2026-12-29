// Accepted regression probe. Use winter/index.mjs for the full collection.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { individual, mapTrack } from "./motion.mjs";
import { validate } from "./validate.mjs";
import { compile, studio } from "./winter.mjs";

export { mapTrack };

function convert(n, image, density, where) {
  const { x, y, w, h, u, v, children, origin, rest, still, response, faces } =
    n;
  if (!children) {
    assert(
      Object.keys(n).every((k) => ["x", "y", "u", "v", "w", "h"].includes(k)),
      `${where} unexpected sprite property`,
    );
    return {
      kind: "image",
      image,
      x,
      y,
      width: w,
      height: h,
      source: [u, v, w, h].map((a) => a * density),
    };
  }
  assert(!faces, `${where} paired faces require separate matching layers`);
  const base = { ...still };
  for (const [key, value] of Object.entries(rest ?? {})) {
    assert(Object.hasOwn(individual, key), `${where} unsupported rest ${key}`);
    base[individual[key]] = value;
  }
  const tracks = n.tracks?.map((t, i) => mapTrack(t, `${where}/track ${i}`));
  const fields = n.tracks?.flatMap((t) => t.fields) ?? [];
  const has = (k) => fields.includes(k) || Object.hasOwn(rest ?? {}, k);
  if (
    (has("turn") || has("sx") || has("sy")) &&
    fields.some((f) => !Object.hasOwn(individual, f) && f !== "translateY")
  )
    throw Error(`${where} incompatible individual and list transforms`);
  const result = {
    kind: "group",
    x,
    y,
    children: children.map((child, i) =>
      convert(child, image, density, `${where}/${i}`),
    ),
  };
  if (origin) result.pivot = origin;
  if (Object.keys(base).length) result.base = base;
  if (tracks) result.tracks = tracks;
  if (response !== undefined) {
    assert(["paper", "puppet"].includes(response), `${where} unknown response`);
    result.response = response === "paper" ? "offset" : "saturate";
  }
  return result;
}

export async function build() {
  const session = await studio(
    fileURLToPath(new URL("../authoring/", import.meta.url)),
    process.env.CHROMIUM,
  );
  const resources = new Map();
  const pack = {
    format: "DecorationPack/1",
    id: "w-new-year",
    images: [],
    curves: [],
    slots: [
      { slot: "toast-rim", layers: [] },
      { slot: "shell-corner", layers: [] },
    ],
    scenes: [{ id: "sleigh-delivery", durationMs: 14000, layers: [] }],
    completion: null,
  };
  try {
    for (const scheme of ["dark", "light"]) {
      const { png, json, width, height } = await compile(
        session,
        undefined,
        scheme,
      );
      const { drawings, density, curves } = JSON.parse(json);
      if (!pack.curves.length) pack.curves = curves;
      else
        assert.deepEqual(curves, pack.curves, "Palette changed curve indexing");
      const image = `paper-${scheme}`;
      resources.set(image, png);
      pack.images.push({ id: image, width, height });
      const layer = (name, w, h) => {
        const drawing = drawings[name];
        assert(
          drawing.w === w &&
            drawing.h === h &&
            drawing.sceneDuration ===
              (name === "sleigh" ? pack.scenes[0].durationMs : undefined),
          `${name} changed geometry or timing`,
        );
        const when = name === "corner" ? { scheme, view: "chat" } : { scheme };
        return {
          when,
          width: w,
          height: h,
          fit: "fixed",
          anchor: [0, 1],
          root: convert(drawing.root, image, density, `${scheme}/${name}`),
        };
      };
      pack.slots[0].layers.push(layer("rim", 128, 9));
      pack.slots[1].layers.push(layer("corner", 430, 150));
      pack.scenes[0].layers.push(layer("sleigh", 360, 34));
    }
  } finally {
    await session.browser.close();
  }
  const stats = validate(pack, resources);
  return { pack, resources, stats };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const output = process.argv[2];
  if (!output) throw Error("Expected a new output directory");
  const { pack, resources, stats } = await build();
  await mkdir(output);
  const dir = join(output, "decorations", "paper");
  await mkdir(join(dir, "images"), { recursive: true });
  await mkdir(join(dir, "packs"));
  for (const [id, data] of resources)
    await writeFile(join(dir, "images", `${id}.png`), data, { flag: "wx" });
  await writeFile(join(dir, "packs", `${pack.id}.json`), JSON.stringify(pack), {
    flag: "wx",
  });
  console.log(JSON.stringify(stats));
}
