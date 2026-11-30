# FINDINGS — an agent's first pass at Wisp, from the public repo alone

Deliverable: `examples/onboarding/onboarding.wisp.json` (390×844, three screens, "Loop"), two sim
scripts, sheets in `out/`, `LOG.md`. Rules followed: no `src/`, no `crates/`, no `examples/{baby,mochi,proof}`.

**Iterations: 14** build → validate/lint → sim/sheet/render → look → fix rounds (19 builds of
`onboarding.wisp.json` from `build.mjs`, ~24 images looked at). The first version was structurally
sound; everything after iteration 10 was motion and parallax.

**Document problems: 8** (below, quoted).

**Could not express: 8** (below).

Verdict: shipping is comfortable; the *layout* model is excellent, the *paging* model is missing, and the
"smoothed number input" story is a trap for exactly the input every onboarding needs.

---

## Where the instructions were wrong, missing or confusing

### 1. A smoothed number input cannot drive state routing — and the guide doesn't notice

> "Adding `"smooth": 0.24` to a number input puts a critically damped spring on the input itself
> (`SPEC.md` §5). Every consumer — expressions, bindings, *and* 1D `blend` states (e.g. cold-to-hot gauge
> colors) — reads the smoothed value in lockstep, while `getInput` returns the target" — SKILL §8.3

`page` is the canonical onboarding input: an index 0,1,2 that the host wants *smoothed* into a slide. I
built it that way. The consequence the guide never mentions: routing (`when: "round(page) == 1"`, or any
threshold) then flips at the half-way point of the travel, i.e. **in front of the user**, and every
"entrance" state that hides content snaps it to invisible while the incoming screen is already on screen.
`--check-continuity` caught it (dozens of `L210` lines, every one of them a real flash), but nothing in the docs told me the
combination was doomed.

The working shape — and it should be in the guide — is: **smooth in the binding, not in the input**. Keep
`page` a plain step so routing is exact and happens at the click (while the incoming screen is still
off-artboard), and give each strip's `x` binding its own `spring`. That also gives you real parallax for
free, because each strip can have a different `smooth` and a different travel distance.

### 2. `L210` silently bounds page transitions to ~0.65 s, and no doc says so

> "| position (`x`, `y`, `cx`, `cy`, lengths) | 16 px |" — SKILL §5

> "Motion: Quick, tactile product timing (`120–320 ms`)" — `examples/ui-kit/README.md`

A 390 px screen slide inside `0.32 s` averages 20 px/frame; with any sine-ish ease the peak is ~1.6× the
average, so the *fastest* legal full-screen slide is ≈ `0.65 s`. Measured in my own runs: an `artStrip`
slide of 429 px peaked at **21.7 px/frame** with `{smooth: 0.26}` and needed `0.42` to pass. The guide's
craft-sheet timings ("120–320 ms") are therefore unreachable for full-screen paging without a declared
exemption — say that out loud in §4/§5 next to the budget table.

### 3. `L209` is unsatisfiable for a paged document (33 findings, one design decision)

> "Move the node inside [0..390, 0..844] or hide it with "visible": false until needed." — `L209` hint

A slide with three screens *is* three screens' worth of nodes, two of which are off-artboard at rest; that
is the point of a slide. `visible: false` is not an option (the incoming screen must be visible *while
sliding*, and `visible` is stepped in a crossfade, so it would pop mid-transition at `page` ≈ 0.5). The same
node set is also reported per leaf rather than per strip, so one design decision produced **33 identical
findings** and drowned everything else in `lint`. Suggested fix: report `L209` once per off-artboard
*subtree* with a count, and/or let a node carry `note` as a documented suppression.

### 4. `L203`'s hint argues for the wrong fix

> "Set "duration" to at least 0.1–0.25 s to crossfade smoothly." — `L203` hint

For a transition into a clip whose **frame 0 is the hidden pose** (`opacity: 0`, `y: +26`), a 0 duration is
correct: the crossfade blends from the underlying *visible* rest value, which flashes the incoming copy on
screen for 100 ms. I followed the hint once and got the flash; the fix was `duration: 0`, then later
`duration: 0.12` — only legitimate because routing moved to the click, when the incoming screen is still
off-artboard. `L203` compares property *sets*, not values; the hint should say that a short crossfade into a
clip that starts hidden is a flash, not a smooth pop.

### 5. `sheet --states` cannot be used on a phone-sized document with many states, and the hint is a dead end

> "LIMIT: raster 1023x8596 exceeds the CLI limit (8192px per side, 33554432 pixels) — lower --scale or the
> frame count" / "hint: lower `--scale` or reduce the frame/artboard size"

9 layers × 23 states × 5 frames = 115 artboards of 844 px. `--frames 1` does not reduce a `--states` grid
(it produced a single column of 23 rows, 172×8472), `--cols` did not rescue it, and `--scale 0.25` gives
98 px artboards that show nothing. The workable path — `sheet --layer <name>` per layer, plus `--set page=n`
so the strip is where that layer's states actually live — is documented in §5 but never suggested by the
error. `AGENTS.md`'s rule 5 ("render `wisp sheet … --states` and look at it") is effectively unachievable
for any multi-screen document; say "per layer, with the inputs that layer depends on".

### 6. `render`/`inspect --state l=s` do not hold the state, and the docs imply they do

> "`inspect [--state layer=state]…`" — SPEC §10, "force states"

> "`sheet --states` … disable the target layer's transitions for the row" — SKILL §8.4

So the sheet *does* disable transitions and `render`/`inspect` apparently do not. Forcing
`--state press=down` on a layer whose exit is `when: "!pressing"` silently reverted within one step, and the
render was byte-identical to `press=up`. Nothing printed a note (unlike `sim`, which is scrupulous). I spent
a cycle convinced my pose was broken and only `inspect` bounds told me the state had flipped back. Either
hold the state in `render` too, or print the `sim`-style note.

### 7. `describe` drops `when` guards from the host contract

> "- click on "btn": emit "started"" — `wisp describe` output

That listener carries `when: "round(page) == 2"` and `pass: true`; `describe` prints neither, so the printed
contract says the button emits `started` on every click. `description` and `typegen` are how a host is wired;
`describe` should not silently under-report conditions.

### 8. Small ones

- **`font embed` needs `pyftsubset`**: only `--help` says "Requires FontTools (pyftsubset)". SKILL §8.5 says
  "Embed a subsetted TrueType (`glyf`) font in root `fonts` via `wisp font embed …" with no dependency note.
  On a machine without Homebrew Python, the whole `text` story is blocked. Also: the one in-repo font
  (`WispTestSans`, Lato/OFL) has **one weight** — nobody tells you, so a designer's "semibold button label"
  is impossible and hierarchy has to come from size and colour alone.
- **`outCubic` is missing from the easing-peak table**: "the peak factor is ~1.6 for `inOutSine`, 2 for
  `inQuad`/`outQuad`, and 4+ for `outBack`" (AUTHORING §4) — `outCubic` is 3, and it is exactly the trap for
  a 134° arm raise (`21°/frame`, limit 14). I hit it twice (wave, then celebration arms).
- **`origin` vs `x` on a group**: my bug, but the failure mode is silent — three screens of text rendered on
  top of each other, `validate` ok, `lint` silent. There is no lint for "two `text` nodes overlap by >80 %".
  That single check would have saved two iterations.
- **No document-level `continuity` policy**: `continuity` exists only in a sim script (SPEC §10), so a
  host-visible fast move (a dot jump from screen 2 to screen 0 = 858 px of spring travel) is a hard failure in
  any honest sim. See below.

---

## What I wanted to express and could not

1. **Per-strip transition timing/easing.** The only slide primitive is one spring per binding, so the
   background/copy/artwork cascade is *tuned*, not authored. I wanted "background: 0.55 × 380 px, `outBack`,
   0.55 s" and got "pick three `smooth` values until the peak clears 16 px/frame".
2. **"Has the page settled?"** — a condition on a binding's spring output (or on `is()` with a settled flag).
   Without it, entrance timing is a magic constant (`ARRIVE = 0.16`) that must be hand-matched to the spring
   constants; change one, retune the other. This is the single most useful missing primitive for onboarding
   flows.
3. **A two-screen jump.** Clicking dot 0 from screen 2 is legal and reasonable; the strips travel 858 px and
   `L210` fails. There is no way to declare "host-initiated jumps may be faster" per document, and no
   `clamp`-style easing on a binding.
4. **Holding a `once` clip's last frame** without re-stating every final value in a pose (`party → happy`).
   The pose and the clip's last keys can drift apart silently; a `"loop": "once", "hold": true` state option
   would remove a whole class of duplication.
5. **Type.** No weight/italic/underline, no auto-fit, no letter-spacing per run. "Get started" wants
   semibold; the subset has one weight, so the button reads by colour and size only.
6. **Masks beyond "clip to a shape".** The polished version of this page transition masks each strip to the
   artboard with a soft gradient edge; `clip` only takes a shape's filled geometry, so nodes leave the frame
   hard against the artboard edge.
7. **Per-corner radius / per-side borders** for the habit rows (22 px top, 18 px bottom would read softer
   against the ground wash). `radius` is one number.
8. **Colour expressions.** Every shade (`#DCCFBC`, `#EFE1CB`, `#134F3B`) is hand-picked; with `fill`/`stroke`
   animatable between two keys but no `mix(colorA, colorB, t)` there is no themeable version of this document.

---

## What I liked — the parts that were genuinely good

- **Rest is identity**, and "a state that does not drive `head.x` does not zero it … Never author 'reset'
  keys." This bought me the whole document: the breathing layer never knows about entrances, entrances never
  know about the celebration, and `party → happy` leaves the breathing alone.
- **`stroke.trimEnd`** for the checkmarks and the progress ring. Exactly the right primitive, worked first
  try from `check-draw` + `progress-ring-trim`, and it is what makes the "three rows tick off" read as
  designed rather than generated.
- **Emitters with `colors` + animatable `rate`.** Multi-colour confetti in one node, particles that outlive
  the clip. §4.10's numbers were close enough to ship on the first bake.
- **`sim`'s `expect` vocabulary.** `drawn` / `notDrawn` / `bounds` / `events` let me assert things that
  matter ("the checkmark really drew", "`mouthC` is hidden in the happy pose") instead of asserting states
  that can pass while the face is missing. And the notes it prints — "note: state checkIn exited at t=0.02
  via when …; sheet holds checking" — are exactly the honesty a tool needs.
- **Every `L210` was a real bug.** 48 of them, then 12, then 0; none was noise. The limit is harsh for
  paging (problem 2) but it is not wrong.
- **`L214`** found a genuinely dead node (a happy mouth on the mascot that never celebrates) on the first
  lint. **`L202`, `L204`, `L208`** were silent because the document was actually fine — no false positives
  except the `L203` case above.
- `--set` / `--pointer` on `sheet` and `render`, `font embed --from-doc`, `describe`'s state diagram,
  `schema`, `typegen`: all correct on first use, no guessing. The whole `text` path (subset → `${}` template
  → baseline/`align`) took one attempt.
