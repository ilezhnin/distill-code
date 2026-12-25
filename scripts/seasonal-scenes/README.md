# Seasonal scenes

Every seasonal theme has a few rare scenes: paper puppets that play for ten to
fifteen seconds on the top edge of the composer. A scene has two halves.

- The drawing is a React component in `src/shared/seasonal/visuals/themes/<occasion>/`.
  The two winter occasions share theirs in `src/shared/seasonal/visuals/shared/`.
- The motion is a score in `scores/<occasion>/<scene>.mjs`. The compiler in this
  folder solves legs and loose parts and writes the `scenes.css` of the occasion.
  Never edit that file by hand.

The compiler bakes a scene into one keyframe animation for each part and
property, so only the compositor works while it plays.

## Changing a scene

1. Change the score, then run `pnpm generate:seasonal-scenes <occasion>`. Without
   an occasion it compiles all of them. `just check` fails while a generated file is
   not what its scripts say.
2. Read what the compiler names: feet that slide more than 0.4 px while they
   stand, legs that are too short, values that jump within a frame, keys after the
   end of the scene. Believe it.
3. Look at it. Choose the occasion under Settings, Seasonal themes, turn on the
   occasional scenes and set the shortest time between them to one minute.
4. Run `pnpm vitest run src/shared/seasonal/visuals/kit/puppet`. It checks that
   the drawing has every part the score moves, and that both last equally long.

## The rig

`Ledge`, `Part` and `Cut` come from `src/shared/seasonal/visuals/kit`.

- `Ledge` is the root: 360 x 34 px, of which 240 are always in view. y 34 is the
  composer's edge. Everything below it is cut off, and puppets wait there.
- `Part` is a piece on a pin. Its class is `<prefix>-<scene>-<part>`, its 0 0 is
  the pin, and what is nested in it comes along. Children lie over each other in
  their order, so a far leg comes before the body.
- `Cut` is the drawing of a part around the pin. Nothing in it moves: what blinks
  is a part of its own.
- `front` is the left wing of the occasion's composer trim. While a scene plays it
  stands in front of the puppets. It keeps tall things within its left 50 px, so
  puppets can enter from behind it.

## The score

A score has a default export. Draw everybody looking to the right.

| Field | What it says |
| --- | --- |
| `scene`, `seconds`, `prefix` | `seconds` is the `durationMs` of the scene. `floor` is where feet stand, 34 without it. `css` names another target below `visuals/` |
| `parts` | `name: { in: parent, pin: [x, y] }`, the pin in px of the parent, or of the stage |
| `poses` | `name: { x y xy r s o }`: px from the pin, degrees clockwise, size as a number or `[across, up]`, opacity |
| `legs` | `name: { in, hip: [x, y], bones: [thigh, shin], bend, foot }` makes the parts `name` and `name-shin`. Both point down at 0 degrees. `bend` is -1 for hind legs and 1 for forelegs. `foot` has keys on the stage, `[at, [x, y], ease, { lift }]`, or with `{ on: "fox" }` in px of that part |
| `loose` | `name: { hz, damping, drag, limit, along, hangs }`: a spring that follows its parent. `along` is where it points: 180 a tail, -90 an ear. `hangs` is for what hangs down whatever its parent does |
| `stands` | `name: [[x, y]]`: points of a part without solved legs that may not slide while they are on the floor |

A track is a list of keys `[seconds, value, ease]`, and the ease says how the part
arrives there: `sway` is the usual one, `out` for reactions, `in` for starts,
`throw` up and `drop` down, `spring` past the mark and back, `windup`, `linear`
across during a throw, `cut` to exchange a card. Two equal keys are a hold. A track
may also be a function of the seconds.

| From `moves.mjs` | |
| --- | --- |
| `sequence(a, b, …)` | One track after the other. The next one begins with its first key |
| `arc([t, x, y], [t, x, y], height)` | A throw: `x` and `y` |
| `hops(start, end, { from, to, count, height, y })` | Crouch, leap and land: `x y r s` for a part pinned between its feet, `air` for its legs |
| `steps(x, { start, end, feet, stride, ground, lift, floor })` | Feet under a body that follows `x`: `foot` keys for each. `feet` is `{ name: [px from x, later] }`. For near hind, near fore, far hind, far fore leg `later` is 0 .33 .66 1 with `ground` .7 in a stalk, and 0 1 1 0 with .5 in a trot. Two legs walk with 0 1 and .6. A hip stays under .85 of the leg's length above the ground |
| `trail({ x, y }, seconds, px)` | `xy` and `r` of what follows a head on its way: wagons, a dragon |
| `late(track, s)`, `shake(a, b, { hz, amount, around, grow, fade })` | The same a moment later. A shiver that dies away |
| `cards([[t, "front"], [t, "side"]])` | A head that turns: tracks for the parts `front` and `side` |
| `blink(t)`, `roll(x, radius)`, `bits([[t, x, height, x, t]])` | Eyelids for `s`, degrees of a ball, crumbs thrown up from behind the edge |
| `flap(a, b, { beats, up, down })`, `over(track)` | Wing beats between angles or sizes. A card that turns over, without the moment when it is edge on |
| `mirrored(sizes)` | On the root it turns the whole puppet to the left, legs and loose parts included |

Good examples: `scores/winter/bullfinch.mjs` for flight, landing and head turns,
`fox-pounce.mjs` for solved legs, a stalk and a dive, `snowman-build.mjs` for things
that roll and stick. In the drawing the part `…-hind-near-shin` is nested in `…-hind-near`:

```js
const feet = steps(x, { start: 2.6, end: 4, stride: 12, ground: 0.7, lift: 2.6, floor: 30, feet: { "hind-near": [-8, 0] } });

legs: {
  "hind-near": { in: "fox", hip: [-7, 2], bones: [5, 4.6], bend: -1,
    // It walks, stands until the leap, and then belongs to the body, stretched out behind it.
    foot: [...feet["hind-near"], [6.6, [78, 30]], [6.72, [-15, 4], "out", { on: "fox" }]] },
}
```

## Numbers that work at 20 px

- Write the story as four beats with times and hold still for a third of it, or
  nobody sees the moves. One thing moves the story, everything else holds or
  answers later.
- Order of a reaction: eyes or ears, .1 s later the head, .1 s later the body.
  Then nothing for .5 to .9 s.
- Wind-up: a crouch of .3 s and 3 px, a last dip of .16 s, then the leap within one
  frame. A leap over 75 px takes .76 s and is 12 px high.
- Contact: squash to `[1.1, .88]` in .07 s, stretch to `[.96, 1.05]` at .26 s, at rest
  at .45 s. A squash on the root also squashes the hat, so put it on the body.
- A head turns in .1 s, never slower. To cock it: 14 to 20 degrees, hold .4 s.
- Steps with legs of 10 px: a stalk has a stride of 12, 2.6 px lift and 16 px in a
  second. A trot has a stride of 20, 3.4 px lift and 50 px in a second, and the body
  dips 1.4 px at every contact.
- Wings are one card on a hinge: `s` from `[1, 1]` to `[1, -1]`, 8 beats a second, the
  far wing .02 s later.
- Loose parts: a tail 2.4 hz, damping .36, drag .09; ears 3, .3, .25; a scarf 2.6, .28,
  .22 with `hangs`.
- `sway` everywhere looks like a screen saver. Reactions are `out`, starts `in`,
  flights `throw` and `drop`.

## Room and time

- A puppet stands at most 28 px high with all that is on its head, and stays under
  33 px in a leap. The stage cuts at 34 px, and at its left and right end.
- What matters happens 6 px or more above the edge, or the trim covers it.
- A puppet that waits below the edge sits at floor + height + 10: wings and tails
  reach higher than the body.
- Everybody is gone at 93 % of the time. The runtime fades a scene in until 4 % and
  out from 95 %.
- One scene has about 30 parts, 55 animations and 60 to 90 KB of css. Keep it under
  35 parts.

## Loops

The art around the chat has computed motion too: swallows that dive, meteors that
share a radiant, wind in the bamboo. Such a script is `loops/<occasion>/<name>.mjs`.
Its default export is a function that returns css, and `pnpm generate:seasonal-scenes`
writes all loops of an occasion into its `loops.css`. A loop ends where it began.
