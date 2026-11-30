# Orbit — a personalised year-in-reading story

![Orbit recap tour](../../docs/media/recap.gif)

Orbit is a five-card, tap-through "your year in reading" story at phone size (390×844), the kind of
personalised recap a reading app shows in December. It is one Wisp document, [`recap.wisp.json`](recap.wisp.json),
built from reusable components, driven by plain host inputs, and played by the same small runtime on the web,
iOS and Android.

1. **Books read.** A count-up of the year's books on odometer digits, three satellites (a book, a sparkle, a dot)
   orbiting the number, and a pill with the pace ("one every 13.5 days").
2. **Pages.** The page count climbs and a tower of up to eighteen books drops in step with it, one book for
   about every 600 pages, each with a fall, a squash and a settle.
3. **Twelve months.** Twelve spring-loaded bars rise in a stagger; the best month is named in large type and its
   bar glows and sparks.
4. **Longest streak.** A ring fills toward the next milestone (7, 14, 30, 60, 100, 180, 365 days) with a comet
   riding its head, a flame, and the streak counting up inside.
5. **Closing card.** "What a year." with the reader's name on a name tag, the book of the year on a plate, three mini
   rings (books, pages, streak), confetti, a Replay button and three theme swatches.

Moving between cards is a circular reveal that blooms from where the viewer tapped (and collapses back the same
way), driven by springs, so quick double taps, a drag that changes its mind and a host that jumps from card 0 to
card 4 are all continuous.

## Host contract

Drive it with `setInput(name, value)` (or `--set name=value` in the CLI).

| Input | Type | Default | Meaning |
|---|---|---|---|
| `card` | number 0–4 | 0 | the visible card; the viewer also moves it with gestures (below) |
| `books` | number 0–999 | 27 | books finished this year |
| `pages` | number 0–999 999 | 9640 | pages read; sets the tower height and the count-up |
| `streak` | number 0–9999 | 41 | longest streak in days; the ring fills toward the next milestone above it |
| `m0` … `m11` | number 0–999 | 2 1 3 2 2 4 5 3 2 1 1 1 | books finished per month, January first; the tallest is highlighted and named |
| `name` | string, ≤ 40 characters | `Maya` | the reader's name (shown on cards 1 and 5; shrinks to fit via `maxWidth`) |
| `title` | string, ≤ 48 characters | `The Lighthouse Keeper’s Atlas` | the book of the year (card 5; shrinks to fit via `maxWidth`) |
| `theme` | number 0–2 | 0 | 0 Dusk, 1 Paper, 2 Citrus; cross-dissolves, even mid-story |

`sx`, `sy`, `pk` and `o1x`…`o4y` are gesture state the document keeps for itself; hosts leave them alone.

There are no triggers and the document emits no events. To follow the viewer, listen for `input` events on `card`
(gestures and Replay change it) and `theme` (the swatches change it), or read them with `getInput`.

Changing a number restages its card: counters glide to the new value, the tower regrows (slabs fall in or lift
out), bars re-rise, the ring refills. The layout is built for the whole declared range: a 6-digit page count
shrinks to fit and zero is a flat row of dots. Give `name` a value: an empty one leaves the greeting and the name tag
blank.

**Pointer.** Forward `pointermove`, `pointerdown` and `pointerup` in artboard coordinates (touch ends with
`pointerUp`, a cancelled touch with `pointerCancel`).

| Gesture | Result |
|---|---|
| tap the right two thirds | next card (bloom from the tap point) |
| tap the left third (x < 120) | previous card |
| swipe left / right by more than 40 px | next / previous card |
| drag | previews the bloom, or the collapse, while the finger is down; letting go without enough travel puts it back |
| drag 18–40 px and release | nothing (neither a tap nor a swipe) |
| tap **Replay** or a theme swatch on the closing card | back to card 1 / change `theme` (these answer only while the closing card is the visible one) |

A release is decided from the drag the finger made (`pk`), never from a remembered press position, so a press and
a release delivered in the same frame (a trackpad tap, a dropped frame) navigate exactly like two frames apart.

### Long text

All three host-supplied text fields carry `maxWidth` (SPEC §18, 0.2.5): the card 1 greeting (`334 px`,
Inter Regular 19 px), the closing card's name tag (`298 px` inside the 334 px pill, Inter Bold 26 px) and
the book-of-the-year plate (`254 px`, Inter Bold 16 px). Short strings — including the defaults — keep
their authored size (`fitSize === size`); longer strings up to the input caps (`40` characters for `name`,
`48` for `title`, cut by the engine beyond that) shrink in the same step so they never overflow their
containers while staying readable on a phone screen. For book titles longer than 48 characters, shorten
them in the host with an ellipsis (`…`) before passing them to the document. `recap-extremes.sim.json`
verifies both `fitSize` and `bounds` for the defaults, a 40-character name (mixed case and ALL CAPS) and
a 48-character title.

## Components

Everything repeated is a component (SPEC §21) defined once in [`components.mjs`](components.mjs), and each card
([`cards.mjs`](cards.mjs)) is itself a component:

| Component | Used for | Notes |
|---|---|---|
| `digits` | every number | tabular odometer: one fixed-pitch cell per digit, thousands comma, size and position derived from the final digit count, so numbers never jump or clip |
| `stat` | hero counts, closing trio | `digits` + caption + a settle bump when the count lands |
| `orbit` | books card | a tilted ring with one satellite; placed twice (behind and in front of the number) for depth |
| `ring` | streak card, closing trio | stroke-trim progress with a comet and sparks; scale the instance to size it |
| `slab` / `stack` | pages card | one book that falls, squashes and settles / the tower that drops them in step with the count |
| `bar` | month chart | spring height with overshoot, a staggered rise, a value label that rides the top, a spark crown for the peak |
| `chrome` | all cards | story progress, wordmark, tap hint and the press ripple |

Theming: a parent cannot pose the inside of an instance, so every component takes one number, `tp = theme + 3 ×
card`, and colours itself with a one-dimensional blend of constant-colour clips. `lib.mjs` turns `@role` colours
into those clips, which is why the three themes (and a different accent per card) are data, not code.

## Run it

```sh
./bin/wisp.mjs dev examples/recap/recap.wisp.json            # play it in Studio
./bin/wisp.mjs describe examples/recap/recap.wisp.json       # the host contract as prose
./bin/wisp.mjs render examples/recap/recap.wisp.json -o out/card3.png --t 5 --set card=3 --set theme=1
./bin/wisp.mjs sheet examples/recap/recap.wisp.json -o out/enter.png --component card1 --layer enter --set show=true
node examples/recap/build.mjs                                # regenerate the document and its sim scripts
```

Verification (all five pass with `--check-continuity`, no overrides, and lint is clean). The sims are
generated into this folder by `build.mjs`; the TypeScript and Rust/WASM engines produce identical frames for each:

```sh
for s in recap recap-tour recap-gestures recap-inputs recap-extremes; do
  ./bin/wisp.mjs sim examples/recap/recap.wisp.json --script examples/recap/$s.sim.json --check-continuity --no-snapshots
done
```

| Script | What it proves |
|---|---|
| `recap.sim.json` | the full tour: count-ups land on 27 / 9,640 / 41, the tower has 16 books, July is the best month, the ring is 41/60, themes switch, Replay restarts the count |
| `recap-tour.sim.json` | the tighter walk (with a swipe) the GIF is recorded from |
| `recap-gestures.sim.json` | same-frame clicks, tap, swipe, slop, drag preview and cancel, clamps at both ends, host jumps, a mid-wipe reversal, and that the closing card's buttons cannot eat taps while it is leaving or still opening |
| `recap-inputs.sim.json` | every input: books 0/999, pages 1/4,200/999,999, streak 7/365/9999, months (one peak, all zero, a flat year), accents and control characters in strings, and a recolour check of all three themes on a card and on a node three components deep |
| `recap-extremes.sim.json` | 40-character names (mixed case and capitals) and a 48-character title shrink via `maxWidth` while defaults keep their authored `fitSize`; "September" as the peak month, 999 in every bar, 999,999 pages: all inside their margins |

The GIF is made with `node examples/recap/make-gif.mjs` (needs ffmpeg and gifsicle). The document is never at rest (the satellites and the tap hint always move), so a host that cares about battery should stop calling `advance` when the story is off screen.

`wisp sheet --states` has nothing to show here because the layers live inside components; sheet a card with `--component card1 --layer enter --set show=true`, or a part with `--component bar --layer grow --set go=true`. `out/` holds those sheets and the 15 card × theme renders.

## Fonts

Inter Bold and Regular, subset and embedded; Inter is licensed under the SIL OFL 1.1. See
[`fonts/README.md`](fonts/README.md). All artwork, copy and colour in this folder is original.
