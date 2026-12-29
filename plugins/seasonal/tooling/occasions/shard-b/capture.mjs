import assert from "node:assert/strict";
import { collect } from "../../paper.mjs";
import { mapTrack } from "../../motion.mjs";
import { capture } from "../../winter/O/capture.mjs";
import { prepare, arrange, show } from "./atlas.mjs";

export async function measure(draw, id, scheme) {
  const { page, scenes, list } = await draw(id, scheme);
  try {
    const { card, cornerIndex, targets } = await page.evaluate(prepare, list);
    const { groups, curves, tracks } = await page.evaluate(collect, null);
    assert.equal(groups.length, targets.length);
    let at = 0;
    const motions = groups.map((g, i) =>
      g.map(({ count, rest }) => ({
        base: rest,
        tracks: count
          ? Array.from({ length: count }, () =>
              mapTrack(tracks[at++], `${id}/${targets[i]}`),
            )
          : undefined,
      })),
    );
    assert.equal(at, tracks.length);
    const data = await page.evaluate(arrange, {
      motions,
      boxes: list,
      scenes,
      prefix: `${id}-${scheme[0]}`,
    });
    return { ...data, card, cornerIndex, page, curves };
  } catch (error) {
    await page.close();
    throw error;
  }
}
export async function raster(page, sheets) {
  const resources = new Map(),
    images = [];
  for (const { id, width, height } of sheets) {
    await page.setViewportSize({ width, height: height + 100 });
    await page.evaluate(show, id);
    resources.set(id, await capture(page, { width, height }, 3));
    images.push({ id, width: width * 3, height: height * 3 });
  }
  return { resources, images };
}
