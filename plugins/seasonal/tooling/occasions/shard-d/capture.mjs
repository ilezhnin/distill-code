import assert from "node:assert/strict";
import { collect } from "../../paper.mjs";
import { mapTrack } from "../../motion.mjs";
import { capture } from "../../winter/O/capture.mjs";
import { showSheet } from "../../winter/F/atlas.mjs";
import { arrange } from "./atlas.mjs";
import { boxes, prepare } from "./boxes.mjs";

export async function extract(draw, id, scheme) {
  const list = boxes(id);
  const { page, slots } = await draw(id, scheme, list);
  try {
    assert.deepEqual(
      slots.sort(),
      [...new Set(list.map((b) => b.slot))].sort(),
    );
    const { card, targets } = await page.evaluate(prepare, list);
    const { tracks, groups, curves } = await page.evaluate(collect, null);
    assert.equal(groups.length, targets.length);
    let index = 0;
    const motions = groups.map((g, i) =>
      g.map(({ count, rest }) => {
        assert(count && !rest, targets[i]);
        return Array.from({ length: count }, () =>
          mapTrack(tracks[index++], `${id}/${targets[i]}`),
        );
      }),
    );
    assert.equal(index, tracks.length);
    const data = await page.evaluate(arrange, {
      boxes: list,
      motions,
      prefix: `${id}-${scheme}`,
    });
    const resources = new Map();
    // Start each sheet at its final viewport and scale so the compositor
    // cannot reuse tiles from measurement or a previous viewport size.
    const frozen = await page.content();
    for (const { id, width, height, density } of data.sheets) {
      const target = await page
        .context()
        .browser()
        .newPage({
          offline: true,
          deviceScaleFactor: density,
          viewport: { width, height: height + 288 / density },
        });
      try {
        await target.setContent(frozen);
        await target.evaluate(showSheet, id);
        resources.set(id, await capture(target, { width, height }, density));
      } finally {
        await target.close();
      }
    }
    return { ...data, card, scheme, resources, curves };
  } finally {
    await page.close();
  }
}
