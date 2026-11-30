# Wisp Showcase — Animated Baby (`examples/baby/baby.wisp.json`)

Production interactive character animation built in Wisp 0.1 from the v2+elbow baby SVG rig (`art/concepts/agy/baby.svg`), driven by `examples/baby/build.mjs` (from `examples/baby/baby-base.wisp.json`).

## 1. Rig Hierarchy, Elbows & Knees (Pass 3 + Knees)

- Both arms (`armL > forearmL > handL`, `armR > forearmR > handR`) and both legs (`legL > shinL > footL`, `legR > shinR > footR`) are articulated in both `art/concepts/agy/baby.svg` (source of truth) and `examples/baby/baby-base.wisp.json` (edited in place so all existing shape IDs remain intact).
- Circular ball-joint overlap at the elbows (`forearmL.origin = [187, 395]`, `forearmR.origin = [413, 395]`) and knees (`shinL.origin = [210, 470]`, `shinR.origin = [390, 470]`) bends seamlessly with zero gaps or seams — verified in `examples/baby/out/elbow-pose-sheet.png` and `examples/baby/out/knee-pose-sheet.png`.

## 2. Host Interface Contract

### Inputs (`machine.inputs`)
- **Public Triggers**: `cry`, `love`, `no`, `flail`, `laugh`, `surprise`, `calm`
- **Internal Bool**: `_doubleBlink` (controls occasional ~22% double-blink cadence inside `blink`)

### Events
- Every state in layer `mood` emits `{ "emit": "mood", "data": "<state>" }` on enter (`idle`, `cry`, `love`, `no`, `flail`, `laugh`, `surprise`, `sleepy`).

### Layers (`machine.layers`)
1. **`breath`** (`override`, always on): 2.0 s loop (`breathing`) expanding torso/belly on ~42% inhale and relaxing on ~58% exhale, with `head.y` / `head.rotation` lagging ~0.10 s behind chest expansion and subtle `floorShadow` breathing response.
2. **`sway`** (`add`, always on): 6.0 s `noise`-oscillator layer adding continuous low-frequency organic drift to `body`, `head`, `armL`, `armR`, `forearmL`, `forearmR`, `legL`, and `legR`.
3. **`mood`** (`override`, initial `idle`) — every active mood entry starts with clear anticipation (2–4 frames opposite) and arrival overshoot (verified on `out/entry-04s.png`), and each mood uses real bent-elbow acting:
   - `idle`: calm relaxed smile, subtle breathing arm float (`breath` + `sway` + `blink` provide continuous life).
   - `cry`: anticipation inhale (`scaleY: 1.07`) & pout while elbows pre-fold (`forearmL/R: ±46°` so arms never sweep straight out sideways) → squeezed `><` eyes (`eyesSqueeze`), sad brows, wide wailing mouth + tongue, 5.2 Hz chin/mouth/eye tremor, fists held high tight beside the cheeks with real ~100° bent elbows (`armL/R: ±78° → ±70°`, `forearmL/R: ±108° → ±98°`) trembling at `5.0 / 5.2 Hz`, dropping bent on each sob and pumping back up; grounded sobbing squash (`body.scaleY: 0.83–0.84`, `body.y: +9..+10`), agitated leg kicks, and rich streaming tears (`tearsL`, `tearsR`, ~26 px drops, `rate: 11.5`, `life: [0.95, 1.35]`). Holds until `calm`, pointer back on page for 1.0 s, or 7.0 s max.
   - `love` (`3.2 s`, `once` → `idle`): anticipation dip (`scaleY: 0.91`, counter-tilt `-5.5°`, elbows tucked `±20°`, heart eyes `0.42`) → open forward "pick me up!" hug with soft natural elbow bend (`armL/R: ±82°`, `forearmL/R: ±26°`, `armL/R.scale: 1.09`), active wiggling hands (`±16°`), happy body sway (`±6.5°`), heart eyes pop (`1.20` overshoot → `1.0` pulsing), and dual heart emitters (`hearts` large + `heartsSmall` small, mounted on `baby` so they rise straight up symmetrically even when the head tilts).
   - `no` (`0.9 s`, `once` → `idle`): anticipation counter-turn (`+8°`) → decaying head shakes (`-22° → +20° → -17° → +11° → -5° → 0°`) with contrapposto body counter-rotation (`+5.5° → -5.0° → +4.0° → -2.6°`), furrowed angry brows, pout mouth, grumpy half-lidded side-eye, stubborn folded forearms across the tummy (`armL/R: ∓18°`, `forearmL/R: ∓82°`), and a grumpy left foot tap (`+16°`).
   - `flail` (`2.6 s`, `once` → `idle`): anticipation crouch → full-range overhead-to-down arms (`armL/R` `1.65 / 1.85 Hz`, out of phase) with straighter forearms whipping dynamically on `output: "lag"` + big kicking legs (`±38°` at `2.35 / 2.55 Hz`, out of phase) with whipping feet; volume-preserving body bounce; `bigSmile` + raised brows.
   - `laugh` (`2.4 s`, `once` → `idle`): anticipation dip → `forearmR` folds right across the tummy (`armR: +14°`, `forearmR: +86° ± 10°` hugging/patting the belly!) while `armL` + `forearmL` bounce joyfully up (`armL: +70°`, `forearmL: +44° ± 13°`), closed happy crescent eyes (`eyesHappy`), `bigSmile`, strong blush, 4.8 Hz diaphragmatic giggle pulses, and cheerful alternating leg kicks.
   - `surprise` (`0.9 s`, `once` → `idle`): crisp anticipation crouch (`scaleY: 0.85`, `baby.y: +6`, elbows tucked `∓26°`) → launches airborne off floor shadow (`baby.y: -20`, `scaleY: 1.14`) with arms shooting straight overhead (`+116°/-114°`) as `forearmL/R` whip organically via `output: "lag"`, legs kick up (`+30°/-28°`), wide eyes, `o` mouth, raised brows, falling `sweat` drop → bouncy cushion land & settle.
   - `sleepy` (`4.2 s` loop, holds until pointer moves → `surprise` → `idle`): lids droop shut (`42 → 65 px`), relaxed bent arms in lap (`forearmL/R: ∓32..42°`), deep slow chin-drop head nod (`-3° → -23°`, `head.y: +15`) that sharply catches itself (`outBack` pop upright to `+3°`, eyes popping open to `22 px`, brows lifting `-5 px`) before drifting heavy again, floating `zzz`.
4. **`blink`** (`override`, states `open` and `blink`): seeded random interval `[2.5, 5.5] s` (with ~22% double-blink after `0.22 s`), snappy `0.216 s` asymmetric blink (`0.07 s` fast `inQuad` close, `0.036 s` hold, `0.11 s` natural `outCubic` reopen) sliding `lidL`/`lidR` (`0 → 65 px`) while fading `lashL`/`lashR` (`1 → 0 → 1`). Sim scripts ignore `lidL.y`/`lidR.y` under `continuity.ignore` per Spec 0.1.4 §10. Suppressed automatically during `cry`, `laugh`, `sleepy`, and `no`.
5. **`presence`** (`override`): uses Spec 0.1.4 `pointer.present` (true while the user is anywhere on the page, including over external mood buttons or after a phone tap, until `pointerLeave()`): `unvisited → present → away → awayLong (5 s → fire cry) → returned → returnedCalm (1 s back on page → fire calm) → present`.
6. **`shake`** (`override`): detects active fast pointer shaking anywhere on the page (`pointer.present && pointer.speed > 1000 && pointer.idle < 0.08` sustained `0.12 s` → fires `no`, 1.1 s cooldown) without false-firing on single pointer jumps.

### Listeners (`machine.listeners`)
- Click `nose` (with `16×13` low-opacity hit cushion `noseHit`) → `surprise`
- Click `head` → `love` (works cleanly behind nested `nose` via SPEC 0.1.4 §5.3 dynamic hit-point ranking)
- Click `belly` / `torso` → `laugh`
- Click `handL` / `handR` / `footL` / `footR` → `flail`
- `pointermove` while `is("mood", "sleepy")` → `surprise` (transitions `onDone` to `idle`)

## 3. Bindings (Layered Springs + Hierarchical Follow-Through Lag)

| Target | Expression / Mode | Spring / Output | Weight (`mix()`) |
| :--- | :--- | :--- | :--- |
| `irisL.x/y`, `irisR.x/y` | `lookX/Y("eyeL/R", 8, 220)` (`add`, clamp `±8`) | `smooth: 0.055` (eyes lead) | `clamp(1 - cry - laugh - no - 0.75*sleepy, 0, 1)` |
| `head.rotation`, `head.x/y` | `lookX/Y("baby", 12 / 7 / 5, 260)` (`add`) | `stiffness: 120, damping: 14` / `smooth: 0.14` | `clamp(1 - no - 0.7*cry - 0.8*sleepy, 0, 1)` |
| `body.rotation` | `lookX("baby", 4.5, 280)` (`add`, clamp `±5.5`) | `smooth: 0.24` (body follows head) | `clamp(1 - 0.8*no - 0.5*cry - 0.8*sleepy, 0, 1)` |
| `hair.rotation` | `prop("head.rotation")` (`add`, clamp `±26`) | `stiffness: 72, damping: 7.4`, `output: "lag"`, `gain: 0.95` | `1` |
| `earL/R.rotation` | `prop("head.rotation")` (`add`, clamp `±14`) | `stiffness: 110, damping: 8.0`, `output: "lag"`, `gain: 0.5` | `1` |
| `forearmL/R.rotation` | `prop("armL/R.rotation")` (`add`, clamp `±32`) | `stiffness: 78, damping: 7.4`, `output: "lag"`, `gain: 0.62` | `1` |
| `handL/R.rotation` | `prop("armL/R.rotation") + prop("forearmL/R.rotation")` (`add`, clamp `±34`) | `stiffness: 86, damping: 7.6`, `output: "lag"`, `gain: 0.55` | `1` |
| `shinL/R.rotation` | `prop("legL/R.rotation")` (`add`, clamp `±34`) | `stiffness: 76, damping: 6.8`, `output: "lag"`, `gain: 0.72` | `1` |
| `footL/R.rotation` | `prop("legL/R.rotation") + prop("shinL/R.rotation")` (`add`, clamp `±32`) | `stiffness: 84, damping: 6.6`, `output: "lag"`, `gain: 0.65` | `1` |

## 4. Verification Performed (Pass 3)

- `pnpm wisp validate examples/baby/baby.wisp.json` → **ok** (0 errors).
- `pnpm wisp lint examples/baby/baby.wisp.json --json` → **`{"ok":true}`** (0 errors, 0 warnings; single expected `info` `L211` on `blink.open` so `sleepy` lids pass through).
- All **8/8** continuity simulation scripts pass with `--check-continuity`:
  - `examples/baby/sim/follow.sim.json` — far left/right/up/down gaze & head/body follow signs and amplitudes.
  - `examples/baby/sim/moods.sim.json` — every trigger, `mood` event, `drawn` particle/expression proofs, and auto-return to `idle`.
  - `examples/baby/sim/pointer.sim.json` — clicks on `head`, `belly`, `hand`, `foot`, `nose`, leave 5 s → `cry` → return 1 s → `idle`, shake → `no`, idle 9 s → `sleepy` → move → `surprise` → `idle`.
  - `examples/baby/sim/interrupt.sim.json` — rapid mid-crossfade trigger interruptions across all moods.
  - `examples/baby/sim/outside-artboard.sim.json` — parks pointer outside the artboard at `(750, 300)` for `7.0 s` and verifies `presence=present`, `mood` stays `idle`, and eyes/head track right.
  - `examples/baby/sim/leave-cry.sim.json` — calls `pointer: null`, verifies `idle` through `4.5 s`, enters `cry` after `~5 s`, and calms `~1 s` after returning at `(750, 300)`.
  - `examples/baby/sim/phone-touch.sim.json` — single tummy tap (`click: [300, 410]`), then 8 s untouched → laughs, returns to `idle`, never cries.
  - `examples/baby/sim/tour.sim.json` — 41.6 s end-to-end showcase covering cursor wander, every click target, shake, pointer leave/return, stillness → `sleepy` (with nod & catch) → wake.
- Recorded `examples/baby/out/baby-tour.mp4` (`1248 frames, 1200×1200 @ 30 fps`) via `baton run --lane encode` and inspected every beat on two full ffmpeg frame strips (`0–20 s` and `20–41.6 s`).
- Visually inspected `elbow-pose-sheet.png`, `all-states.png`, `entry-04s.png`, and every `sheet-*.png` in `examples/baby/out/`.

## 5. Remaining Weakest Spot / Future Polish

- **Tour video stillness pacing**: The 9 s stillness before `sleepy` in `baby-tour.mp4` is faithful to the live state machine's `after: 9.0` rule (so viewers see natural breathing and blinking), though a shorter marketing cut could use a slightly trimmed wait if desired.
