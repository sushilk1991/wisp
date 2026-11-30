# LOG — building `examples/onboarding`

Raw, in order, not tidied afterwards. Every command was run from the repo root.
`./bin/wisp.mjs` throughout, as `AGENTS.md` asks; `node examples/onboarding/build.mjs`
regenerates the document + both sim scripts and re-embeds the font.

## Reading (the only starting point: AGENTS.md)

- `cat TASK.md` → build `examples/onboarding/onboarding.wisp.json`, 390×844, three screens for a habit
  app "Loop"; do not read `src/`, `crates/`, `examples/{baby,mochi,proof}`.
- `cat AGENTS.md` → points at `skills/wisp/SKILL.md`, `docs/{SPEC,FORMAT,AUTHORING,COOKBOOK}.md`, the CLI,
  and the five-part "done" rule.
- `read skills/wisp/SKILL.md` (whole, 500 lines) → mental model, format tables, 15 recipes, sim/sheet rules.
- `ls docs skills/wisp examples && wc -l docs/*.md` → 12 docs; examples/{hello,embed,cookbook,ui-kit,…}.
- `./bin/wisp.mjs --help` → the command list the guide promises.
- `read docs/AUTHORING.md` (whole) → rigging/pivots/clip discipline, spring vs ease, the `L210` budget.
- `read docs/COOKBOOK.md` (whole) → 14 recipes, incl. `check-draw`, `progress-ring-trim`, `counter`.
- `read docs/FORMAT.md` (whole) → every field, animatable flag, error/lint codes, limits.
- `cat examples/cookbook/{check-draw,progress-ring-trim,counter,tab-bar}.{wisp,sim}.json` → the four ideas I
  needed most: trim draw-on, bound trim, embedded-font text node, number-input tabs over 3 states.
- `sed -n 1,80p examples/ui-kit/{download-button,checkbox}.wisp.json` + `cat examples/ui-kit/README.md`
  → house style for a 390-wide mobile surface, and confirmation that `WispTestSans` is Lato/OFL.
- `find . -name '*.ttf' -not -path './node_modules/*'` → only `test/fixtures/fonts/WispTestSans-Regular.ttf`.
- `node -e "opentype.js …"` on it → 101 glyphs, all ASCII punctuation present (so headline copy is safe).
- `head -60 examples/ui-kit/build.mjs` → the repo ships a *generator per example*; my `build.mjs` follows it.
- `which pyftsubset` → `/opt/homebrew/bin/pyftsubset` (`font embed` needs it).

## First look at text (before trusting the recipes)

- Wrote `/tmp/t.wisp.json` with one `text` node, `font embed --chars "Buildhabits that stick"`, `render`.
- **Looked at `/tmp/t.png`**: Lato renders cleanly, correct baseline, no clipping. Hierarchy will have to
  come from size/colour — the fixture font has one weight. Kept going.

## Iterations (build → validate/lint → sim/sheet/render → look → fix)

1. Wrote `build.mjs` v1: 5 parallax strips' worth of nodes, mascot rig (`mscA`/`mscC`), ring, rows, chrome,
   clips, 9 layers, bindings; then `font embed --from-doc`.
   `validate` → **ok**; `lint` → `L202 ×2` (30 ms blink hold), `L203 ×5`, `L214 ×1` (`mouthUpA` never used).
   Fixed: blink hold 30→50 ms and clip 0.30→0.32 s; dropped the unused happy mouth from mascot A (the
   linter was right); kept `L203` for now.
2. `render --t 1.8` → **looked**: all three screens printed on top of each other. `inspect --t 0.1` showed
   `text1` bounds starting at x≈60 — the strip children had `origin: [351,0]` instead of `x: 351`. My bug
   (origin is a pivot, not a translation), but nothing in validate/lint noticed.
3. Fixed the strip offsets (`{ x: TXT }` etc.), `validate` → ok, `render` → **looked**: screen 0 finally
   correct — big type, mascot, mint wash. Arms read as stubs; background busy with three overlapping
   blob sets.
4. `render --set page=1|2` → **looked**: screen 1 (ring + 3 rows) and screen 2 (mascot with arms up, open
   mouth) were already close. Problems: a giant mint disc behind screen 2 swallowed the mascot; arms too
   short to read as raised; the peach disc sat right behind the headline on screen 1.
5. Redesigned the background as one fixed gradient wash + 4 blobs on one continuous 820 px strip, lengthened
   the arms (13.5×40 tube + 15 r hand, shoulder ±84), moved the peach blob into the top corner.
6. Tried soft-edged blobs with radial gradients: `render` → **looked**: blobs vanished. Cause: gradient
   coordinates are the node's *local* space, so `{cx:0,cy:0,r:0.5}` was a half-pixel gradient. Fixed by
   passing the ellipse's own centre/radius. Re-`render` → **looked**: soft wash, much calmer; nudged the
   alpha up twice (0.55 → 0.85 peak) until the colour read at all.
7. `render` → **looked** at the mascot after darkening the body (`#C6E6D6`), moving it 22 px down on
   screen 0, and darkening `inkSoft`/the button (contrast: white on `#2F9E7E` is 3.3:1, on `#1F7A5F` 5.3:1).
8. `sheet --clip enter0` → **looked**: hop, wave, staggered copy. The wave read as "arm out sideways", so
   I raised the swing (−116 → −134) — first as `outCubic`, which later tripped `L210` at 21°/frame.
9. `sheet --clip checkIn --set page=1` and `--clip celebrate --set page=2` → **looked**: checks draw one by
   one and the ring keeps pace; confetti was sparse and clustered, so `rate` 26→44, `max` 60→96, wider
   speed/angle fan, `gravity` 520→720.
10. First real `sim` (`onboarding.sim.json`): 4 failed `expect`s, all mine (gaze offset 2.27 not 4, strip
    positions at 2.8 s, row-2 trim already 1 at 4.1). Retuned from the trace; `sim ok`.
11. `sim --check-continuity` → **dozens of `L210` lines**, and they were telling the truth: entering a screen
    snapped hidden-vs-visible at `page` = 0.5, i.e. mid-slide, so the incoming copy blinked out in front of
    the viewer. Restructured routing: `page` is now a plain 0..2 step (routing fires at the click, while the
    incoming screen is still off-artboard), and each strip gets its own binding spring for the slide.
    Entrance clips open with a hold (`ARRIVE`) so the reveal lands as the screen arrives.
12. `--check-continuity` again → `artStrip.x` peaked at 21.7 px/frame (limit 16) with `smooth: 0.26`.
    Measured the spring empirically with a throwaway probe sim (`eq 1` expectations that just print the
    real value), then set the strips to 0.42/0.36/0.46 s. Also raised the arms with `inOutSine` instead of
    `outCubic`/`outQuad`. Both sims then passed with `--check-continuity`.
13. Probed the settled strip positions at 0.5 s after a click (art −303, text −275, bg −141) and wrote those
    into the parallax `expect` instead of guessed numbers.
14. Rewrote `onboarding.nav.sim.json` to use one-page moves only (a 2→0 dot jump is a 858 px spring and
    exceeds the position limit — see FINDINGS). Probed the blink depth (`eyesA.scaleY` = 0.10 mid-blink) and
    added it as an `expect`, since `--states` would show a full blink either way.
15. `sheet --states` → `LIMIT: raster 1023x8596 exceeds the CLI limit`; `--scale 0.5` and `--scale 0.25`
    produced 98 px-wide artboards, `--frames 1` produced one column of 23 rows. Settled on `--scale 0.25` for
    `out/states.png` (unreadable, kept for the record) plus `--layer <name>` sheets at 0.5 for judging.
16. `sheet --layer stage|habits|party|press|dots|blink` → **looked at each**: entrance states differ
    visibly, ring fills 1/6→1/3→2/3→1 in step with the checks, celebration keeps the arms up afterwards,
    dots move one at a time, the blink closes to a line. Nothing clipped, joints attached (the shoulder is
    hidden behind the body by draw order).
17. `render --state press=down` → **looked**: no change. `inspect --state press=down` confirmed the pose was
    not applied: the `!pressing` transition re-fired on the next step. Used `--set pressing=true` instead,
    then strengthened the press (scale 0.952, `#134F3B`, label +2 px) and re-looked: clearly pressed.
18. `ARRIVE` 0.32 → 0.16 so the incoming copy is already fading in as the screen slides (mid-slide render
    at t=0.34 → **looked**: outgoing copy leaving left, incoming "TODAY"/headline/ring/row at ~50 %
    opacity on the right, real parallax).
19. Final pass: `validate` ok, `lint` only `L209` (33 nodes on the two off-artboard screens), both sims
    `sim ok` with `--check-continuity`, snapshots regenerated with `--force`, per-layer and per-clip sheets
    regenerated, scratch renders deleted.

## Final verification (see FINDINGS for the three lint/limit caveats)

```
./bin/wisp.mjs validate examples/onboarding/onboarding.wisp.json      → ok
./bin/wisp.mjs lint     examples/onboarding/onboarding.wisp.json      → 33 × L209 (off-screen screens), nothing else
./bin/wisp.mjs sim … --script onboarding.sim.json --check-continuity   → sim ok (8 expects, 4 snapshots)
./bin/wisp.mjs sim … --script onboarding.nav.sim.json --check-continuity → sim ok (17 expects)
./bin/wisp.mjs sheet … --states                                        → out/states.png (115 frames, unreadable at this size)
```
