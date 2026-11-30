# FINDINGS — login-buddy, a fresh agent's Wisp run

Blunt, as requested. I read only `AGENTS.md` → `skills/wisp/SKILL.md` → `docs/AUTHORING.md`,
`docs/COOKBOOK.md`, `docs/FORMAT.md`, and five cookbook documents. No engine source, no showcase,
no other briefs. Everything below that I could not do from those pages I either worked around from
the CLI's own output or wrote down here.

The deliverable: "Pip", a chubby teal monster above a login field (480×360). All five project
"done" checks pass (details at the bottom).

## 1. Iteration counts

9 fix-and-recheck rounds total. By check:

- **validate**: 8 runs on my document, **0 failures**. It passed first try and after every edit.
- **lint**: 5 runs. Same two `L211`s every time (justified, see §2.5); one `L202` appeared once and
  was a real catch (blink hold segment 30 ms < 2 frames).
- **sim (plain)**: main script failed once (one mistimed expectation), then passed; `gaze.sim.json`
  and `password.sim.json` passed first try. 14 `expect` steps in the main script, 5–6 in each other.
- **sim --check-continuity**: 3 rounds to green. Round 1: four distinct `L210` causes (caret-bar
  spring 46.8 px/frame vs limit 16, arm swing 37.4°/frame vs 14, blink 0.36/frame vs 0.25, tuft lag
  15.4°/frame vs 14). Round 2: blink only (0.28 vs 0.25). Round 3: clean. Plus two confirmation
  rounds after cosmetic patches.
- **sheets/renders looked at**: 4 `sheet --states`, 3 `sheet --clip` (celebrate/shake/blink),
  9 single renders/sim snapshots. 4 visual fix rounds came out of looking: arm swing direction,
  finger size, cheeks twice.

## 2. Where the instructions were wrong, missing, ambiguous, or misleading

1. **The blink recipe cannot survive its own done-rule.** SKILL §4.2 copies transitions with no
   `duration`, and FORMAT's Transition table gives `duration` a default of `0.2`. A 0.2 s crossfade
   spans almost the entire 0.22 s blink clip, so as copied the eyes only about half-close in real
   playback — while `sheet --states` (which forces the state) shows full closure, so the sheet lies
   to you about the recipe. Worse, when I shortened the crossfade to let the authored 0.07 s
   `inQuad` close play, `--check-continuity` failed it: `eyeL.scaleY jumped 0.36 in one frame
   (limit 0.25)`. The craft-sheet blink timing (close 0.07 s, total 0.18–0.25 s, quoted in both
   SKILL §4.2 and AUTHORING §3) is **unachievable with a scale blink under L210**; I had to slow it
   to a 0.13 s close / 0.27 s total. Neither doc mentions this three-way interaction.

2. **The L210 limits are nowhere in the docs.** FORMAT's Diagnostics list says only
   "`L210` (sim) per-frame jump above limits". The limits (rotation 14°/frame, position 16 px/frame,
   scale 0.25/frame — as printed by the failures) are load-bearing authoring constraints. Relatedly,
   AUTHORING §4 recommends spring `smooth` values by body part but never warns that `smooth: 0.08`
   across a 288 px jump moves ~47 px/frame. Spring guidance without a distance term is incomplete.

3. **`sheet --states` cannot show input-guarded states, and nobody says so.** The done-rule
   (AGENTS.md rule 5, SKILL §7.5) says to look at a `--states` sheet where "every state is visually
   distinct". My `arms=covered` state is exited by `when: "!password"`, and the sheet runs with
   default inputs, so the covered row shows the hands leaving within 0.4 s and never settled —
   indistinguishable from `down`. A fresh agent following the rule literally would think the cover
   pose is broken. The workaround (`wisp render --set password=true`) exists but is mentioned only
   as a one-line flag in AGENTS.md's command table; SKILL §5's "What to look for on the sheet"
   never mentions inputs at all.

4. **Rotation interpolation takes the numeric path you wrote; no doc says so.** `-167` and `+193`
   are the same final pose, but the first swings the arms *across the belly* and the second swings
   them outward around the body. FORMAT defines `rotation` as just "degrees, clockwise". Every
   recipe uses small angles, where this never surfaces; the first time you author a >180° move
   (covering your own eyes is exactly that) you learn it from the sheet. One sentence in §3.4 would
   have saved a full iteration.

5. **`L211` flags the exact architecture the docs prescribe.** AUTHORING §2's layer table and
   SKILL recipes 4.2/4.11 build layers whose resting state drives nothing and returns by itself.
   My blink layer (`open: {}` copied from §4.2) and arms layer (`down: {}`) both drew `L211`
   "no always-on life … no binding targets its nodes", with the hint to add motion to that layer —
   which in the arms case would actively break the design (a constant pose there would override
   the base layer's breathing arm-sway). The life *does* reach those nodes, from other layers;
   the lint doesn't look across layers. Justifiable in one sentence, as the rule allows, but it
   fired on every lint run for following the book.

6. **Whether a transition may combine `after` and `when` is unspecified.** FORMAT: "At least one of
   `when`/`after`/`onDone` is required (`E145`)." I wanted "peek after 1.8 s *only while*
   `password`" and "don't blink while covered"; both need AND semantics. I worked around the first
   with transition ordering (the `!password` lines come first and win) and skipped the second
   (Pip blinks under its hands, invisibly). If AND is legal, say so; if not, say ordering is the idiom.

7. **Version soup.** SKILL.md titles itself "Wisp authoring guide (0.1.1)", AGENTS.md calls SPEC
   "currently revision 0.1.3", FORMAT.md says "Wisp 0.1.1 format reference … `docs/SPEC.md` 0.1.1",
   AUTHORING §7 describes "`wisp schema` … Use them once the CLI ships them". A fresh agent cannot
   tell which revision is normative today. (The 0.1.2-flagged `prop()`/`output:"lag"` features
   worked fine, so the header alarming about them is stale in the other direction.)

Minor: SKILL §5 says `expect` evaluates "before that step's drives — put an `expect` at least one
frame after the drive it checks", but doesn't warn that asserted values include binding offsets on
top of clip values (my shake `head.rotation` expectation had to account for the +gaze binding) or
that strong easings make one-frame-off expectations swing wildly. I recovered from the sim's own
`got` value, but the model belongs in the doc.

## 3. Error messages that did not tell me how to fix the problem

Honestly: almost none — this is the system's strength (see §5). The only misleading one:

- **L211's hint** ("Add subtle idle motion … or a pointer binding so the layer feels alive") is
  wrong advice for rest-states-by-design, per §2.5 above. The message cannot distinguish
  "forgot the idle life" from "life arrives from another layer", and its suggested fix degrades
  the second case.
- `pnpm` appends `ELIFECYCLE Command failed with exit code 1` under every failing check, which is
  pure noise next to otherwise precise diagnostics. (Not Wisp's message, but it's what an agent sees.)

I never hit a single `E…` validation error, so those messages are untested by this run — the format
reference was accurate enough that a 57-node, 5-clip, 4-layer, 13-binding document validated first try.

## 4. Things I wanted to express but could not (or only by hand-rolling)

1. **"Look at this point."** `lookX`/`lookY` measure only the pointer. Following the caret needed a
   gaze vector toward an arbitrary `(x, y)` with the same radial clamp and falloff; I hand-rolled a
   1-D version (`(caret - 0.5) * 20`, fixed y). Fine for a horizontal field, wrong for anything 2-D.
2. **Text.** There is no text node (the §3.2 type table is clear about the five node types, so this
   is a scope fact, not a doc gap). The login field's placeholder/caret had to be faked with rects.
   An agent authoring form companions will want text constantly.
3. **Multi-color confetti from one emitter.** A particle is a single painted shape, so two colors
   meant two emitters with duplicated settings and two `rate` tracks. Workable, but palette-per-
   particle or a `fills` array would be the natural expression.
4. **"Don't blink while covered"** (see §2.6) — a guard combining a timer with a condition. The
   blink still runs under the hands; invisible, so harmless, but I could not state the intent.

## 5. What I liked

- **The loop works as advertised.** validate → lint → sim → sheet → look → fix caught everything:
  the belly-crossing arm swing and grey cheeks were invisible in JSON and obvious in one glance at
  the sheet, exactly as SKILL §5 promises ("Spacing/Silhouette/Joints" checklist is genuinely useful).
- **Sim as an executable spec is excellent.** The trace prints every `statechange` with timestamps
  (it's how I asserted the seeded blink), `SIM_EXPECT` failures print the actual value, and L210
  prints value, limit, and hint. I debugged timing from output alone, never from source.
- **Layer composition pays off immediately.** "States drive only what they name… never author reset
  keys" is true in practice: the mood layer's arm-fling is silently overridden while the arms layer
  covers the eyes; breathing arm-sway passes through the arms layer's rest state; moods hand back
  via `onDone`. I wrote zero reset keys in 5 clips.
- **The recipes transfer.** Breathing lag keys (§4.1), volume-preserving squash numbers (§4.5),
  the shake decay (§4.7), emitter-rate bursts (§4.9), and `output: "lag"` ears/tuft (§4.85) all
  dropped in with only id changes and looked right on first render.
- **`wisp describe`** reproduced my machine faithfully as Mermaid diagrams — a good "did I mean
  that?" check that costs two seconds.

## Done-rule evidence (final run)

1. `pnpm wisp validate login-buddy.wisp.json` → `ok`
2. `pnpm wisp lint login-buddy.wisp.json` → only the two justified `L211`s (§2.5: both are
   rest-states-by-design whose life arrives from the base layer and bindings)
3. `pnpm wisp sim` × 3 scripts (`login-buddy.sim.json`, `gaze.sim.json`, `password.sim.json`) →
   `sim ok`, 25+ `expect` steps total covering pointer gaze, caret takeover (with pointer
   deliberately opposite), cover/peek/re-cover/uncover, blink, success hop + confetti rate,
   error shake both directions, click wiggle, and return-to-idle for every one-shot
4. `pnpm wisp sim --check-continuity` × 3 → `sim ok`, zero `L210`
5. Looked at: `out/states.png` (all states), clip sheets, `out/rest.png`, caret/pointer renders,
   and input-driven renders + sim snapshots for covered/peek (necessary because of §2.3)

---

## Round 2 — fixing the docs (same night, spec 0.1.6 → 0.1.7)

Brief: a follow-up task to fix the documentation problems found in Round 1. Method was the same loop as Round 1, applied to the
docs themselves: every factual claim I inserted was checked against the live CLI first
(`wisp schema`, probe documents in `/tmp`, sim counter-tests), and every JSON example I touched
was extracted (or assembled verbatim) and validated. Concrete probes are in `LOG.md` under
"Round 2". One procedural note: HEAD moved twice under me (orchestrator commits `c3b78e1` spec
0.1.6 engine, `698564c` spec 0.1.7), and a second agent added the stroke-trim recipe (§4.14)
while I edited; I re-read before each edit and kept edits small and local.

### What is fixed

All seven §2 findings plus the minor notes, by file:

1. **Blink recipe (was §2.1)** — SKILL §4.2 rewritten: transitions now carry `duration: 0.06`
   with a "load-bearing" warning that the 0.2 default spans the clip and that `sheet --states`
   forces the state so it cannot reveal the problem; the supported fast-blink path is now in the
   recipe (sim `"continuity": {"ignore": […], "reason": "blinks close in 4 frames"}`, spec §10),
   plus the no-waiver arithmetic (close ≥ ~0.12 s) and the ≥2-frame segment rule. Verified by
   extracting the recipe into a document: depth expectation passes through the real transition,
   continuity fails without the declaration (measured 0.30/0.38 per frame vs the 0.25 limit —
   the doc now quotes the measured number) and passes with the exemption printed. AUTHORING §3's
   craft-timing paragraph and §4 carry the same qualification.
2. **L210 limits (was §2.2)** — the numeric table (rotation 14°, position 16 px, scale 0.25,
   opacity 0.4 per frame at 60 fps) is now in SKILL §5, FORMAT's Diagnostics, and (already) SPEC
   §11; what they mean in practice is in SKILL §3.7 and AUTHORING §4: spring peak speed scales
   with `distance / T` (worked example: `smooth: 0.08` over 288 px peaked ~47 px/frame; rule of
   thumb `T ≳ D/1000` s), and eased moves budget as `range / seconds / 60 × ease factor`
   (~1.6 sine, 2 quad, 4+ `outBack`; worked example: the 193° arm swing).
3. **Sheeting input-guarded states (was §2.3)** — documented in SKILL §5 (new subsection),
   AGENTS done-rule 5, COOKBOOK point 5, and AUTHORING's debugging table: `--states` forces
   states under default inputs; use `render --set …`, `sheet --layer … --set …` (both verified
   to accept `--set` — the flag is absent from `--help`, see still-open), or a sim `snapshot`;
   `--set` is global to the run, so it is per-state evidence beside the default sheet, not a
   replacement. Pip's `out/states.png` is composited from the two real sheet runs exactly this
   way (only the covered/peek bands come from the `--set password=true` run; method in LOG).
4. **Rotation direction (was §2.4)** — one sentence in every place an author decides an angle:
   SKILL §1 (new bullet with the cover-eyes example), SKILL §3.3 table, FORMAT conventions +
   `rotation` row. SPEC §3.1 already states it.
5. **L211 (was §2.5)** — spec 0.1.6 made it document-level and the engine followed mid-session
   (Pip now lints `ok`, zero findings). Docs now say so: FORMAT Diagnostics, AUTHORING §2
   ("a rest state is a normal design… do not add filler motion"), and a SKILL §6 row warning
   against the old hint's "fix" on pre-0.1.6 engines.
6. **`after` + `when` (was §2.6)** — AND semantics stated in SKILL §3.5, FORMAT's Transition
   section, and AUTHORING §3, each with the `password`/peek and blink-guard examples. Pip now
   uses it: blink is guarded by `when: "!password"` (the sim trace shows the deferred blink
   firing at uncover instead of under the hands) and peek/re-cover carry `when: "password"`.
7. **Version soup (was §2.7)** — one line, "Wisp format 0.1 · spec revision 0.1.7", in all five
   owned files, and the stale notes are gone (SKILL's 0.1.2 "run validate before relying"
   warning; AUTHORING §7's "once the CLI ships" — replaced with the shipped
   schema/typegen/export/record commands, each exercised in Round 2). Two judgment calls: the
   brief mandated the 0.1.6 string, but spec 0.1.7 landed while I edited, so the line follows
   SPEC's own header (consistency was the point of the finding); historical mentions ("current
   since spec 0.1.2", "document-level in spec 0.1.6") remain as history, not as current claims.
8. **Expect-values minor (§2, minor)** — SKILL §5 now states asserted values are final output
   with bindings included, and that strong easings make adjacent-frame expectations meaningless;
   the `drawn`/`notDrawn`/`bounds`/`events` expectation keys are listed (all four counter-tested
   against the live sim: they fail correctly with good `SIM_EXPECT` messages).

Also closed from §4 (could not express): `aimX/aimY` (#1) and emitter `colors` (#3) were
specified (0.1.6 errata) and landed mid-session — I probed validate (E152/E102 → `ok`), gaze
behaviour (sim expectations both directions), and seeded colour picks (a mint particle from a
pink-fill emitter) before documenting them. They are now in SKILL §3.2/§3.6/§4.3/§4.10,
FORMAT's emitter/expression references, and COOKBOOK's eyes-follow/heart-burst notes. New
recipe **SKILL §4.15 "Form companion"** distils Pip (caret aim, cover/peek with AND, celebrate/
shake/wiggle, `--set` sheeting) with a worked-example pointer; its snippets are Pip-verbatim and
were extracted into a probe document that validates and lints clean, as was the §4.10 confetti
node. Pip itself now aims at the caret point (the gaze sim asserts pupil convergence at centre
caret, which only true point-aim produces) and its confetti/sparkles carry `colors`.

### Still wrong / still open

1. **`wisp schema` footer says `schemaVersion 0.1.4`** while its content already includes
   0.1.5 trim and 0.1.6 aim/colors and the spec is at 0.1.7. The docs now tell agents to trust
   schema over guessing; its own version label should track the spec revision or be dropped.
   (For most of Round 2 schema also *lagged* the engine — `aimX` validated and ran before
   `schema --search aim` returned it; caught up by the final probe.)
2. **`pnpm wisp --help` omits flags that exist**: the `sheet` line lists no `--set` (verified
   working with `--states` and `--layer`). I documented the verified behaviour in AGENTS/SKILL;
   the help text itself is outside my ownership.
3. **No text node** (Round 1 §4.2) — unchanged, presumably a scope decision; form companions
   still fake labels/carets with rects. Pip's field remains a rect + bar.
4. **`wisp diff`** was described to me as in progress and is not in `--help` as of the final
   check, so it is deliberately undocumented; AGENTS points at `--help` as the current list.
5. The blink tension is *documented*, not eliminated: craft-speed scale blinks remain over the
   L210 scale limit by design, now with two honest outs (declare it, or slow the close). A
   lid-`y` (position-budget) blink would fit under 16 px/frame without either; not yet a recipe.

### Verification (Round 2)

- Pip final gate: `validate` ok; `lint` **ok** (zero findings — document-level L211); all three
  sim scripts `sim ok` both plain and `--check-continuity`; `out/states.png` regenerated and
  looked at (covered/peek are real covered/peek rows), plus caret-left/mid/right renders and the
  multi-color celebrate sheet/snapshot.
- Docs: blink recipe, §4.15/§4.10 snippets, and the (untouched) §2 minimal document extracted and
  validated; `pnpm wisp skill` prints the updated guide; stale-version sweep clean.
