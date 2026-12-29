import assert from "node:assert/strict";
import { collect } from "../../../../tooling/paper.mjs";
import { mapTrack } from "../../../../tooling/motion.mjs";
import { prepare, arrange } from "../../../../tooling/winter/F/atlas.mjs";

export async function capture(page, stage, scheme) {
  const targets = await page.evaluate(prepare);
  const { curves, groups, tracks } = await page.evaluate(collect, null);
  assert.equal(targets.length, groups.length);
  let at = 0;
  const motions = groups.map((group, i) =>
    group.map(({ count, rest }) => {
      assert(count && !rest);
      return Array.from({ length: count }, () =>
        mapTrack(tracks[at++], targets[i]),
      );
    }),
  );
  assert.equal(at, tracks.length);
  const id = `f-${stage}-${scheme}`;
  const { winds, sheets, pieces } = await page.evaluate(arrange, {
    motions,
    paper: `${id}-art`,
    lights: `${id}-lit`,
    corner: `${id}-c`,
  });
  return { curves, winds, sheets, pieces, scheme };
}
