# Pal (PeePooPal mascot) in Wisp

`pal.wisp.json` is the classic SwiftUI Pal (PeePooPal `Shared/Pal.swift`) redrawn in Wisp. It keeps
the same body, diaper, tabs, curl, cheeks, eyes and palette (`Ink.pal*`), and adds expressions, squash
and stretch, follow-through, a blink, gaze and one-shot reactions. `build.mjs` generates it, because
several tracks are sampled from the Swift formulas (feeding, the z's and the sparkles). Edit
`build.mjs`, never the JSON:

```sh
node art/peepoopal/build.mjs
./bin/wisp.mjs check art/peepoopal/pal.wisp.json      # validate + lint + the 3 sims, continuity on
```

## Host contract (WispKit)

| Kind | Name | What it does |
|---|---|---|
| string | `pose` | `idle` (default), `wave`, `sleepy`, `happy`, `curious`, `celebrate`, `feeding`. Any other value shows `idle`. A pose change crossfades over 0.4 s. |
| trigger | `boop` | A tap: squash on the press, stretch with overshoot, a decaying wobble, giggle eyes. Pressing Pal fires it too. |
| trigger | `yay` | Anticipation squat, a big hop with both arms up, a multi-colour sparkle burst. |
| trigger | `pee` | A startled jolt, wide eyes, a double blink, and a blue droplet that springs out and falls. |
| trigger | `poo` | Comic surprise: a startled "O", then wide eyes and puffed, flushed cheeks while it strains (shudder), then relief. |
| trigger | `feed` | Content: happy closed eyes, a bigger smile, rosy cheeks, a sway, rising hearts. |
| trigger | `sleep` | A yawn (stretch, mouth wide), then the eyes close and the head droops. |
| trigger | `wake` | A big stretch with arms up and a tremble, then the eyes pop open and Pal bounces. |
| bool | `covered` | Optional. While true Pal doesn't blink; otherwise it changes nothing. The host still pauses the player. |
| event | `reacted` | No payload. Emitted once when a reaction plays to its end. A reaction cut short by another emits nothing; the one that replaced it emits when it ends. |

- Each reaction plays on its own layer (`react`) over the current pose and returns to that pose
  (onDone, 0.35 s, or 0.5 s after `sleep`). Set `pose` and fire a trigger in the same frame: the
  reaction plays over the new pose.
- **Pointer:** forward touches. The pupils lead (at most 3 px, a third of the eye's 9 px radius, a
  0.06 s spring), the face follows (0.16 s) and the body leans (0.3 s). The face follow is off while
  sleepy.
- **Blink:** a layer of its own, every 2.4–5.2 s (seeded), never while `pose` is `sleepy` or `covered`
  is true.
- **Reduce Motion:** the first frame of `idle` is the rest pose: open eyes, smile, arms down.
- **Layout:** the artboard is 232 × 232 and transparent (no `background`, no glow or floaters). The
  classic 200 × 200 box sits at (16, 26), which leaves room for the hops, the raised arms and the
  bursts. Drawn in the same frame as the classic `PalView`, Pal comes out 200/232 ≈ 86 % of the
  classic size. To match it, make the Wisp view 1.16× the classic frame.

### Needs a Wisp engine with string comparison

The `pose` layer chooses its state with `when: "pose == \"wave\""`. String inputs couldn't be compared
before, so this branch extends Wisp in its own commit ("Compare a string input with a quoted literal
in expressions"), in both the TypeScript engine and the Rust core that WispKit links. **The WispKit
vendored in PeePooPal (`Vendor/WispKit`, built from `00c2a33`) rejects this document with `E182`.**
Rebuild `Wisp.xcframework` from this branch (`platforms/ios/scripts/build-xcframework.sh real`, as in
`Vendor/WispKit/VERSION.md`) before you ship `pal.wisp.json` in the app.

## Layers

1. `pose` (override): one looping clip per pose.
2. `ambient` (add): the curl's 7° sway every 6 s (as in Pal.swift), whatever the pose.
3. `react` (override): `none` plus one `once` clip per trigger, each ending with `reacted`.
4. `blink` (override): `open` / `blink` on the `blinkL`/`blinkR` groups, kept apart from the eye
   scaling that poses and reactions use.

Bindings add the gaze, the curl's follow-through (an underdamped spring's lag on the body's lean, lift
and squash), the arms' trailing on hops, and the ground shadow, which shrinks and fades as Pal rises.

## Sims (all pass on the TypeScript engine and on the Rust engine, `target/release/wisp-native sim`)

- `pal-poses.sim.json`: every pose by name, an unknown name falls back to `idle`, no blink across
  ~11 s of `sleepy`, and a real blink's depth (`blinkL.scaleY < 0.4`) in `idle`.
- `pal-reactions.sim.json`: all seven triggers, over `idle`, `wave`, `feeding` and `sleepy`. Each
  emits `reacted` and hands back to the pose. A `poo` cut short by `boop` emits nothing until the
  `boop` ends.
- `pal-pointer.sim.json`: the pupils and face follow the pointer left, right and up, inside the 3 px
  bound. Pressing Pal boops it, pressing empty space does not, and the face doesn't follow while
  sleepy.

Lint: no findings (`check --strict` passes). The burst emitter's `max` is 128 to satisfy `L208`;
fewer than 30 particles are ever alive, because the burst lasts 0.18 s.

## Sheets (`out/`)

| File | Shows |
|---|---|
| `pal-vs-classic.png` | Left: the classic Pal's paths, flat, as Pal.swift draws them. Right: the Wisp Pal with the classic body outline over it. The silhouettes match. |
| `pal-rest.png` | The first frame of `idle` (the Reduce Motion frame). |
| `pal-poses.png` | The `pose` layer, each state held, 5 frames each. |
| `pal-reactions.png` | The `react` layer, each reaction held, 7 frames each. |
| `pal-blink.png` | The blink clip. |
| `pal-gaze-right.png`, `pal-gaze-left.png` | The pupils and face following the pointer. |

## Changes from the classic, on purpose

- The wave arm is held out beside the head and swings from the shoulder. The classic pivot turned it
  behind the head, so only a nub showed.
- The celebrate arms are a little lower and closer in (29, 79 instead of 30, 84), so they stay
  attached to the body while they flap.
- The feeding eyes have a rounder lid that is no wider than the eye. The classic's flat, wide lid
  read as a scowl at card size.
- The feeding mouth is about 14 % smaller when open, with a pink inner lip, so it reads as a baby's
  mouth, not a shout.
- Shading: a radial body gradient lit from the upper left, slightly shaded arms, a warm diaper
  gradient and a second small glint in each eye. Cheeks are an opaque tint of the classic 60 % pink.
