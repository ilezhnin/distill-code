# Winter paper art

Build inputs only. Exclude this directory and the tests from the runtime
package. The exporter takes this directory as its source root. The relative
paths match the original studio so the same exporter can render either tree.

## Source and changes

Levocat Flock by Ivan Lezhnin, Apache License 2.0 (see the repository LICENSE).
Source revision `97095d75e18a7a65907e8a1f8d40f4e88fa705d0`.
The paths below are relative to both source roots.

- `src/shared/seasonal/visuals/themes/christmas-and-new-year` owns the six
  compositions, both palettes, decorations and two exclusive scenes.
- `src/shared/seasonal/visuals/shared` owns the three reusable winter scenes.
  The paper, particle, clock, loop and puppet primitives live in the adjacent
  `kit`. The shared loop curves and their checks live in `kit/baked.test.ts`.
- `scripts/seasonal-scenes` holds the compiler and the scores for
  `christmas-and-new-year` and `winter`. Neither uses an occasion-specific
  loop sheet. Their continuous motion uses the kit and theme CSS.

This extraction replaces the calendar import with the stage type in
`theme.ts`, joins plain classes in `kit/cn.ts` and limits `seasonal.css` to
the drawing context and scene fade. Shell measurements come from the
exporter. The optional attributes `data-seasonal-queue` on the home shell and
`data-seasonal-overlay` on the chat surface stand in for layout queries.
The compiler instructions and generated headings use the local Node command.
Score formatting follows the plugin checkout. The calendar, scene selection
policy, window lifecycle and app UI stay outside these sources.

## Verification

Run from the plugin directory with Node 24 and the workspace build dependencies.
Set `CHROMIUM` to a Chromium executable if Playwright's default is unavailable.

```sh
node authoring/scripts/seasonal-scenes/generate.mjs --check
pnpm exec vitest run --root authoring --no-cache
pnpm exec tsc -p authoring
node --test tests/authoring/render.test.mjs
```

Omit `--check` to rebuild the scene sheets. To rebuild the shared loop
sheet after editing its curves, add `-u` to the Vitest command.

## Passive winter slice

With the same dependencies and a pinned Chromium executable, run from
`plugins/seasonal`. Use new output directories with existing parents.

```sh
node tooling/pack.mjs <output>
node --test tests/pack-format/pack.test.mjs
node tests/pack-format/compare.mjs <original-source-root> <output> <evidence>
```

Only the comparison needs the provisioned original checkout. The build
reads this authoring tree and emits one pack and two 3x PNGs under
`decorations/paper`. Keep tooling, authoring, tests and diagnostic
intermediates outside installed resources. The visual-only `w-new-year`
slice contains the sleigh, shell corner and toast rim. It uses fixed
bottom-left layers. The host owns the scene fade and corner clearance.
Below 370 CSS px the original corner fades over its last 22 px. Version 1
provides a horizontal crop only. The build warns about this parity gap.

`tests/pack-format/neutral` supplies the independent `blue` fixture and
its two geometric tiles in the same directory layout. Use either root as
the decorations input for a test package. Neither contains a manifest,
backend, grant or package checksums.
