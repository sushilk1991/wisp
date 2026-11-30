# Wisp Weather Widget — Raw Authoring Log

Started: 2026-11-30
Target: `wisp/examples/proof/weather/weather.wisp.json`

## Commands and Visual Inspections

1. `pnpm wisp --help` — exit 0; listed CLI commands (noted `--set` missing from `sheet` usage line).
2. `pnpm wisp schema InputDef && pnpm wisp schema EmitterNode` — exit 0; confirmed `InputDef.note`, `EmitterNode.colors`, and `L214` lint code.
3. `pnpm wisp validate examples/proof/weather/weather.wisp.json` — exit 0; `ok` (0 errors).
4. `pnpm wisp lint examples/proof/weather/weather.wisp.json` — exit 0; `ok` (0 lint findings).
5. `pnpm wisp sim examples/proof/weather/weather.wisp.json --script examples/proof/weather/weather.sim.json --check-continuity` — exit 0; `sim ok` (all expectations and continuity passed; wrote 8 snapshots into `examples/proof/weather/out/`).
6. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/states.png --states --frames 5 --scale 0.65` — exit 0; wrote 33 frames (5×7); noted input-guarded weather/night states exited at t=0.02 and `onDone` states exited at clip end.
7. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/clip-storm.png --clip weatherStorm --frames 8 --cols 4 --scale 0.65` — exit 0; wrote only 1 frame because `--clip` exited at t=0.02 without `--set condition=3`.
8. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/clip-refresh.png --clip refreshFlourish --frames 6 --cols 3 --scale 0.65` — exit 0; wrote 6 frames (3×2).
9. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/clip-happy.png --clip celestialHappy --frames 6 --cols 3 --scale 0.65` — exit 0; wrote 6 frames (3×2).
10. `pnpm wisp render examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/rest.png --t 0` — exit 0; wrote 420×420 rest frame.
11. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/night-layer.png --layer dayNight --set night=true --frames 4 --scale 0.65` — exit 0; wrote 4 frames (4×1) holding `night`.
12. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/clip-storm.png --clip weatherStorm --set condition=3 --frames 8 --cols 4 --scale 0.65` — exit 0; wrote 8 frames (4×2).
13. `pnpm wisp describe examples/proof/weather/weather.wisp.json` — exit 0; verified Mermaid diagrams and bindings summary.
- **Visual inspection pass 1** (`rest.png`, `snap-partly-cloudy.png`, `snap-rain.png`, `snap-storm-flash.png`, `snap-snow-cold.png`, `snap-night-clear-hot.png`, `snap-refresh-mid.png`, `snap-sun-happy.png`, `snap-moon-happy.png`, `states.png`, `clip-storm.png`, `clip-refresh.png`, `clip-happy.png`, `night-layer.png`):
  - Liked: sun glow/rays, crescent moon + twinkling stars, 240-deg arc gauge + color shift across cold/warm/hot, storm flash + camera shake tilt, moon/sun squash-and-spin, refresh spinner + pulse ring.
  - Issues spotted to fix:
    1. `midCloudMainHighlight` looked like a harsh pasted grey crescent cap on dark rain/storm clouds → animate its opacity down in rain/storm (`0.08`/`0.05`) and soften its fill/shape.
    2. `rainNear` spawned raindrops on top of the cloud face (`y: 188`) and vertical rain streaks did not align with wind angle `102°` → lower rain emitter `y` under cloud base (`y: 204/206`) and slant the raindrop path to match the `104°` velocity angle.
    3. Dimmed sun (`celestialDim.opacity: 0.22 / 0.10`) looked murky behind dark rain/storm clouds and `farCloudL` crossed the sun in partly cloudy → hide sun cleanly in rain/storm (`0`), soft misty `0.18` in snow, and shift `farCloudL` slightly away from the sun.
    4. `nearCloudRight` (`opacity: 0.92`) had a ghosted semi-transparent overlap seam over `midCloudMain` in partly cloudy → make `nearCloudRight` fully opaque (`1.0`) with a subtle cooler shade (`#e2eefb`) and shift it slightly lower-right for crisp depth separation.
    5. `lightningCore` looked rounded-noodle-like and touched the HUD top edge (`y: 270`) → replace with a sharp faceted polygon lightning bolt ending at `y: 256` with crisp electric halo.
    6. Add a subtle playful rotation wiggle inside `celestialHappy` (`-10° → +14° → 0°`) so `--clip celestialHappy` also shows twirl alongside squash-and-stretch; boost snow flake density slightly (`rate: 18/20`) and move `tempTickCold`/`tempTickHot` 3px down/out for breathing room.
14. `pnpm wisp validate examples/proof/weather/weather.wisp.json` — exit 0; `ok` (after polish pass 1 edits).
15. `pnpm wisp lint examples/proof/weather/weather.wisp.json` — exit 0; `ok`.
16. `pnpm wisp sim examples/proof/weather/weather.wisp.json --script examples/proof/weather/weather.sim.json --check-continuity` — exit 1; `SIM FAILED` with `SNAPSHOT_EXISTS` on all 8 snapshots (undocumented `--force` flag required to overwrite existing snapshots).
17. `pnpm wisp sim examples/proof/weather/weather.wisp.json --script examples/proof/weather/weather.sim.json --check-continuity --force` — exit 0; `sim ok` (0 continuity failures; overwrote all 8 snapshots).
18. `pnpm wisp sim examples/proof/weather/weather.wisp.json --script examples/proof/weather/weather-interactions.sim.json --check-continuity` — exit 0; `sim ok` (mid-transition interruptions, -10..40 temp jumps, 4-corner parallax, badge/sun clicks all passed continuity).
19. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/states.png --states --frames 5 --scale 0.65` — exit 0; wrote 33 frames (5×7); same exit notes for input-guarded and `onDone` states.
20. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/clip-storm.png --clip weatherStorm --set condition=3 --frames 8 --cols 4 --scale 0.65` — exit 0; wrote 8 frames (4×2).
21. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/clip-happy.png --clip celestialHappy --frames 6 --cols 3 --scale 0.65` — exit 0; wrote 6 frames (3×2).
22. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/clip-refresh.png --clip refreshFlourish --frames 6 --cols 3 --scale 0.65` — exit 0; wrote 6 frames (3×2).
23. `pnpm wisp render examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/rest.png --t 0` — exit 0; wrote 420×420 rest frame.
24. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/sheet-partly-cloudy.png --clip weatherPartlyCloudy --set condition=1 --frames 4 --cols 4 --scale 0.65` — exit 0; wrote 4 frames (4×1).
25. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/sheet-rain.png --clip weatherRain --set condition=2 --frames 4 --cols 4 --scale 0.65` — exit 0; wrote 4 frames (4×1).
26. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/sheet-snow.png --clip weatherSnow --set condition=4 --set temp=-6 --frames 4 --cols 4 --scale 0.65` — exit 0; wrote 4 frames (4×1).
27. `pnpm wisp sheet examples/proof/weather/weather.wisp.json -o examples/proof/weather/out/night-layer.png --layer dayNight --set night=true --frames 4 --scale 0.65` — exit 0; wrote 4 frames (4×1).
28. `pnpm wisp render ... night-cloudy.png / night-rain.png / night-storm.png / night-snow.png` — exit 0; wrote 4 night-weather 420×420 frames.
- **Visual inspection pass 2** (`snap-partly-cloudy.png`, `snap-rain.png`, `snap-storm-flash.png`, `snap-snow-cold.png`, `night-cloudy.png`, `night-rain.png`, `night-storm.png`, `night-snow.png`, `clip-happy.png`, `clip-storm.png`, `sheet-partly-cloudy.png`, `sheet-rain.png`, `sheet-snow.png`):
  - All 6 polish fixes landed cleanly: soft cloud highlights in rain/storm, faceted electric lightning bolt clearing the HUD cleanly, wind-slanted rain emerging from below clouds, crisp opaque cloud layering with zero ghosting, clean overcast skies, denser winter snow, and playful tilt-twirl on `celestialHappy`. No remaining visual defects.
29. Split pure idempotent assertions (`weather.sim.json`) from snapshot capture (`weather-snapshots.sim.json`) so `weather.sim.json` passes repeatedly without `--force`.
30. `pnpm wisp validate` + `pnpm wisp lint` + `pnpm wisp sim` on `weather.sim.json`, `weather-interactions.sim.json`, and `weather-snapshots.sim.json --force` — all exit 0 (`ok` / `sim ok`, 0 continuity failures).
31. Composed `out/all-states.png` (1320×1083, 4×3 grid) from Wisp-rendered frames because `wisp sheet --states` omits input-guarded states.
- **Visual inspection pass 3** (`out/all-states.png`): all 12 states/behaviors crisp, legible, aligned, visually distinct, and harmonious.

## Round 3 — Dogfooding 0.1.8 + 0.2 Text Preview (v2)

32. `./bin/wisp.mjs --help` + `schema --search smooth|TextNode|stops` — exit 0; confirmed `schemaVersion 0.2.0-preview`, `font embed`, `--no-snapshots`, `InputDef.smooth`, `TextNode`, `LinearGradient.stops`.
33. Backed up `weather.wisp.json` → `weather-v1.wisp.json` (104 nodes, 12 clips, 6 inputs, 18 bindings, 76.3 KB).
34. Authored v2 `weather.wisp.json` (1 `skyGrad`, smoothed `temp`, shortest-path 360° `celestialHappy`, `${temp:0}°` + condition/day-night `text` nodes + pop bindings).
35. `./bin/wisp.mjs font embed examples/proof/weather/weather.wisp.json --name ui --file test/fixtures/fonts/WispTestSans-Regular.ttf --from-doc` — exit 0; `embedded ui (5988 bytes)`.
36. `./bin/wisp.mjs validate` + `lint` on v2 — exit 0; `ok` / `ok`.
37. `./bin/wisp.mjs inspect ... --t 1.0 --set temp=-8` + render `v2-test-cold.png` & `v2-test-clear.png` — exit 0; confirmed `text="-8°"` and crisp typography.
38. `./bin/wisp.mjs sim` v2 `weather.sim.json --check-continuity` — exit 1; `SIM_EXPECT tempReadout.scaleX` got 1.035/1.015 because `clamp: [-4, 4]` clamped pre-spring `temp` instead of lag output. Fixed `tempReadout.y` binding (removed `clamp`).
39. `./bin/wisp.mjs validate` + `lint` + `sim --check-continuity` on `weather.sim.json`, `weather-interactions.sim.json`, `weather-snapshots.sim.json --no-snapshots`, and `weather-snapshots.sim.json --force` — all exit 0 (`ok` / `sim ok`).
40. `./bin/wisp.mjs sheet ... --states` — exit 0; wrote 48 frames (4×12), all 12 states held cleanly with zero warnings!
41. `./bin/wisp.mjs sheet ... --clip weatherStorm --frames 8` — exit 0; CLI bug: wrote only 1 frame (`exited at t=0.02 via "condition < 0.5"`). Re-rendered with `--set condition=3` (8 frames, 4×2).
42. `./bin/wisp.mjs diff weather-v1.wisp.json weather.wisp.json` — exit 1 (expected diff); listed exact semantic delta.
- **Visual inspection pass 4** (`states.png`, `sheet-snow.png`, `clip-happy.png`, `all-states.png`):
  - `states.png` showed all 12 states cleanly; `sheet-snow.png` proved smoothed `temp` moves arc + color + `22° → -6°` text in lockstep!
  - Caught snapshot bug in `all-states.png`: `"snapshot": "out/snap-..."` wrote v2 snapshots into `out/out/` while stale v1 snapshots stayed in `out/`. Fixed `weather-snapshots.sim.json` to bare filenames, deleted `out/out/`, re-ran `--force`, rebuilt `all-states.png`.
- **Visual inspection pass 5** (`all-states.png`): all 12 v2 tiles verified crisp, aligned, readable, and consistent.
