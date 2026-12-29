# Seasonal themes

Decorate Flock with seasonal paper scenes and optional sounds when a turn
finishes. Requires Flock 0.6.2 or later with Host API `^1.6`.

## Test

Use Node.js 24 and the repository's pnpm dependencies. Browser tests and
exports use Playwright Chromium. Set `CHROMIUM` to the browser executable
to use a specific build. Start at the repository root.

```sh
pnpm exec biome check plugins/seasonal
pnpm exec tsc -p plugins/seasonal/authoring
pnpm exec vitest run --root plugins/seasonal/authoring --no-cache
cd plugins/seasonal
node authoring/scripts/seasonal-scenes/generate.mjs --check
node --test "tests/**/*.test.mjs"
```

## Export and package

Stay in `plugins/seasonal`. After editing scene scores, run the generator
without `--check` to update the CSS. Set `OUT` to a fresh absolute directory
outside the checkout. Use the same Chromium build for all six exports.

```sh
node tooling/winter/index.mjs "$OUT/winter"
for shard in shard-a shard-b shard-c shard-d shard-e; do
  node "tooling/occasions/$shard/index.mjs" "$OUT/occasions/$shard" || exit 1
done
node tooling/all.mjs "$OUT/winter" "$OUT/occasions" "$OUT/compiled"
node build/pack.mjs "$OUT/compiled" "$OUT/en" --locale en
node build/pack.mjs "$OUT/compiled" "$OUT/es" --locale es
```

`tooling/all.mjs` combines 26 packs and their images under
`compiled/decorations/paper`. The packager adds the backend, localized
manifest and [completion sounds](decorations/paper/CREDITS.md), verifies
the archive and prints its SHA-256. English is the default. Keep the two
outputs in separate directories. Both reject existing files. Distribute
`en/seasonal-0.1.1.flockplugin` as `seasonal-0.1.1.flockplugin` and
`es/seasonal-0.1.1.flockplugin` as `seasonal-0.1.1-es.flockplugin`.
